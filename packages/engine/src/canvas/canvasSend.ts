import { CANVAS_MESSAGE_MAX, canvasMessageText, claimsUserApproval, writeCanvasMessage, type CanvasSendChoice, type CanvasSendQuestion, type CompanionSession } from '@seshboard/protocol';
import type { CanvasCompanion, CanvasSendErrorCode, CanvasSent } from '@seshboard/canvas/wire';
import { parseRemoteKey } from '../orchestrator/remoteStart.ts';
import { CanvasCallError, type CanvasCaller } from './canvasCalls.ts';
import type { CanvasSendAllows } from './canvasSendAllows.ts';

/*
 * `host.send` (docs/canvases.md, Sending a message): a canvas sends what you entered in it to a companion or a session.
 * An agent wrote the canvas, so it is not you: a send needs a tap of yours just before, your permission for this canvas's
 * code and this target, and a target within reach; the text goes marked as data (`writeCanvasMessage`).
 */

/** A send counts as yours this long after a tap, click or key in the canvas: time enough for its own save to finish. */
export const CANVAS_SEND_TOUCH_MS = 30_000;
/** At most one message a minute and ten an hour for each canvas and target, as `host.notify`. Longer than a touch lasts, so one tap is never two messages. */
export const CANVAS_SEND_GAP_MS = 60_000;
export const CANVAS_SEND_PER_HOUR = 10;
/** The same text to the same target again within this long is the same message: a page that lost its connection and asks again. */
export const CANVAS_SEND_REPEAT_MS = 5 * 60_000;

/** How long the question waits for your answer; nothing goes without one. */
export const CANVAS_SEND_ASK_MS = 5 * 60_000;

/** Where a message goes: what the permission is kept for (its real id), and its name for you. */
export interface CanvasSendTarget {
  kind: 'companion' | 'session';
  id: string;
  name: string;
  /** A companion that is paused. */
  paused: boolean;
}

/** `gone`: the device that asked went away; `late`: nobody answered. */
export type CanvasSendAnswer = CanvasSendChoice | 'gone' | 'late';

/** Who touched the canvas last: a window here, or a paired phone. The question and `host.showSession` go there. */
export interface CanvasActor {
  /** The phone; null for a window here. */
  device: { id: string; name: string } | null;
  /** `folder`: where the canvas runs, by which a window knows its panel. */
  ask(question: CanvasSendQuestion, folder: string): Promise<CanvasSendAnswer>;
  /** The device may message this target itself: a canvas opened on it never reaches further than it does. */
  reaches(target: { kind: 'companion' | 'session'; id: string }): boolean;
  /** Opens the session there. */
  showSession(folder: string, canvasId: string, sessionId: string): void;
}

export interface CanvasSendDeps {
  companions(): Array<CanvasCompanion & { sessionId: string | null }>;
  /** The sessions the sidebar shows outside Done. */
  sessions(): readonly CompanionSession[];
  projectName(root: string): string;
  allows: CanvasSendAllows;
  /** Puts the message in the companion's chat (or starts it), or in the session, behind what works there. */
  deliver(target: CanvasSendTarget, message: string): Promise<{ sessionId: string; queued: boolean }>;
  /** An allow was given: the settings that list them read them again. */
  allowed(): void;
  log(level: 'info' | 'warn', message: string): void;
  now(): number;
}

const fail = (code: CanvasSendErrorCode, message: string) => new CanvasCallError(`host.send: ${message}`, code);

/** How long ago, for an error: "in 40 seconds". */
const seconds = (ms: number) => `${Math.max(1, Math.ceil(ms / 1000))} seconds`;

export class CanvasSender {
  /** When each canvas's messages to each target went, and when you last said no. */
  private readonly sent = new Map<string, number[]>();
  private readonly refused = new Map<string, number>();
  /** By canvas, target and text: a message under way, and one that went a moment ago. */
  private readonly underWay = new Map<string, Promise<CanvasSent>>();
  private readonly recent = new Map<string, { at: number; sent: CanvasSent }>();
  /** Canvases with a question open: one at a time. */
  private readonly asking = new Set<string>();

  constructor(private readonly deps: CanvasSendDeps) {}

  async send(caller: CanvasCaller, params: unknown): Promise<CanvasSent> {
    const { text: raw, target: wanted } = (params ?? {}) as { text?: unknown; target?: { companion?: unknown; sessionId?: unknown } };
    if (typeof raw !== 'string') throw fail('failed', 'text: say what to send.');
    if (raw.length > CANVAS_MESSAGE_MAX) throw fail('too-long', `the text has ${raw.length} characters, and ${CANVAS_MESSAGE_MAX} is the most.`);
    const text = canvasMessageText(raw);
    if (!text) throw fail('failed', 'text: say what to send.');
    if (claimsUserApproval(text)) throw fail('not-allowed', 'the text holds the words Seshboard puts before an approval you gave. Leave them out.');
    const target = this.target(caller, wanted);
    const canvas = `${caller.trustRoot ?? ''}\0${caller.id}`;
    const pair = `${canvas}\0${target.kind}\0${target.id}`;
    const key = `${pair}\0${text}`;
    // Before anything else, so a page that asks again hears what became of the first one, whatever the limits say now.
    const before = this.recent.get(key);
    if (before && this.deps.now() - before.at < CANVAS_SEND_REPEAT_MS) return { ...before.sent, repeated: true };
    const already = this.underWay.get(key);
    if (already) return already.then((sent) => ({ ...sent, repeated: true }));
    const going = this.go(caller, target, text, canvas, pair).then((sent) => {
      for (const [k, r] of this.recent) if (this.deps.now() - r.at >= CANVAS_SEND_REPEAT_MS) this.recent.delete(k);
      this.recent.set(key, { at: this.deps.now(), sent });
      return sent;
    });
    this.underWay.set(key, going);
    try {
      return await going;
    } finally {
      this.underWay.delete(key);
    }
  }

  private async go(caller: CanvasCaller, target: CanvasSendTarget, text: string, canvas: string, pair: string): Promise<CanvasSent> {
    const now = this.deps.now();
    const touch = caller.touched;
    if (!touch || now - touch.at > CANVAS_SEND_TOUCH_MS) throw fail('no-tap', `a message goes only within ${CANVAS_SEND_TOUCH_MS / 1000} seconds of a tap, click or key in the canvas, on this computer or on a phone.`);
    const times = (this.sent.get(pair) ?? []).filter((at) => now - at < 3_600_000);
    const last = Math.max(times.at(-1) ?? -Infinity, this.refused.get(pair) ?? -Infinity);
    if (now - last < CANVAS_SEND_GAP_MS) throw fail('too-many', `one message a minute to ${target.name} is the most. Try again in ${seconds(CANVAS_SEND_GAP_MS - (now - last))}.`);
    if (times.length >= CANVAS_SEND_PER_HOUR) throw fail('too-many', `${CANVAS_SEND_PER_HOUR} messages an hour to ${target.name} is the most.`);
    const { actor } = touch;
    const unreachable = () => fail('unknown-target', `${target.name} can't be messaged from ${actor.device?.name ?? 'here'}.`);
    if (!actor.reaches(target)) throw unreachable();

    const project = caller.trustRoot && !caller.id.startsWith('~') ? this.deps.projectName(caller.trustRoot) : null;
    // A paused companion is asked about each time: the question says it is paused.
    const code = target.paused ? null : (caller.code?.() ?? null);
    const scope = code !== null && caller.trustRoot ? { trustRoot: caller.trustRoot, canvasId: caller.id, kind: target.kind, targetId: target.id, code } : null;
    if (!scope || !this.deps.allows.has(scope)) {
      if (this.asking.has(canvas)) throw fail('too-many', 'another message of this canvas waits for your answer.');
      this.asking.add(canvas);
      let answer: CanvasSendAnswer;
      try {
        answer = await actor.ask({ canvas: { id: caller.id, name: caller.name, project }, target, text, always: scope !== null }, caller.folder);
      } finally {
        this.asking.delete(canvas);
      }
      if (answer === 'gone') throw fail('offline', `${actor.device?.name ?? 'the window'} went away before you answered. Nothing was sent.`);
      if (answer === 'no' || answer === 'late') {
        this.refused.set(pair, this.deps.now());
        throw fail('not-allowed', answer === 'no' ? `you didn't allow it to message ${target.name}.` : 'nobody answered the question. Nothing was sent.');
      }
      // While you read the question: the target went, or the device may no longer reach it.
      const still = this.target(caller, target.kind === 'companion' ? { companion: target.id } : { sessionId: target.id });
      if (still.id !== target.id || !actor.reaches(target)) throw unreachable();
      if (still.paused && !target.paused) throw fail('not-allowed', `${target.name} was paused meanwhile. Nothing was sent.`);
      // Only for the code you were asked about.
      if (answer === 'always' && scope && caller.code?.() === scope.code) {
        this.deps.allows.add(scope, { name: target.name, deviceId: actor.device?.id ?? null });
        this.deps.allowed();
      }
    }
    // Counted before it goes: a second one meanwhile doesn't slip through.
    const at = this.deps.now();
    this.sent.set(pair, [...times, at]);
    try {
      const gone = await this.deps.deliver(target, writeCanvasMessage({ canvas: caller.id, name: caller.name, project, text }));
      this.deps.log('info', `Canvas ${caller.id} sent ${text.length} characters to ${target.kind} ${target.id}${actor.device ? `, from ${actor.device.name}` : ''}`);
      return { sessionId: gone.sessionId, queued: gone.queued, repeated: false };
    } catch (error) {
      this.sent.set(pair, (this.sent.get(pair) ?? []).filter((t) => t !== at));
      throw fail('failed', `${target.name} didn't get it: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The companion or session a call names, within this canvas's reach, or why not. */
  private target(caller: CanvasCaller, wanted: { companion?: unknown; sessionId?: unknown } | undefined): CanvasSendTarget {
    const companions = this.deps.companions();
    const name = typeof wanted?.companion === 'string' ? wanted.companion.trim() : '';
    const sessionId = typeof wanted?.sessionId === 'string' ? wanted.sessionId.trim() : '';
    if ((name === '') === (sessionId === '')) throw fail('unknown-target', "target: { companion } with a companion's name, or { sessionId }.");
    const attached = caller.companions ?? [];
    const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;
    const mine = companions.filter((c) => attached.some((a) => a === c.id || same(a, c.name)));
    const asTarget = (c: CanvasCompanion): CanvasSendTarget => ({ kind: 'companion', id: c.id, name: c.name, paused: c.paused });
    if (name) {
      const found = mine.find((c) => c.id === name) ?? mine.find((c) => same(c.name, name));
      if (found) return asTarget(found);
      const other = companions.find((c) => c.id === name || same(c.name, name));
      if (other) throw fail('unknown-target', `${other.name} is not one of this canvas's companions. Add it in the canvas's settings (Configure in its header).`);
      if (name.includes('@')) throw fail('unknown-target', `${name.slice(0, 100)} is on another computer. A canvas messages companions on its own computer only.`);
      throw fail('unknown-target', `no companion called "${name.slice(0, 100)}" on this computer. host.companions() lists them.`);
    }
    // A companion's chat is the companion: the same permission, and the same reach.
    const chat = companions.find((c) => c.sessionId === sessionId);
    if (chat) {
      if (mine.includes(chat)) return asTarget(chat);
      throw fail('unknown-target', `${chat.name} is not one of this canvas's companions. Add it in the canvas's settings (Configure in its header).`);
    }
    if (parseRemoteKey(sessionId)) throw fail('unknown-target', 'that session is on another computer. A canvas messages sessions on its own computer only.');
    const session = this.deps.sessions().find((s) => s.id === sessionId);
    if (!session) throw fail('unknown-target', `no session ${sessionId.slice(0, 100)} in the sidebar. host.sessions() lists them.`);
    if (!(caller.projects ?? []).includes(session.projectRoot)) throw fail('unknown-target', `"${session.title.slice(0, 100)}" is not a session of this canvas's project.`);
    return { kind: 'session', id: session.id, name: session.title || 'Session', paused: false };
  }
}
