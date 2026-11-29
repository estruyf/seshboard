import type { CanvasIdle, CanvasIdleMinutes, CanvasListed, CanvasLogLine, ContextItem } from '@seshboard/protocol/client';

/*
 * A project's canvas in a session's side panel (docs/canvases.md): what the panel shows, as pure functions of what the
 * engine lists and what this panel is doing.
 */

/** What the panel shows: the question before a first run, the wait, the page, why it failed, or that it is stopped. */
export type CanvasView = 'trust' | 'starting' | 'page' | 'failed' | 'stopped';

/**
 * `opening`: this panel asked for the page and waits. `error`: its last ask failed. A canvas that runs an older version
 * than its files keeps its page (that version was trusted); the new one asks once you restart it.
 */
export function canvasView(canvas: Pick<CanvasListed, 'trusted' | 'state' | 'url'> & { newer?: boolean }, opening: boolean, error: string | null): CanvasView {
  if (canvas.state === 'running' && canvas.url && canvas.newer) return 'page';
  if (!canvas.trusted) return 'trust';
  if (canvas.state === 'running' && canvas.url) return 'page';
  if (opening || canvas.state === 'starting') return 'starting';
  if (error !== null || canvas.state === 'failed') return 'failed';
  return 'stopped';
}

/**
 * Whether the panel starts the canvas by itself: trusted, not running, not failed (a failure waits for Try again) and
 * not stopped by you (that waits for Start).
 */
export const canvasStartsItself = (canvas: Pick<CanvasListed, 'trusted' | 'state' | 'held'>, error: string | null): boolean => canvas.trusted && canvas.state === 'stopped' && !canvas.held && error === null;

/** The open canvases after a click on one: opened at the end, or closed. */
export const toggleCanvas = (open: readonly string[], id: string, on: boolean): string[] => (on ? (open.includes(id) ? [...open] : [...open, id]) : open.filter((other) => other !== id));

/**
 * Whether what a canvas composed goes to this panel's session: the panel whose page has the keyboard takes it (you
 * clicked there), else the one in the active pane, unless another canvas's page has the keyboard.
 */
export function composeHere(focused: { tagName?: string } | null, page: unknown, active: boolean): boolean {
  if (page !== null && focused === page) return true;
  return active && focused?.tagName !== 'WEBVIEW';
}

/** A Stop when idle choice in words: "Default (5 minutes)", "15 minutes", "Never (keep running)". */
export function idleLabel(choice: CanvasIdle, defaultMinutes: CanvasIdleMinutes): string {
  const words = (n: number) => `${n} minute${n === 1 ? '' : 's'}`;
  if (choice === 'default') return `Default (${words(defaultMinutes)})`;
  if (choice === 'never') return 'Never (keep running)';
  return words(choice);
}

/** The letter on a canvas's rail button. */
export const canvasInitial = (name: string): string => (name.trim().charAt(0) || 'C').toUpperCase();

/** A log line's time of day, as `09:05:07`. */
export const logTime = (at: number): string => {
  const date = new Date(at);
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map((part) => String(part).padStart(2, '0')).join(':');
};

/** How a log line reads: Seshboard's own lines are quiet, the canvas's warnings and errors stand out. */
export const logTone = (line: Pick<CanvasLogLine, 'level' | 'from'>): 'quiet' | 'plain' | 'warn' | 'error' => (line.level === 'error' ? 'error' : line.level === 'warn' ? 'warn' : line.from === 'seshboard' ? 'quiet' : 'plain');

/** Whether the log's end is in view (within a line of it), so new lines keep it there. */
export const atLogEnd = (scrollTop: number, clientHeight: number, scrollHeight: number): boolean => scrollHeight - scrollTop - clientHeight < 24;

/** The log lines a failed canvas's chip carries, newest last. */
const CHANGE_LOG_LINES = 60;
/** At most this much of the log goes in the chip, from its end. */
const CHANGE_LOG_CHARS = 12_000;

/**
 * The chips Change this canvas puts in the message box: the canvas's folder, and, when it failed, why and the end of
 * its log, so the agent starts from the error.
 */
export function changeContext(canvas: Pick<CanvasListed, 'name' | 'dir'>, failure: string | null, lines: readonly CanvasLogLine[]): ContextItem[] {
  const items: ContextItem[] = [{ kind: 'file', path: canvas.dir, directory: true }];
  if (failure === null) return items;
  const log = lines
    .slice(-CHANGE_LOG_LINES)
    .map((line) => `${logTime(line.at)} ${line.from === 'seshboard' ? 'Seshboard' : line.level}: ${line.text}`)
    .join('\n');
  const text = [`${canvas.name} didn't start: ${failure}`, log].filter(Boolean).join('\n\n');
  items.push({ kind: 'text', source: 'output', label: `Log of ${canvas.name}`.slice(0, 200), text: text.length > CHANGE_LOG_CHARS ? text.slice(-CHANGE_LOG_CHARS) : text });
  return items;
}
