import { TOOL_OUTPUT_TAIL, type ToolOutput } from '@seshboard/protocol';

/** What a running tool adds: printed text (`append`), or a status line that takes the place of the last (`progress`). Null: it ended. */
export type ToolOutputUpdate = { append: string } | { progress: string } | null;

/** How often the windows hear a running tool's output, at most: a build can print thousands of lines a second. */
export const TOOL_OUTPUT_MS = 150;

/** Terminal escapes (colours, cursor moves), which the card shows as plain text. An OSC (`ESC ]`) is only whole with its end. */
const ESCAPES = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\^_])/g;
/** An escape the chunk cut off at its end: the next chunk completes it. */
const PARTIAL = /\u001b(?:\[[0-?]*[ -/]*|\][^\u0007\u001b]*\u001b?)?$/;
/** Longer than any escape a terminal sends unfinished: text, not an escape to wait for. */
const PARTIAL_MAX = 256;
/** Control characters other than tab, newline and carriage return (which `appendTail` reads), never shown. */
const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** The text to show: no escape waiting for its end, no control characters. */
export function shownTail(text: string): string {
  return text.replace(PARTIAL, '').replace(CONTROLS, '');
}

/**
 * The tail of a tool's output with `chunk` added: escapes and control characters left out, a line a progress bar
 * redraws (`\r`) as it ends, and only the last `max` characters, from a line's start where one is in them. An escape the
 * chunk cut off stays at the end until the next chunk ends it (`shownTail` leaves it out). Pure.
 */
export function appendTail(tail: string, chunk: string, max = TOOL_OUTPUT_TAIL): string {
  const all = (tail + chunk).replace(ESCAPES, '');
  const partial = all.match(PARTIAL)?.[0] ?? '';
  const held = partial.length > PARTIAL_MAX ? '' : partial;
  return cutTail(all.slice(0, all.length - partial.length).replace(CONTROLS, ''), max) + held;
}

/** `raw` with its line breaks and redrawn lines read, cut to its last `max` characters. */
function cutTail(raw: string, max: number): string {
  const text = raw.replace(/\r\n/g, '\n');
  // A carriage return starts its line again: only what follows the last one stays (one at the very end waits for more).
  const lines = text.split('\n').map((line) => {
    const at = line.lastIndexOf('\r', line.length - 2);
    return at < 0 ? line : line.slice(at + 1);
  });
  const joined = lines.join('\n');
  if (joined.length <= max) return joined;
  const cut = joined.slice(-max);
  const start = cut.indexOf('\n');
  return start >= 0 && start < cut.length - 1 ? cut.slice(start + 1) : cut;
}

/**
 * Running tools' live output for the windows, by session and the tool's card (`tool_use` id). Updates are kept as a
 * tail of a few KB and sent at most every `TOOL_OUTPUT_MS`; an end, or the session's turn ending, sends a null so the
 * windows drop it. Provider-neutral: any driver that hears a tool print can feed it.
 */
export class ToolOutputs {
  private readonly outputs = new Map<string, Map<string, { kind: ToolOutput['kind']; text: string }>>();
  private readonly dirty = new Map<string, Set<string>>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly emit: (output: ToolOutput) => void,
    private readonly intervalMs = TOOL_OUTPUT_MS,
  ) {}

  update(sessionId: string, toolUseId: string, update: ToolOutputUpdate): void {
    let tools = this.outputs.get(sessionId);
    if (update === null) {
      if (!tools?.delete(toolUseId)) return;
      this.dirty.get(sessionId)?.delete(toolUseId);
      if (!tools.size) this.outputs.delete(sessionId);
      this.emit({ sessionId, toolUseId, kind: 'output', text: null });
      return;
    }
    if (!tools) this.outputs.set(sessionId, (tools = new Map()));
    const kept = tools.get(toolUseId);
    const next =
      'progress' in update
        ? { kind: 'progress' as const, text: shownTail(update.progress.replace(ESCAPES, '')).slice(-TOOL_OUTPUT_TAIL) }
        : { kind: 'output' as const, text: appendTail(kept?.kind === 'output' ? kept.text : '', update.append) };
    if (kept && kept.kind === next.kind && kept.text === next.text) return;
    tools.set(toolUseId, next);
    let dirty = this.dirty.get(sessionId);
    if (!dirty) this.dirty.set(sessionId, (dirty = new Set()));
    dirty.add(toolUseId);
    if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), this.intervalMs);
      this.timer.unref?.();
    }
  }

  /** The session's turn ended (or it closed): what it had goes, with a null for each. */
  drop(sessionId: string): void {
    for (const toolUseId of [...(this.outputs.get(sessionId)?.keys() ?? [])]) this.update(sessionId, toolUseId, null);
  }

  /** What the session's tools show now, for a window that starts watching mid-command. */
  current(sessionId: string): ToolOutput[] {
    return [...(this.outputs.get(sessionId) ?? [])].map(([toolUseId, { kind, text }]) => ({ sessionId, toolUseId, kind, text: shownTail(text) }));
  }

  /** Sends what changed since the last time. */
  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const dirty = [...this.dirty];
    this.dirty.clear();
    for (const [sessionId, ids] of dirty) {
      for (const toolUseId of ids) {
        const output = this.outputs.get(sessionId)?.get(toolUseId);
        if (output) this.emit({ sessionId, toolUseId, kind: output.kind, text: shownTail(output.text) });
      }
    }
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
