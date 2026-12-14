import type { RawSessionMessage } from '../../claude/transcript.ts';
import type { DriverEvents } from '../provider.ts';
import { vibeContext, vibeMessages, type VibeContext } from './vibeEvents.ts';
import type { HistoryItem } from './vibeProtocol.ts';

type Loose = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** What one running session's notifications report (`DriverEvents` without the cards, which the driver asks for). */
export type VibeLiveEvents = Pick<DriverEvents, 'stream' | 'messages' | 'state' | 'usage' | 'model' | 'limit'> & {
  /** An entry as it stands after it was added or patched: a read-only session's guard reads how its tools were approved. */
  entry?: (entry: Loose) => void;
};

/** The `error.code`s of a turn Vibe stopped because the account is out of allowance (`TurnErrorCode.USAGE_LIMIT`, and the harness's own payment refusal). */
export const USAGE_LIMIT_CODES: readonly string[] = ['usage_limit', 'model_billing_denied'];

/**
 * What a session has cost in dollars, from its `session/statsUpdated` totals as Vibe's own `session_cost` counts it:
 * prompt tokens less the cached ones at the input price, the cached ones at the cached price (the input price when
 * Vibe names none), and the completion at the output price. Null when the prices or tokens are missing.
 */
export function sessionCost(stats: Loose): number | null {
  const prompt = num(stats.sessionPromptTokens);
  const completion = num(stats.sessionCompletionTokens);
  const input = num(stats.inputPricePerMillion);
  const output = num(stats.outputPricePerMillion);
  if (prompt === null || completion === null || input === null || output === null) return null;
  const cached = Math.min(num(stats.sessionCachedTokens) ?? 0, prompt);
  const cachedPrice = num(stats.cachedInputPricePerMillion) ?? input;
  return ((prompt - cached) * input + cached * cachedPrice + completion * output) / 1_000_000;
}

/** A JSON Patch token's target: the key of an object, or the index of an array (`-`: the end). */
function stepOf(value: unknown, token: string): { parent: unknown; key: string | number } | null {
  if (Array.isArray(value)) {
    if (token === '-') return { parent: value, key: value.length };
    const index = Number(token);
    return Number.isInteger(index) ? { parent: value, key: index } : null;
  }
  if (value && typeof value === 'object') return { parent: value, key: token };
  return null;
}

/**
 * Vibe's JSON Patch (`history/entryUpdated`'s `patch`) onto an entry in place: `add`, `append` (a string's text
 * grows, an array gains at the end), `replace`, `remove` and `test` (checked, never fatal). A path through what isn't
 * there yet creates the objects on the way, so a patch sent before its neighbour's arrives still applies.
 */
export function applyPatch(value: Loose, patch: unknown): Loose {
  for (const raw of arr(patch)) {
    const op = obj(raw);
    const path = str(op.path);
    const kind = str(op.op);
    // An empty path is a real one (the whole entry): only a missing path or op is skipped.
    if (path === null || !kind) continue;
    const tokens = path
      .split('/')
      .slice(1)
      .map((token) => token.replace(/~1/g, '/').replace(/~0/g, '~'));
    // The empty path replaces the whole entry: kept, as whatever the next patch says stands until Vibe says more.
    if (path === '') {
      if ((kind === 'replace' || kind === 'add') && op.value && typeof op.value === 'object' && !Array.isArray(op.value)) {
        // A replacement, not a merge: a key the new value doesn't have is gone.
        for (const key of Object.keys(value)) delete value[key];
        Object.assign(value, op.value as Loose);
      }
      continue;
    }
    let current: unknown = value;
    let target: { parent: unknown; key: string | number } | null = null;
    for (let i = 0; i < tokens.length; i++) {
      const step = stepOf(current, tokens[i]!);
      if (!step) break;
      // The last token names what changes; the ones before it are walked through (created when missing).
      if (i === tokens.length - 1) {
        target = step;
        break;
      }
      let next = Array.isArray(step.parent) || (step.parent && typeof step.parent === 'object') ? (step.parent as Loose)[step.key as never] : undefined;
      if (next === null || next === undefined) {
        next = {};
        (step.parent as Loose)[step.key as never] = next;
      }
      current = next;
    }
    if (!target) continue;
    const { parent, key } = target;
    if (kind === 'remove') {
      if (Array.isArray(parent) && typeof key === 'number') parent.splice(key, 1);
      else delete (parent as Loose)[key as never];
      continue;
    }
    if (kind === 'test') continue;
    const existing = (parent as Loose)[key as never];
    // `append` grows what is there: a string's text (a reply being written), an array gains at the end.
    if (kind === 'append') {
      if (typeof existing === 'string' && typeof op.value === 'string') (parent as Loose)[key as never] = existing + op.value;
      else if (Array.isArray(existing)) existing.push(op.value);
      else (parent as Loose)[key as never] = op.value;
      continue;
    }
    // RFC 6902: `add` at an array index inserts there (Vibe's patches come from `jsonpatch.make_patch`, which adds a
    // block in the middle this way, and spells a move as a remove and an add); `replace` overwrites.
    if (kind === 'add' && Array.isArray(parent) && typeof key === 'number') {
      parent.splice(key, 0, op.value);
      continue;
    }
    (parent as Loose)[key as never] = op.value;
  }
  return value;
}

/**
 * One running Vibe session's notifications as the events a Claude Code session reports: complete messages as entries
 * are added or patched (built by `vibeMessages`, with the same ids, so the live transcript and the one read through
 * `session/history/list` later agree), the reply's text as it grows, the turn's state, the context meter and the
 * model. Kept by entry id, with Vibe's JSON Patches applied, so what went out is what a later read gives.
 */
export class VibeLive {
  /** The newest of each entry, by its id, in the order they were added. */
  private readonly entries = new Map<string, Loose>();
  /** How much of each reply's text has streamed, by entry id. */
  private readonly texts = new Map<string, string>();
  /** The session as `session/updated`'s patches last left it (its model is the one reported). */
  private session: Loose | null = null;
  private streaming = false;
  /** What entries need of the ones before them (a subagent's report goes to the card that spawned it). */
  private readonly context: VibeContext = vibeContext();

  constructor(
    private readonly events: VibeLiveEvents,
    private model: string | null = null,
  ) {}

  /**
   * The session as `session/start` or `session/resume` answered it: its model is what the replies carry. `history`, on a
   * resume, is what was said before: the entries that come later (a subagent's report) find their cards in it.
   */
  setSession(session: unknown, history: readonly HistoryItem[] = []): void {
    this.session = obj(session);
    if (history.length) vibeMessages(history, str(this.session.model) ?? this.model, this.context);
    const model = str(this.session.model);
    if (model && model !== this.model) {
      this.model = model;
      this.events.model(model);
    }
  }

  /** One notification about this session; those about others never reach it. Never throws: a broken Vibe can't stop the session. */
  handle(notification: { method: string; params?: unknown }): void {
    try {
      this.dispatch(notification.method, obj(notification.params));
    } catch {
      // Data of a shape not handled: the read transcript shows it when the session is read again.
    }
  }

  private dispatch(method: string, params: Loose): void {
    switch (method) {
      case 'history/entryAdded': {
        const entry = obj(params.entry);
        const id = str(entry.id);
        if (!id) return;
        this.entries.set(id, entry);
        this.changed(id);
        this.events.entry?.(entry);
        return;
      }
      case 'history/entryUpdated': {
        const id = str(params.entryId);
        if (!id) return;
        const entry = applyPatch(this.entries.get(id) ?? { id }, params.patch);
        this.entries.set(id, entry);
        this.changed(id);
        this.events.entry?.(entry);
        return;
      }
      case 'turn/started':
        this.events.state('running');
        return;
      case 'turn/completed': {
        const turn = obj(params.turn);
        const turnId = str(turn.id);
        // The turn's whole conversation goes out once more, in order: what a later read gives, however the patches
        // arrived. The transcript replaces by id, so the messages it already has stay as they are.
        if (turnId) {
          const messages = [...this.entries.values()].filter((entry) => str(entry.turnId) === turnId).flatMap((entry) => vibeMessages([entry as unknown as HistoryItem], this.model, this.context));
          this.emit(messages);
        }
        if (turn.status === 'failed') {
          const message = str(obj(turn.error).message) ?? 'Vibe stopped with an error';
          // Out of allowance (a monthly budget: nothing resumes by itself): said first, so the profile is at the limit by the time the turn reports its failure.
          if (USAGE_LIMIT_CODES.includes(str(obj(turn.error).code) ?? '')) this.events.limit?.({ kind: null, resetsAt: null, message, resumes: false });
          this.events.state('error', message);
        } else this.events.state('idle');
        return;
      }
      case 'session/statsUpdated': {
        const stats = obj(params.stats);
        const tokens = num(stats.contextTokens);
        const max = num(params.contextWindow);
        const cost = sessionCost(stats);
        // The context meter, and what the session has cost so far (a free model costs nothing, so says nothing).
        const usage = {
          ...(tokens !== null && max !== null && max > 0 ? { contextTokens: tokens, contextMax: max } : {}),
          ...(cost !== null && cost > 0 ? { spent: { amount: cost, unit: 'USD' } } : {}),
        };
        if (Object.keys(usage).length) this.events.usage(usage);
        return;
      }
      case 'session/updated': {
        const session = this.session ? applyPatch(this.session, params.patch) : null;
        if (session) {
          this.session = session;
          const model = str(session.model);
          if (model && model !== this.model) {
            this.model = model;
            this.events.model(model);
          }
        }
        return;
      }
      default:
        // `session/snapshot` (the whole state, already known on a resume) and the rest of Vibe's events: nothing here.
        return;
    }
  }

  /** An entry changed: a reply or thinking still being written streams, everything else goes out complete. */
  private changed(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    const kind = str(entry.type) === 'reasoning' ? 'thinking' : str(entry.type) === 'message' && str(entry.role) === 'assistant' ? 'text' : null;
    const writing = kind !== null && str(entry.generationStatus) === 'in_progress';
    if (!writing) {
      this.texts.delete(id);
      this.emit(vibeMessages([entry as unknown as HistoryItem], this.model, this.context));
      return;
    }
    const text =
      kind === 'thinking'
        ? (str(entry.text) ?? '')
        : arr(entry.content)
            .map(obj)
            .filter((block) => str(block.type) === 'text')
            .map((block) => str(block.text) ?? '')
            .join('\n\n');
    const before = this.texts.get(id) ?? '';
    this.texts.set(id, text);
    if (text === before) return;
    if (text.startsWith(before)) this.delta(kind, text.slice(before.length));
    else {
      // Text replaced from the start (a retry): the next complete message takes the streamed one's place.
      this.clear();
      this.delta(kind, text);
    }
  }

  private emit(messages: RawSessionMessage[]): void {
    if (!messages.length) return;
    // The complete message takes the place of what streamed.
    this.clear();
    this.events.messages(messages);
  }

  private delta(kind: 'text' | 'thinking', text: string): void {
    if (!text) return;
    this.streaming = true;
    this.events.stream({ kind, text });
  }

  private clear(): void {
    if (!this.streaming) return;
    this.streaming = false;
    this.events.stream({ kind: 'clear', text: '' });
  }
}
