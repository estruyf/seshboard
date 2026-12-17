import type { DatabaseSync } from 'node:sqlite';
import { sameRunsOn, ScheduleRunsOnSchema, type Schedule, type ScheduleRunsOn } from '@seshboard/protocol';

/** A schedule runs on `to` for what is due after `since`; `to` null is every computer, before it was decided. */
export interface Place {
  to: ScheduleRunsOn | null;
  since: number;
}

/**
 * How far ahead a move takes over. What is due until then is still the old computer's, so the move has time to reach
 * the sync, and the old computer (which looks there before each run) to see it.
 */
export const HANDOVER_MS = 2 * 60_000;

interface Entry {
  /** Who runs it, newest first (at most two), as the sync last said. Empty: not decided yet, it runs on every computer. */
  places: Place[];
  /** A move picked here that isn't in the sync yet, and when you picked it. Until then `places` holds. */
  next?: { to: ScheduleRunsOn; at: number };
  /** Runs up to here are not this computer's: its own move got into the sync later than it said. */
  from?: number;
  /**
   * Schedules syncs here again, and the sync doesn't say who runs this one: you are asked, and until then it doesn't run
   * here (the other computers run it). Never this computer's by itself.
   */
  ask?: true;
}

export interface SchedulePlacesOptions {
  /** This computer, by its device sync id and name. */
  self(): { id: string; name: string };
  /** Schedules of this folder sync: sync and its schedules are on, and the folder is in a synced project. */
  shared(cwd: string): boolean;
  now?(): number;
}

const KEY = 'schedule.place:';

/**
 * Which computer runs each schedule. The state in the sync decides, never what was picked here a moment ago: a move
 * counts once it was seen there, and until then the computer that had it runs it. A schedule in no synced project (or
 * with sync off) has nobody to agree with, so a pick counts at once.
 *
 * Kept in `automation_settings`, one row per schedule, not in a column of `schedules`: this also goes into a fix release
 * made from an older schema, where a migration of its own would take a later one's number.
 */
export class SchedulePlaces {
  private readonly entries = new Map<string, Entry>();
  /** The moves this sync round sends, with the moment each takes over. */
  private readonly drafts = new Map<string, Place[]>();
  private readonly statements;

  constructor(
    db: DatabaseSync,
    private readonly o: SchedulePlacesOptions,
  ) {
    this.statements = {
      set: db.prepare('INSERT INTO automation_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'),
      del: db.prepare('DELETE FROM automation_settings WHERE key = ?'),
    };
    for (const row of db.prepare('SELECT key, value FROM automation_settings WHERE substr(key, 1, ?) = ?').all(KEY.length, KEY) as Array<{ key: string; value: string }>) {
      const entry = readEntry(row.value);
      if (entry) this.entries.set(row.key.slice(KEY.length), entry);
    }
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  private put(id: string, entry: Entry): void {
    this.entries.set(id, entry);
    this.statements.set.run(`${KEY}${id}`, JSON.stringify(entry));
  }

  /** This computer as a place to run. */
  here(): ScheduleRunsOn {
    const { id, name } = this.o.self();
    return { kind: 'device', id, name: name.slice(0, 60) };
  }

  shared(cwd: string): boolean {
    return this.o.shared(cwd);
  }

  private mine(to: ScheduleRunsOn | null): boolean {
    return to === null || to.kind === 'every' || to.id === this.o.self().id;
  }

  /** Where it runs, as you picked it; null while it isn't decided. */
  runsOn(id: string): ScheduleRunsOn | null {
    const entry = this.entries.get(id);
    return entry?.next?.to ?? entry?.places[0]?.to ?? null;
  }

  /** Whether it runs here now (a move that isn't in the sync yet doesn't count). */
  runsHere(id: string): boolean {
    const entry = this.entries.get(id);
    return !this.waits(id) && this.mine(entry?.places[0]?.to ?? null);
  }

  /** It isn't decided, and doesn't run here until it is. */
  waits(id: string): boolean {
    const entry = this.entries.get(id);
    return entry?.ask === true && entry.places.length === 0;
  }

  /** It runs on this computer and no other. */
  onlyHere(id: string, cwd: string): boolean {
    const to = this.entries.get(id)?.places[0]?.to ?? null;
    return to?.kind === 'device' ? this.mine(to) : !this.shared(cwd);
  }

  /** A move of it waits for the sync. */
  moving(id: string): boolean {
    return this.entries.get(id)?.next !== undefined;
  }

  /** The runs that are this computer's: those due after `after`, up to and with `until`. Null: none. */
  window(id: string): { after: number; until: number } | null {
    const entry = this.entries.get(id);
    const [now, before] = entry?.places ?? [];
    if (!now) return this.waits(id) ? null : { after: -Infinity, until: Infinity };
    const had = !!before && this.mine(before.to);
    const from = entry?.from ?? -Infinity;
    if (this.mine(now.to)) return { after: Math.max(from, had ? before.since : now.since), until: Infinity };
    return had ? { after: Math.max(from, before.since), until: now.since } : null;
  }

  /** A new schedule: on the computer picked, or this one. Nobody had it before, so it counts at once. */
  create(id: string, to: ScheduleRunsOn | undefined, since: number): void {
    this.put(id, { places: [{ to: to ?? this.here(), since }] });
  }

  /** A schedule put back as it was (Undo). */
  restore(id: string, to: ScheduleRunsOn | null): void {
    if (to) this.put(id, { places: [{ to, since: 0 }] });
    else this.forget(id);
  }

  /** Runs on: `to` from now on. Whether it still waits for the sync. */
  pick(id: string, cwd: string, to: ScheduleRunsOn): boolean {
    const entry = this.entries.get(id) ?? { places: [] };
    const current = entry.places[0] ?? { to: null, since: 0 };
    if (sameRunsOn(this.runsOn(id), to)) return entry.next !== undefined;
    this.drafts.delete(id);
    const { next: _next, ...rest } = entry;
    const now = this.now();
    if (!this.shared(cwd)) this.put(id, { places: [{ to, since: now }, current] });
    else if (sameRunsOn(current.to, to)) this.put(id, rest);
    else {
      this.put(id, { ...rest, next: { to, at: now } });
      return true;
    }
    return false;
  }

  forget(id: string): void {
    this.entries.delete(id);
    this.drafts.delete(id);
    this.statements.del.run(`${KEY}${id}`);
  }

  // --- The sync's side (sync/sharedSchedules.ts) ---------------------------------------------------------------------

  /** A schedule that doesn't sync has only this computer, so it is this one's. */
  settle(schedules: readonly Pick<Schedule, 'id' | 'draft'>[]): void {
    for (const { id, draft } of schedules) {
      const entry = this.entries.get(id);
      if ((entry?.places.length && !entry.next) || this.shared(draft.cwd)) continue;
      if (entry?.next) this.put(id, { places: [{ to: entry.next.to, since: this.now() }, entry.places[0] ?? { to: null, since: 0 }] });
      else this.put(id, { places: [{ to: this.here(), since: 0 }] });
    }
  }

  /**
   * Schedules syncs here again after it was off: what was decided here meanwhile was for this computer alone. `places`
   * is what the sync says, or null when it doesn't say. `paused`: it didn't run here, so nothing missed is made up for.
   */
  comeBack(id: string, places: Place[] | null, paused: boolean): void {
    this.drafts.delete(id);
    this.put(id, places ? { places, ...(paused ? { from: this.now() } : {}) } : { places: [], ask: true });
  }

  /** What the sync says, read from it just now: who runs the schedule, and whether a move made here arrived. */
  seen(id: string, places: Place[]): void {
    const entry = this.entries.get(id);
    const { next, from } = entry ?? {};
    const arrived = next !== undefined && sameRunsOn(places[0]?.to ?? null, next.to);
    const now = this.now();
    // It took longer than the handover: the computer that had it ran what was due meanwhile.
    const late = arrived && places[0]!.since < now && this.mine(next.to) ? now : this.waits(id) && places[0] ? Math.max(now, places[0].since) : from;
    const after: Entry = { places, ...(next && !arrived ? { next } : {}), ...(late !== undefined ? { from: late } : {}) };
    if (JSON.stringify(after) !== JSON.stringify(entry)) this.put(id, after);
  }

  /**
   * The moves this round sends, each from a little ahead of now. Offline none go out: one written now would reach the
   * others hours later, with a moment long past.
   */
  stamp(online: boolean): void {
    this.drafts.clear();
    if (!online) return;
    for (const [id, { places, next }] of this.entries) if (next) this.drafts.set(id, [{ to: next.to, since: this.now() + HANDOVER_MS }, places[0] ?? { to: null, since: 0 }]);
  }

  /** What to send for it; null when it isn't decided. */
  outgoing(id: string): Place[] | null {
    const places = this.drafts.get(id) ?? this.entries.get(id)?.places;
    return places?.length ? places : null;
  }

  /** A move of it can't go out in this round. */
  held(id: string): boolean {
    return this.moving(id) && !this.drafts.has(id);
  }

  /** When the move that waits was picked, for a clash with another computer's: the later one wins. */
  pickedAt(id: string): number {
    return this.entries.get(id)?.next?.at ?? 0;
  }

  /** The sync's places, brought in. A merge that kept this computer's own move leaves it waiting until it is seen there. */
  adopt(id: string, places: Place[]): void {
    if (JSON.stringify(this.drafts.get(id)) === JSON.stringify(places)) return;
    this.drafts.delete(id);
    const from = this.waits(id) && places[0] ? Math.max(this.now(), places[0].since) : this.entries.get(id)?.from;
    this.put(id, { places, ...(from !== undefined ? { from } : {}) });
  }
}

/** Places read from JSON: at most two, newest first; null when they don't read. */
export function readPlaces(raw: unknown): Place[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Place[] = [];
  for (const value of raw.slice(0, 2) as Array<{ to?: unknown; since?: unknown } | null>) {
    const to = value?.to === null ? null : ScheduleRunsOnSchema.safeParse(value?.to);
    if (typeof value?.since !== 'number' || (to && !to.success)) return null;
    out.push({ to: to ? to.data! : null, since: value.since });
  }
  return out;
}

function readEntry(text: string): Entry | null {
  try {
    const raw = JSON.parse(text) as { places?: unknown; next?: { to?: unknown; at?: unknown }; from?: unknown; ask?: unknown };
    const places = readPlaces(raw.places);
    if (!places) return null;
    const to = ScheduleRunsOnSchema.safeParse(raw.next?.to);
    return { places, ...(to.success && typeof raw.next?.at === 'number' ? { next: { to: to.data, at: raw.next.at } } : {}), ...(typeof raw.from === 'number' ? { from: raw.from } : {}), ...(raw.ask === true ? { ask: true as const } : {}) };
  } catch {
    return null;
  }
}

/** A computer in the sync, for `decidePlace`. `runs`: when it ran this schedule; null when its Seshboard doesn't say. */
export interface PlaceCandidate {
  id: string;
  name: string;
  lastSyncedAt: number;
  runs: readonly number[] | null;
}

/** A computer that hasn't synced for this long isn't counted on to run anything. */
export const RECENT_MS = 7 * 86_400_000;

/**
 * Where a schedule from before schedules had a computer runs, from what is known: the only computer left; the one that
 * made it, when no other is known to have run it later; the only one that ever ran it. Null: not clear, so you are asked.
 * `computers` starts with this one.
 */
export function decidePlace(computers: readonly PlaceCandidate[], creator: string | null, now: number): ScheduleRunsOn | null {
  const recent = computers.filter((c, i) => i === 0 || now - c.lastSyncedAt < RECENT_MS);
  const on = (c: PlaceCandidate): ScheduleRunsOn => ({ kind: 'device', id: c.id, name: c.name.slice(0, 60) });
  if (recent.length === 1) return on(recent[0]!);
  const last = (c: PlaceCandidate) => Math.max(0, ...(c.runs ?? []));
  const made = recent.find((c) => c.id === creator);
  if (made) {
    const others = Math.max(0, ...recent.filter((c) => c !== made).map(last));
    if (others === 0 || (made.runs && last(made) >= others)) return on(made);
  }
  const ran = recent.filter((c) => last(c) > 0);
  return ran.length === 1 && recent.every((c) => c.runs) ? on(ran[0]!) : null;
}
