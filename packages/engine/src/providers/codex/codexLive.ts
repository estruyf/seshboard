import { createHash, randomUUID } from 'node:crypto';
import { liveStepOf, type ApiRetry, type LiveStep } from '@seshboard/protocol';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import type { DriverEvents } from '../provider.ts';
import { codexContext, codexItemId, codexItemMessages, codexTurnEnd, ID_JOIN } from './codexEvents.ts';
import { SPEND_LIMIT_INFOS, USAGE_LIMIT_INFO } from './codexUsage.ts';
import type { ServerNotification, ThreadItem, Turn } from './protocol.ts';

type Loose = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** What `CodexLive` reports. */
export type CodexLiveEvents = Pick<DriverEvents, 'stream' | 'messages' | 'state' | 'usage' | 'model' | 'permissionDone' | 'limit' | 'compacting' | 'apiRetry' | 'step' | 'toolOutput' | 'waiting'>;

export interface CodexLiveOptions {
  /** The card id of a request of Codex's, as the driver gives its cards (`codexCardId`): `String` of Codex's id when left out. */
  requestId?: (codexId: string | number) => string;
  /** The clock for kept notes' times. */
  now?: () => number;
}

/**
 * A card id for a request of Codex's. Codex numbers its requests from 0 in every app-server, and Seshboard keeps open
 * cards by id across sessions and profiles: the thread's id makes them unique.
 */
export const codexCardId = (threadId: string, codexId: string | number) => `${threadId}${ID_JOIN}${String(codexId).replace(/:/g, '_')}`;

/** Codex's plan steps' statuses as TodoWrite's. */
const TODO_STATUS: Record<string, string> = { pending: 'pending', inProgress: 'in_progress', completed: 'completed' };

/**
 * Tools whose card goes when they start: their input is all there then. A web search's query and an image's prompt
 * and path come only at the end, and a file change's patch may still grow (`patchUpdated`, which can also split one
 * card into one per file), so those cards go then, with the tool's name streaming meanwhile.
 */
const CARD_AT_START = new Set(['commandExecution', 'mcpToolCall', 'collabAgentToolCall', 'dynamicToolCall', 'imageView']);

/**
 * Codex's warnings that name no thread (its config, a feature going away). The driver gives each one once to each
 * session you see, and each is kept under one id per session and warning, so Seshboard keeps it once.
 */
export const CODEX_THREADLESS_NOTES = new Set(['configWarning', 'deprecationNotice']);

/** What makes a call's try count as through for the retry line: the model answering, or the turn going on or ending. */
const PROGRESS = new Set(['item/started', 'item/completed', 'item/agentMessage/delta', 'item/plan/delta', 'item/reasoning/summaryTextDelta', 'item/reasoning/summaryPartAdded', 'item/reasoning/textDelta', 'thread/tokenUsage/updated', 'turn/completed']);

/** The working line while Codex starts the thread's MCP servers before the turn's first item, and while it holds its reply for a safety check. */
export const CODEX_WAIT_MCP = 'Starting MCP servers';
export const CODEX_WAIT_SAFETY = 'Codex is checking its reply';

/** Codex's errors about the connection to the model: without an HTTP status, no response came at all. */
const CONNECTION_ERRORS = ['httpConnectionFailed', 'responseStreamConnectionFailed', 'responseStreamDisconnected'];

/** An error Codex retries, as the retry line says it: its HTTP status, else what its kind means. */
function retryCause(info: unknown): Pick<ApiRetry, 'status' | 'noResponse'> {
  if (info === 'serverOverloaded') return { status: 529 };
  if (info === 'rateLimitExceeded') return { status: 429 };
  if (info === 'internalServerError') return { status: 500 };
  const [kind, value] = Object.entries(obj(info))[0] ?? [];
  const status = num(obj(value).httpStatusCode);
  return status !== null ? { status } : { status: null, ...(kind && CONNECTION_ERRORS.includes(kind) ? { noResponse: true } : {}) };
}

/**
 * One running Codex thread's notifications as the events a Claude Code session reports: stream deltas while a reply is
 * written, complete messages as items start and finish (built as `codexMessages` builds them, with the same ids, so
 * the live transcript and the one read later agree), the turn's state, the "now" line, the retry line, compacting, the
 * context meter and the model.
 *
 * A tool's card goes when it starts, as Claude Code's does, and its result when it ends: nothing waits for a tool that
 * runs long. Replies, thinking and notes go when they complete, and your own message as soon as it starts (the driver
 * sends it but doesn't report it). A turn starts with your prompt, even when its item comes late (Codex starts its MCP
 * servers first): what is ready before it waits for it. A turn the driver started without one (a review, a compaction)
 * waits for nothing (`withoutPrompt`); one it never heard of waits for its end. The cards come in the order the thread read back has them; a result can come later
 * than there, and the transcript puts it on its card by id. A tool still running when its turn ends gets the result the
 * reader gives it then ("Interrupted"). Codex's plan steps (`turn/plan/updated`) and its warnings aren't in the thread
 * Codex keeps, so they go as notes Seshboard keeps (`keep`).
 */
export class CodexLive {
  /** The latest of each item while it runs, by Codex's item id, in the order they started (dropped once it completes, so a long session holds little). */
  private readonly items = new Map<string, Loose>();
  /** The turn each running item is in, by Codex's item id. */
  private readonly itemTurns = new Map<string, string>();
  /** Each turn as `turn/started` had it, for its start time. */
  private readonly turns = new Map<string, Turn>();
  /** This turn's messages already reported (a tool's card, your prompt, from its start), so its completion doesn't report them again. */
  private readonly sent = new Set<string>();
  /** What items carry to later ones (spawned agents, for their reports), fed as the items complete. */
  private readonly context = codexContext();
  /** Reasoning items whose summary streams: their raw text, should Codex send it too, doesn't. */
  private readonly summaries = new Set<string>();
  /** The tools that run, by item id, in the order they started: the "now" line shows the newest until none is left. */
  private readonly steps = new Map<string, LiveStep>();
  private streaming = false;
  /** The retry line is up: the turn going on or ending takes it down. */
  private retrying = 0;
  /** A `contextCompaction` item runs. */
  private compacting = false;
  /** Turns whose prompt went: their messages go as they come. */
  private readonly prompted = new Set<string>();
  /** Each turn's messages that were ready before its prompt, which go after it. */
  private readonly early = new Map<string, RawSessionMessage[]>();
  /** Tools that showed live output, by their card's id: their end takes it away. */
  private readonly outputs = new Set<string>();
  /** The MCP servers Codex is starting, by name. */
  private readonly startingServers = new Set<string>();
  /** The turn under way has had an item: the servers no longer hold it up. */
  private itemSeen = false;
  /** Codex holds its reply for a safety check (`model/safetyBuffering/updated`). */
  private buffering = false;
  /** What the working line says Codex waits on now. */
  private waitText: string | null = null;
  /** The last error Codex gave up on, for a turn that fails without one. */
  private lastError: string | null = null;
  /** The `codexErrorInfo` of the last error Codex gave up on, for a turn that fails without one of its own. */
  private lastErrorInfo: unknown = null;

  private readonly now: () => number;
  private readonly requestId: (codexId: string | number) => string;

  constructor(
    readonly threadId: string,
    private readonly events: CodexLiveEvents,
    options: CodexLiveOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.requestId = options.requestId ?? String;
  }

  /**
   * The latest of a running item Codex reported (`item/started`, a patch update), for a permission card: a file
   * change's approval request has no diff, and a command's may have its command only on the item. Null once it completed.
   */
  item(itemId: string): ThreadItem | null {
    return (this.items.get(itemId) as ThreadItem | undefined) ?? null;
  }

  /** One notification Codex sent; those about other threads are ignored. Never throws: a broken Codex can't stop the session. */
  handle(notification: ServerNotification): void {
    try {
      this.dispatch(str(obj(notification).method) ?? '', obj(obj(notification).params));
    } catch {
      // Data of a shape not handled: the read transcript shows it when the session is read again.
    }
  }

  private dispatch(method: string, params: Loose): void {
    const threadless = CODEX_THREADLESS_NOTES.has(method) && str(params.threadId) === null;
    if (!threadless && str(params.threadId) !== this.threadId) return;
    const turnId = str(params.turnId) ?? '';
    const itemId = str(params.itemId) ?? '';
    // A reply, an item or a call's tokens mean the try got through; the turn's end takes the line down too. A terminal's
    // output during a retry doesn't.
    if (this.retrying && PROGRESS.has(method)) this.retry(null);
    // An item, or the model writing, means Codex is under way: nothing holds it up any more.
    if (method.startsWith('item/') && PROGRESS.has(method) && (!this.itemSeen || this.buffering)) {
      this.itemSeen = true;
      this.buffering = false;
      this.updateWait();
    }
    switch (method) {
      case 'turn/started': {
        const turn = obj(params.turn) as unknown as Turn;
        if (str(turn.id)) this.turns.set(turn.id, turn);
        this.lastError = null;
        this.lastErrorInfo = null;
        this.itemSeen = false;
        this.events.state('running');
        this.updateWait();
        break;
      }
      case 'turn/completed':
        this.turnCompleted(obj(params.turn) as unknown as Turn);
        break;
      case 'item/started':
        this.itemStarted(turnId, obj(params.item), num(params.startedAtMs));
        break;
      case 'item/completed':
        this.itemCompleted(turnId, obj(params.item), num(params.completedAtMs));
        break;
      case 'item/fileChange/patchUpdated': {
        const item = this.items.get(itemId);
        if (item && Array.isArray(params.changes)) this.items.set(itemId, { ...item, changes: params.changes });
        break;
      }
      case 'item/agentMessage/delta':
      case 'item/plan/delta':
        this.delta('text', params.delta);
        break;
      case 'item/reasoning/summaryTextDelta':
        this.summaries.add(itemId);
        this.delta('thinking', params.delta);
        break;
      case 'item/reasoning/summaryPartAdded':
        // The reader joins summary parts with a blank line.
        if ((num(params.summaryIndex) ?? 0) > 0) this.delta('thinking', '\n\n');
        break;
      case 'item/reasoning/textDelta':
        if (!this.summaries.has(itemId)) this.delta('thinking', params.delta);
        break;
      case 'item/commandExecution/outputDelta':
        // What the command prints, on its card while it runs; its result has it all at the end. A command that outlived
        // its turn has its card ended already: what it prints after waits for the next read.
        if (turnId && this.items.has(itemId) && typeof params.delta === 'string' && params.delta) this.output(codexItemId(turnId, itemId), { append: params.delta });
        break;
      case 'item/mcpToolCall/progress':
        if (turnId && this.items.has(itemId) && str(params.message)?.trim()) this.output(codexItemId(turnId, itemId), { progress: str(params.message)!.trim() });
        break;
      case 'mcpServer/startupStatus/updated': {
        const name = str(params.name);
        if (!name) break;
        if (params.status === 'starting') this.startingServers.add(name);
        else this.startingServers.delete(name);
        this.updateWait();
        break;
      }
      case 'model/safetyBuffering/updated':
        this.buffering = params.showBufferingUi === true;
        this.updateWait();
        break;
      case 'thread/tokenUsage/updated': {
        // Codex counts the context as the last request's tokens (`last`), of the model's window.
        const usage = obj(params.tokenUsage);
        const tokens = num(obj(usage.last).totalTokens);
        const max = num(usage.modelContextWindow);
        if (tokens !== null && max !== null && max > 0) this.events.usage({ contextTokens: tokens, contextMax: max });
        break;
      }
      case 'model/rerouted': {
        const model = str(params.toModel);
        if (model) this.events.model(model);
        break;
      }
      case 'error': {
        // An error Codex retries isn't the turn's end: the retry line shows it. One it gives up on is, with `turn/completed` after it.
        const error = obj(params.error);
        const message = str(error.message);
        if (params.willRetry === true) {
          // Codex counts its tries in the message ("Reconnecting... 2/5"), when it does.
          const tries = /(\d+)\s*\/\s*(\d+)/.exec(message ?? '');
          this.retry({ attempt: tries ? Number(tries[1]) : this.retrying + 1, maxRetries: tries ? Number(tries[2]) : 0, delayMs: 0, at: this.now(), ...retryCause(error.codexErrorInfo) });
        } else if (message) {
          this.lastError = message;
          this.lastErrorInfo = error.codexErrorInfo ?? null;
        }
        break;
      }
      case 'warning':
      case 'guardianWarning': {
        const message = str(params.message)?.trim();
        if (message) this.note(turnId, [{ role: 'system', content: [{ type: 'text', text: message }] }]);
        break;
      }
      case 'configWarning':
      case 'deprecationNotice': {
        // A short summary, and what to do about it when Codex says.
        const text = [str(params.summary)?.trim(), str(params.details)?.trim(), str(params.path)?.trim()].filter(Boolean).join('\n\n');
        // Kept under an id of its own per session and warning: Codex says it again at every start, Seshboard keeps it once.
        const said = createHash('sha256').update(str(params.summary) ?? '').digest('hex').slice(0, 16);
        if (text) this.note(turnId, [{ role: 'system', content: [{ type: 'text', text }] }], `${method}-${said}`);
        break;
      }
      case 'thread/status/changed':
        // Codex's thread broke on its side: no `turn/completed` may follow to say so.
        if (obj(params.status).type === 'systemError') {
          this.abandon();
          this.events.state('error', this.lastError ?? 'Codex stopped with an error');
        }
        break;
      case 'turn/plan/updated':
        this.planUpdated(turnId, params.plan);
        break;
      case 'serverRequest/resolved':
        // Codex is done with it (answered, or dropped when the turn stopped): the card goes, if it's still there.
        if (typeof params.requestId === 'string' || typeof params.requestId === 'number') this.events.permissionDone(this.requestId(params.requestId));
        break;
      default:
        // `thread/compacted` is the `contextCompaction` item's too; output deltas have no place in a stream delta.
        break;
    }
  }

  private turnOf(turnId: string): Turn {
    return this.turns.get(turnId) ?? ({ id: turnId, items: [], itemsView: 'full', status: 'inProgress', error: null, startedAt: null, completedAt: null, durationMs: null } as Turn);
  }

  private itemStarted(turnId: string, raw: Loose, startedAtMs: number | null): void {
    const itemId = str(raw.id);
    if (!turnId || !itemId) return;
    const id = codexItemId(turnId, itemId);
    if (this.sent.has(id)) return;
    // An item without times of its own gets the notification's, as Codex records them for the thread read back.
    const item = num(raw.startedAtMs) === null && num(raw.completedAtMs) === null && startedAtMs !== null ? { ...raw, startedAtMs } : raw;
    this.items.set(itemId, item);
    this.itemTurns.set(itemId, turnId);
    if (item.type === 'userMessage') {
      // Your message, as soon as Codex has it: the prompt first in its turn, then what was ready before it; a message
      // you steered in where it came.
      this.prompted.add(turnId);
      this.emit([...this.unsent(codexItemMessages(this.turnOf(turnId), item, id)), ...(this.early.get(turnId) ?? [])]);
      this.early.delete(turnId);
      return;
    }
    if (item.type === 'contextCompaction') {
      this.compacting = true;
      this.events.compacting?.(true);
      return;
    }
    if (item.type === 'plan') return;
    // Its card as it is now, read without the thread's context: what earlier items carry matters only once it ends.
    const messages = codexItemMessages(this.turnOf(turnId), item, id);
    const card = messages.find((m) => m.uuid === id && m.type === 'assistant');
    const tool = (Array.isArray(obj(card?.message).content) ? (obj(card?.message).content as unknown[]) : []).map(obj).find((b) => b.type === 'tool_use');
    // A file change starts before its changes are known: it's an edit all the same.
    const name = str(tool?.name) ?? (item.type === 'fileChange' ? 'Edit' : null);
    if (!name) return;
    this.steps.set(itemId, liveStepOf(name, tool?.input));
    this.events.step?.(this.steps.get(itemId)!);
    // An MCP App draws the call with its result, which the card carries: that card waits for the end too.
    if (card && CARD_AT_START.has(String(item.type)) && !tool?.app) this.emitIn(turnId, this.unsent([card]));
    // Until its card comes, the tool's name shows, as Claude Code's does while it writes the call.
    else this.delta('tool', name);
  }

  private itemCompleted(turnId: string, raw: Loose, completedAtMs: number | null): void {
    const itemId = str(raw.id);
    if (!turnId || !itemId) return;
    const started = this.items.get(itemId);
    this.forget(itemId);
    if (raw.type === 'contextCompaction') this.compacted();
    const item = num(raw.startedAtMs) === null && num(raw.completedAtMs) === null ? { ...raw, startedAtMs: num(started?.startedAtMs), completedAtMs } : raw;
    this.emitIn(turnId, this.unsent(codexItemMessages(this.turnOf(turnId), item, codexItemId(turnId, itemId), this.context)));
    // After its result, so the card never goes blank between the two.
    this.endOutput(codexItemId(turnId, itemId));
  }

  private turnCompleted(raw: Turn): void {
    const turnId = str(raw.id);
    if (!turnId) return;
    const turn = { ...this.turnOf(turnId), ...raw, startedAt: num(raw.startedAt) ?? num(this.turnOf(turnId).startedAt) } as Turn;
    this.endLines();
    // Items the turn left running go as they are, in the order they started: the reader gives their tools their end now ("Interrupted").
    const left: RawSessionMessage[] = [];
    for (const [itemId, item] of [...this.items]) {
      if (this.itemTurns.get(itemId) !== turnId) continue;
      this.forget(itemId);
      left.push(...codexItemMessages(turn, item, codexItemId(turnId, itemId), this.context));
    }
    // What waited for a prompt that never came (a compaction, a review) goes now, before the items the turn left running.
    const messages = [...(this.early.get(turnId) ?? []), ...this.unsent(left), ...codexTurnEnd(turn)];
    this.early.delete(turnId);
    this.prompted.delete(turnId);
    this.clear();
    if (messages.length) this.events.messages(messages);
    for (const id of [...this.outputs]) this.endOutput(id);
    this.turns.delete(turnId);
    this.sent.clear();
    this.summaries.clear();
    if (turn.status === 'failed') {
      const message = str(obj(turn.error).message) ?? this.lastError ?? 'Codex stopped with an error';
      // A plan's usage limit, or a spend limit (which resets nothing): said first, so the profile is at it by the time the turn reports its failure.
      const info = obj(turn.error).codexErrorInfo ?? this.lastErrorInfo;
      if (info === USAGE_LIMIT_INFO) this.events.limit?.({ kind: null, resetsAt: null, message });
      else if (typeof info === 'string' && SPEND_LIMIT_INFOS.includes(info)) this.events.limit?.({ kind: 'spend_limit', resetsAt: null, message, resumes: false });
      this.events.state('error', message);
    } else this.events.state('idle');
    this.lastError = null;
    this.lastErrorInfo = null;
  }

  /**
   * Codex's thread broke, or its process went: nothing running will end by itself. Every card that went without its
   * result gets the reader's "Interrupted", and what waited for a prompt goes, so nothing is left spinning. The next
   * turn starts clean.
   */
  abandon(): void {
    this.endLines();
    const out: RawSessionMessage[] = [];
    for (const early of this.early.values()) out.push(...early);
    for (const [itemId, item] of this.items) {
      const turnId = this.itemTurns.get(itemId) ?? '';
      const id = codexItemId(turnId, itemId);
      if (!this.sent.has(id)) continue;
      out.push(...this.unsent(codexItemMessages({ ...this.turnOf(turnId), status: 'interrupted' } as Turn, item, id)));
    }
    this.items.clear();
    this.itemTurns.clear();
    this.early.clear();
    this.prompted.clear();
    this.turns.clear();
    this.sent.clear();
    this.summaries.clear();
    this.clear();
    if (out.length) this.events.messages(out);
    for (const id of [...this.outputs]) this.endOutput(id);
  }

  /** A turn the driver started without a prompt (a review, a compaction): nothing in it waits for one. */
  withoutPrompt(turnId: string): void {
    this.prompted.add(turnId);
    const early = this.early.get(turnId);
    this.early.delete(turnId);
    if (early?.length) this.emit(early);
  }

  /** The turn's messages: now once its prompt went, else after it. A turn not running here (it ended, and a command outlived it) has nothing to wait for. */
  private emitIn(turnId: string, messages: RawSessionMessage[]): void {
    if (!messages.length) return;
    if (this.prompted.has(turnId) || !this.turns.has(turnId)) return this.emit(messages);
    const early = this.early.get(turnId) ?? [];
    this.early.set(turnId, [...early, ...messages]);
  }

  /** An item that ended: off the running ones, and off the "now" line, which shows the newest tool left. */
  private forget(itemId: string): void {
    this.items.delete(itemId);
    this.itemTurns.delete(itemId);
    if (this.steps.delete(itemId)) this.events.step?.([...this.steps.values()].at(-1) ?? null);
  }

  /** The messages not reported yet, marked as reported. */
  private unsent(messages: RawSessionMessage[]): RawSessionMessage[] {
    const fresh = messages.filter((m) => !this.sent.has(m.uuid));
    for (const m of fresh) this.sent.add(m.uuid);
    return fresh;
  }

  /** The turn is over (or the thread broke): the "now" line, the retry line and compacting go. */
  private endLines(): void {
    if (this.steps.size) {
      this.steps.clear();
      this.events.step?.(null);
    }
    if (this.retrying) this.retry(null);
    if (this.compacting) this.compacted();
    this.startingServers.clear();
    this.buffering = false;
    this.itemSeen = false;
    this.updateWait();
  }

  private output(toolUseId: string, update: { append: string } | { progress: string }): void {
    this.outputs.add(toolUseId);
    this.events.toolOutput?.(toolUseId, update);
  }

  private endOutput(toolUseId: string): void {
    if (this.outputs.delete(toolUseId)) this.events.toolOutput?.(toolUseId, null);
  }

  /** Says what Codex waits on, when that changed: a safety check, or its MCP servers before the turn's first item. */
  private updateWait(): void {
    const text = this.buffering ? CODEX_WAIT_SAFETY : !this.itemSeen && this.startingServers.size ? CODEX_WAIT_MCP : null;
    if (text === this.waitText) return;
    this.waitText = text;
    this.events.waiting?.(text);
  }

  private compacted(): void {
    this.compacting = false;
    this.events.compacting?.(false);
  }

  private retry(retry: ApiRetry | null): void {
    this.retrying = retry ? retry.attempt : 0;
    this.events.apiRetry?.(retry);
  }

  /** Codex's plan steps as Claude Code's to-do list, kept by Seshboard since Codex's thread doesn't have them. */
  private planUpdated(turnId: string, plan: unknown): void {
    if (!Array.isArray(plan)) return;
    const todos = plan.map(obj).flatMap((step) => {
      const content = str(step.step);
      return content ? [{ content, status: TODO_STATUS[str(step.status) ?? ''] ?? 'pending' }] : [];
    });
    if (!todos.length) return;
    const id = [turnId || this.threadId, 'todos', randomUUID()].join(ID_JOIN).replace(/:/g, '_');
    this.note(turnId, [
      { role: 'assistant', content: [{ type: 'tool_use', id, name: 'TodoWrite', input: { todos } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: 'Updated the to-do list' }] },
    ]);
  }

  /**
   * Messages Codex's thread doesn't have, which Seshboard keeps and puts back by their time when the session is read.
   * Their ids are new each time (unless `note` is given): Seshboard keeps a note once per id, and a session runs here
   * again after a restart.
   */
  private note(turnId: string, bodies: Array<{ role: 'user' | 'assistant' | 'system'; content: unknown[] }>, note: string = randomUUID()): void {
    const timestamp = new Date(this.now()).toISOString();
    const messages: RawSessionMessage[] = bodies.map((body, i) => ({
      type: body.role,
      uuid: [turnId || this.threadId, 'note', note, i].join(ID_JOIN).replace(/:/g, '_'),
      message: body,
      parent_tool_use_id: null,
      timestamp,
    }));
    this.clear();
    this.events.messages(messages, { keep: true });
  }

  private emit(messages: RawSessionMessage[]): void {
    if (!messages.length) return;
    // The complete message takes the place of what streamed.
    this.clear();
    this.events.messages(messages);
  }

  private delta(kind: 'text' | 'thinking' | 'tool', text: unknown): void {
    if (typeof text !== 'string' || !text) return;
    this.streaming = true;
    this.events.stream({ kind, text });
  }

  private clear(): void {
    if (!this.streaming) return;
    this.streaming = false;
    this.events.stream({ kind: 'clear', text: '' });
  }
}
