/*
 * Your canvases' preferences (docs/canvases.md, #384): where your canvases folder is, how long a canvas runs with
 * nobody using it, and per canvas whether it is on and when it stops.
 * Plain TypeScript: main keeps them with the other preferences and sends them to the engine.
 */

/** A canvas's id as the app passes it: a project's canvas by its folder name, one of yours with `~` before it. */
export const CANVAS_ID = /^~?[a-z0-9][a-z0-9-]{0,39}$/;
/** What marks one of your canvases' ids. */
export const MY_CANVAS = '~';
export const isMyCanvas = (id: string): boolean => id.startsWith(MY_CANVAS);
/** A canvas's folder name, without the `~` of one of yours. */
export const canvasFolderName = (id: string): string => (isMyCanvas(id) ? id.slice(MY_CANVAS.length) : id);

/** How many minutes a canvas runs with nobody using it. */
export const CANVAS_IDLE_MINUTES = [1, 5, 15, 60] as const;
export type CanvasIdleMinutes = (typeof CANVAS_IDLE_MINUTES)[number];
/** One canvas's Stop when idle: the default, a number of minutes, or never (it starts with the app and keeps running). */
export type CanvasIdle = 'default' | CanvasIdleMinutes | 'never';
export const CANVAS_IDLE_CHOICES: readonly CanvasIdle[] = ['default', ...CANVAS_IDLE_MINUTES, 'never'];

/** One of your canvases' choices on this computer. Left out: on, the default idle time. */
export interface CanvasPref {
  /** Off: it does not run, shows on no rail, and the agent does not list it. */
  on?: boolean;
  idle?: CanvasIdle;
}

/** How long a canvas runs with nobody using it, in milliseconds, or null for never. */
export function canvasIdleMs(pref: CanvasPref | undefined, defaultMinutes: CanvasIdleMinutes): number | null {
  const idle = pref?.idle ?? 'default';
  if (idle === 'never') return null;
  return (idle === 'default' ? defaultMinutes : idle) * 60_000;
}

/** A canvas's choices as stored, or nothing for anything else. */
function readPref(raw: unknown): CanvasPref | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const pref: CanvasPref = {};
  if (typeof value.on === 'boolean' && !value.on) pref.on = false;
  if ((CANVAS_IDLE_CHOICES as readonly unknown[]).includes(value.idle) && value.idle !== 'default') pref.idle = value.idle as CanvasIdle;
  return pref;
}

/** Your canvases' choices as stored, by id (`~name`), dropping what is not one. */
export function sanitizeCanvasPrefs(raw: unknown): Record<string, CanvasPref> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, CanvasPref> = {};
  for (const [id, value] of Object.entries(raw).slice(0, 200)) {
    if (!CANVAS_ID.test(id) || !isMyCanvas(id)) continue;
    const pref = readPref(value);
    if (pref && Object.keys(pref).length) out[id] = pref;
  }
  return out;
}

/** The canvases shown on the activity bar, in order: each once, your canvases only. */
export const sanitizeNavCanvases = (raw: unknown): string[] =>
  Array.isArray(raw) ? [...new Set(raw.filter((id): id is string => typeof id === 'string' && CANVAS_ID.test(id) && isMyCanvas(id)))].slice(0, 30) : [];

/** A canvas's choices after one change: a value at its default is left out. */
export function withCanvasPref(prefs: Readonly<Record<string, CanvasPref>>, id: string, change: CanvasPref): Record<string, CanvasPref> {
  const merged: CanvasPref = { ...prefs[id], ...change };
  const next = { ...prefs };
  const kept = readPref(merged);
  if (kept && Object.keys(kept).length) next[id] = kept;
  else delete next[id];
  return next;
}

/** A project's canvas left off the rail of its sessions, by canvas and project (`canvasSessionKey`). */
export const sanitizeRailHiddenCanvases = (raw: unknown): string[] =>
  Array.isArray(raw)
    ? [
        ...new Set(
          raw.filter((key): key is string => {
            if (typeof key !== 'string' || key.length > 4200) return false;
            const [id, project, ...rest] = key.split('\n');
            return rest.length === 0 && !!project && CANVAS_ID.test(id!) && !isMyCanvas(id!);
          }),
        ),
      ].slice(-500)
    : [];

/** The sessions each canvas started, per canvas and project (`canvasSessionKey`), newest last. */
export const canvasSessionKey = (id: string, project: string | null): string => `${id}\n${project ?? ''}`;

/** The sessions each canvas started as stored: at most 20 per canvas and project, at most 200 keys. */
export function sanitizeCanvasSessions(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string[]> = {};
  for (const [key, ids] of Object.entries(raw).slice(-200)) {
    const [id] = key.split('\n');
    if (!id || !CANVAS_ID.test(id) || !Array.isArray(ids)) continue;
    const kept = [...new Set(ids.filter((value): value is string => typeof value === 'string' && value.length > 0 && value.length <= 100))].slice(-20);
    if (kept.length) out[key] = kept;
  }
  return out;
}

/**
 * The sessions each canvas started after one went on under another id (/clear): the new one comes right after the old,
 * which stays a session of its own. Null when no canvas started it, or it is there already.
 */
export function followCanvasSession(kept: Readonly<Record<string, string[]>>, from: string, to: string): Record<string, string[]> | null {
  const moved = Object.entries(kept).filter(([, ids]) => ids.includes(from) && !ids.includes(to));
  if (!moved.length) return null;
  return { ...kept, ...Object.fromEntries(moved.map(([key, ids]) => [key, ids.flatMap((id) => (id === from ? [from, to] : [id])).slice(-20)])) };
}
