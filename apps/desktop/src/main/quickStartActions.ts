import { readJsonFile, writeFileAtomic } from './jsonFile.ts';

/**
 * Quick start's Actions in the order you use them: each action has a frecency score (how often and how recently it was
 * used). A use adds 1, and the score halves every `HALF_LIFE_MS`, so a habit you dropped sinks within a few weeks while
 * one use doesn't push aside what you use every day. Kept in a small file of its own in the data folder, as
 * `QuickStartUse` keeps the last opening: nothing syncs or exports it.
 */

/** How long a use takes to count half as much. */
export const HALF_LIFE_MS = 7 * 24 * 60 * 60_000;
/** An action's id as the panel names it. Anything else from the page is ignored. */
const ACTION_ID = /^[a-z][a-z-]{0,31}$/;
/** At most this many actions are kept, the weakest dropped first. */
const MAX_ACTIONS = 32;

/** An action's score at the time of its last use. */
export interface Frecency {
  score: number;
  at: number;
}

/** A score as it stands at `now`, halved for every half-life since its last use. */
export function decayed(entry: Frecency, now: number): number {
  const age = Math.max(0, now - entry.at);
  return entry.score * 0.5 ** (age / HALF_LIFE_MS);
}

/** The entry after one more use at `now`. */
export function bump(entry: Frecency | undefined, now: number): Frecency {
  return { score: (entry ? decayed(entry, now) : 0) + 1, at: now };
}

/** Every action's score at `now`. */
export function scoresAt(entries: Readonly<Record<string, Frecency>>, now: number): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const [id, entry] of Object.entries(entries)) scores[id] = decayed(entry, now);
  return scores;
}

/** The stored file, with anything that isn't a valid entry left out. */
export function parseEntries(raw: unknown): Record<string, Frecency> {
  const actions = (raw as { actions?: unknown } | null)?.actions;
  const entries: Record<string, Frecency> = {};
  if (!actions || typeof actions !== 'object') return entries;
  for (const [id, value] of Object.entries(actions as Record<string, unknown>)) {
    const { score, at } = (value ?? {}) as { score?: unknown; at?: unknown };
    if (ACTION_ID.test(id) && typeof score === 'number' && Number.isFinite(score) && score > 0 && typeof at === 'number' && Number.isFinite(at)) entries[id] = { score, at };
  }
  return entries;
}

/** The actions' scores, read once and written on every use (a use is a click, so it is rare). `file` null keeps them in memory (scripted runs). */
export class QuickStartActions {
  #entries: Record<string, Frecency>;

  constructor(private readonly file: string | null) {
    this.#entries = file ? parseEntries(readJsonFile(file)) : {};
  }

  /** Every action's score now. */
  scores(now: number): Record<string, number> {
    return scoresAt(this.#entries, now);
  }

  /** An action was used. An id that isn't one is ignored. */
  used(id: unknown, now: number): void {
    if (typeof id !== 'string' || !ACTION_ID.test(id)) return;
    this.#entries[id] = bump(this.#entries[id], now);
    const ids = Object.keys(this.#entries);
    if (ids.length > MAX_ACTIONS) {
      const weakest = ids.sort((a, b) => decayed(this.#entries[a]!, now) - decayed(this.#entries[b]!, now)).slice(0, ids.length - MAX_ACTIONS);
      for (const drop of weakest) delete this.#entries[drop];
    }
    if (!this.file) return;
    try {
      writeFileAtomic(this.file, `${JSON.stringify({ actions: this.#entries })}\n`);
    } catch {
      // Only the order of the actions depends on it.
    }
  }
}
