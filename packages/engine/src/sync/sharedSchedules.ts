import { runsOnName, type Schedule, type ScheduleComputers, type SyncComingBack } from '@seshboard/protocol';
import type { ScheduleStore } from '../schedules/scheduleStore.ts';
import { decidePlace, readPlaces, RECENT_MS, type Place, type PlaceCandidate, type SchedulePlaces } from '../schedules/schedulePlaces.ts';
import type { SyncItem } from './itemFormat.ts';
import type { ItemSource, LocalRead, WriteOutcome } from './itemSources.ts';
import type { BaseEntry, LocalItem } from './reconcile.ts';
import type { DeviceRecord } from './syncStore.ts';

/**
 * Where each synced schedule runs, as items of their own (docs/device-sync.md, Where a schedule runs). A Seshboard from
 * before this (1.6.0 and older) drops what it doesn't know from a schedule and sends it back without it, so it can't be
 * a field there. It leaves a kind it doesn't know alone, and says that it needs an update.
 *
 * For such a computer the schedule itself goes out paused (`maskPaused`) when it runs on one computer that knows about
 * this. The real pause is here, so that one never comes back.
 *
 * The name sorts after `seshboard/`: a schedule comes in before where it runs, in the same round.
 */
export const SHARED_SCHEDULE = 'shared-schedule/';

const SCHEDULE = 'seshboard/schedule/';
export const sharedScheduleId = (id: string) => `${SHARED_SCHEDULE}${encodeURIComponent(id)}`;

interface SharedSchedule {
  places: Place[];
  paused: boolean;
  pausedReason: string | null;
  /** An `after` end's count of runs, and the runs you skipped: they move with it. Left out for every computer. */
  done?: number;
  skipped?: string[];
}

function readShared(item: SyncItem): SharedSchedule | null {
  try {
    const raw = JSON.parse(Object.values(item.files ?? {})[0] ?? 'null') as Record<string, unknown> | null;
    const places = readPlaces(raw?.places);
    if (!raw || !places?.length) return null;
    return {
      places,
      paused: raw.paused === true,
      pausedReason: typeof raw.pausedReason === 'string' ? raw.pausedReason.slice(0, 200) : null,
      ...(typeof raw.done === 'number' ? { done: raw.done } : {}),
      ...(Array.isArray(raw.skipped) ? { skipped: raw.skipped.filter((t): t is string => typeof t === 'string') } : {}),
    };
  } catch {
    return null;
  }
}

const MASK = /^Runs on .+\. Update Seshboard on this computer\.$/s;
const maskReason = (name: string) => `Runs on ${name}. Update Seshboard on this computer.`;
/** Whether a synced schedule is paused only for computers that don't know where it runs. */
export const isMask = (reason: unknown) => typeof reason === 'string' && MASK.test(reason);

const scheduleOf = (files: LocalItem['files'] | null | undefined): Record<string, unknown> | null => {
  try {
    return JSON.parse(Object.values(files ?? {})[0] ?? 'null') as Record<string, unknown> | null;
  } catch {
    return null;
  }
};

/** Whether two synced versions of a schedule say the same: not when they were saved, nor a pause for older Seshboards. */
export function sameSchedule(a: LocalItem['files'] | null, b: LocalItem['files'] | null): boolean {
  const [x, y] = [scheduleOf(a), scheduleOf(b)];
  if (!x || !y) return false;
  const masked = isMask(x.pausedReason) || isMask(y.pausedReason);
  const strip = ({ updatedAt: _u, paused, pausedReason, ...rest }: Record<string, unknown>) => JSON.stringify(Object.entries({ ...rest, ...(masked ? {} : { paused, pausedReason }) }).sort(([m], [n]) => (m < n ? -1 : 1)));
  return strip(x) === strip(y);
}

/**
 * What ticking Schedules again in What to sync changes on this computer, by name, so it shows before it happens. The
 * same rules as `comingBack` in reconcile.ts. `paused`: whether a schedule is paused here. `folderHere`: whether a
 * synced folder is on this computer. Pure.
 */
export function schedulesComingBack(input: { local: ReadonlyMap<string, LocalItem>; remote: ReadonlyMap<string, SyncItem>; base: ReadonlyMap<string, BaseEntry>; paused(id: string): boolean; folderHere(cwd: string): boolean }): Omit<SyncComingBack, 'reached'> {
  const out: Omit<SyncComingBack, 'reached'> = { replaced: [], removed: [], added: [], sent: [] };
  for (const itemId of [...new Set([...input.local.keys(), ...input.remote.keys()])].filter((i) => i.startsWith(SCHEDULE)).sort()) {
    const [mine, theirs] = [input.local.get(itemId), input.remote.get(itemId)];
    const id = decodeURIComponent(itemId.slice(SCHEDULE.length));
    const name = String(scheduleOf(mine?.files ?? theirs?.files)?.name ?? id);
    if (!mine) {
      const cwd = (scheduleOf(theirs?.files)?.draft as { cwd?: unknown } | undefined)?.cwd;
      if (theirs && !theirs.deleted && typeof cwd === 'string' && input.folderHere(cwd)) out.added.push({ id, name });
    } else if (!theirs || (theirs.deleted && !input.base.has(itemId))) out.sent.push({ id, name });
    else if (theirs.deleted) out.removed.push({ id, name });
    else {
      const item = input.remote.get(sharedScheduleId(id));
      const paused = (item && !item.deleted ? readShared(item)?.paused : undefined) ?? scheduleOf(theirs.files)?.paused === true;
      const here = input.paused(id);
      const pause = here === paused ? null : paused ? ('paused' as const) : ('resumed' as const);
      if (pause || !sameSchedule(mine.files, theirs.files)) out.replaced.push({ id, name, pause });
    }
  }
  return out;
}

/** What a sync round read, once the other computers' changes are in. */
export interface PulledInfo {
  /** The sync location answered, so this is what the other computers see too. */
  online: boolean;
  at: number;
  remote: ReadonlyMap<string, SyncItem>;
  devices: readonly DeviceRecord[];
  /** The computer an item came from first, or null when its history doesn't go back that far. */
  creator(itemId: string): string | null;
  /** Items that sync here again after their line in What to sync was off. */
  comingBack: ReadonlySet<string>;
}

const TELL_EVERY_MS = 15 * 60_000;

export interface SharedSchedulesOptions {
  schedules: ScheduleStore;
  places: SchedulePlaces;
  self(): { id: string; name: string };
  /** Sync is on here. */
  on(): boolean;
  /** The folders of the projects that sync here. */
  folders(): string[];
  /** Who runs what, or what is known of the other computers, changed. */
  changed(): void;
}

export class SharedSchedules implements ItemSource {
  readonly prefix = SHARED_SCHEDULE;
  private others: ScheduleComputers['others'] = [];
  private pulledAt: number | null = null;
  private ask: ScheduleComputers['ask'] = null;
  private last = '';

  constructor(private readonly o: SharedSchedulesOptions) {}

  /** The computers, as the windows show them. */
  computers(): ScheduleComputers {
    const { schedules, places } = this.o;
    const all = schedules.list();
    const synced = this.o.on();
    const undecided = new Set(all.filter((s) => s.runsOn === null).map((s) => s.id));
    const ids = synced ? (this.ask?.ids.filter((id) => undecided.has(id)) ?? []) : [];
    return {
      self: this.o.self(),
      synced,
      pulledAt: synced ? this.pulledAt : null,
      others: synced ? this.others : [],
      folders: synced ? this.o.folders() : [],
      elsewhere: all.filter((s) => !places.runsHere(s.id)).map((s) => s.id),
      moving: all.filter((s) => places.moving(s.id)).map((s) => s.id),
      ask: ids.length ? { ids, twice: this.ask!.twice } : null,
    };
  }

  /** What this computer's record in the sync says: when it ran the schedules that aren't decided yet. */
  runs(): Record<string, number[]> {
    return Object.fromEntries(this.o.schedules.list().flatMap((s) => (s.runsOn === null && this.o.places.shared(s.draft.cwd) ? [[s.id, runsOf(s)]] : [])));
  }

  /** Before a round reads this computer's side: take over what the sync says, decide what can be, and ready the moves. */
  pulled(info: PulledInfo): void {
    const { schedules, places } = this.o;
    const self = this.o.self();
    this.others = info.devices.filter((d) => d.id !== self.id).map((d) => ({ id: d.id, name: d.name, lastSyncedAt: d.lastSyncedAt, old: d.scheduleRuns === null }));
    const all = schedules.list();
    if (info.online) {
      this.pulledAt = info.at;
      this.comeBack(info, new Map(all.map((s) => [s.id, s])));
      for (const { id, pausedReason, draft } of all) {
        // With Schedules off in What to sync, the copy here is this computer's own.
        if (!places.shared(draft.cwd)) continue;
        const item = info.remote.get(sharedScheduleId(id));
        const shared = item && !item.deleted ? readShared(item) : null;
        if (!shared) continue;
        places.seen(id, shared.places);
        // This computer had an older Seshboard until now: its pause was only for that one, and must not go out as yours.
        if (isMask(pausedReason)) schedules.applyShared(id, shared, item!.updatedAt);
      }
    }
    places.settle(all);
    if (info.online) this.decide(info, self);
    places.stamp(info.online);
    this.tell();
  }

  /**
   * Schedules syncs here again: where each runs is what the sync says. When it doesn't, you are asked, and this computer
   * doesn't take it by itself. One that is only here stays this computer's.
   */
  private comeBack(info: PulledInfo, here: ReadonlyMap<string, Schedule>): void {
    const { places } = this.o;
    for (const itemId of info.comingBack) {
      if (!itemId.startsWith(SCHEDULE)) continue;
      const theirs = info.remote.get(itemId);
      const id = decodeURIComponent(itemId.slice(SCHEDULE.length));
      const mine = here.get(id);
      if (!theirs || theirs.deleted || (mine && !places.shared(mine.draft.cwd))) continue;
      const item = info.remote.get(sharedScheduleId(id));
      places.comeBack(id, (item && !item.deleted ? readShared(item)?.places : null) ?? null, mine?.paused ?? true);
    }
  }

  /** Sync is off here (at launch, or just turned off): what wasn't decided runs on this computer, as it did. */
  alone(): void {
    this.o.places.settle(this.o.schedules.list());
    this.tell();
  }

  /** Tells the windows and the timer when something they use changed. */
  tell(): void {
    const now = this.computers();
    // Every round reads the sync, and being told queues one more: the time of it only counts by the quarter of an hour.
    const text = JSON.stringify({ ...now, pulledAt: now.pulledAt && Math.floor(now.pulledAt / TELL_EVERY_MS) });
    if (text === this.last) return;
    this.last = text;
    this.o.changed();
  }

  private decide(info: PulledInfo, self: { id: string; name: string }): void {
    const { schedules, places } = this.o;
    const ids: string[] = [];
    let twice = 0;
    for (const schedule of schedules.list()) {
      // One that came in paused for an older Seshboard has a computer: where it runs is still on its way.
      if (schedule.runsOn !== null || !places.shared(schedule.draft.cwd) || isMask(schedule.pausedReason)) continue;
      const computers: PlaceCandidate[] = [
        { ...self, lastSyncedAt: info.at, runs: runsOf(schedule) },
        ...info.devices.filter((d) => d.id !== self.id).map((d) => ({ id: d.id, name: d.name, lastSyncedAt: d.lastSyncedAt, runs: d.scheduleRuns === null ? null : (d.scheduleRuns[schedule.id] ?? []) })),
      ];
      const clear = decidePlace(computers, info.creator(`${SCHEDULE}${encodeURIComponent(schedule.id)}`), info.at);
      const others = info.devices.some((d) => d.id !== self.id && info.at - d.lastSyncedAt < RECENT_MS);
      const to = places.waits(schedule.id) && others && clear?.kind === 'device' && clear.id === self.id ? null : clear;
      if (to) places.pick(schedule.id, schedule.draft.cwd, to);
      // A paused one runs nowhere: asked once it is on again.
      else if (!schedule.paused) {
        ids.push(schedule.id);
        const seen = new Map<number, number>();
        for (const c of computers) for (const at of new Set(c.runs ?? [])) seen.set(at, (seen.get(at) ?? 0) + 1);
        twice += [...seen.values()].filter((n) => n > 1).length;
      }
    }
    this.ask = ids.length ? { ids, twice } : null;
  }

  // --- The schedules' own items (seshboardItems.ts) ------------------------------------------------------------------

  /**
   * A schedule as it goes into the sync: without where it runs, and paused when it runs on one computer, for those that
   * don't know that. With an older Seshboard as that computer it can't be paused: then every older one runs it.
   */
  toSync(entry: Record<string, unknown>): Record<string, unknown> {
    const { runsOn: _runsOn, ...schedule } = entry;
    const reason = typeof entry.id === 'string' ? this.mask(entry.id) : null;
    return reason ? { ...schedule, paused: true, pausedReason: reason } : schedule;
  }

  private mask(id: string): string | null {
    const to = this.o.places.outgoing(id)?.[0]?.to;
    return to?.kind === 'device' && !this.others.some((d) => d.id === to.id && d.old) ? maskReason(to.name) : null;
  }

  /** A synced schedule as it comes in here: its pause is the one kept with where it runs. */
  fromSync(entry: Record<string, unknown>): Record<string, unknown> {
    const { runsOn: _runsOn, ...schedule } = entry;
    const here = typeof entry.id === 'string' ? this.o.schedules.get(entry.id) : null;
    return here && (isMask(entry.pausedReason) || this.mask(here.id)) ? { ...schedule, paused: here.paused, pausedReason: here.pausedReason } : schedule;
  }

  // --- The items -----------------------------------------------------------------------------------------------------

  async read(): Promise<LocalRead> {
    const out: LocalRead = { items: [], held: [], skipped: [] };
    const { places } = this.o;
    for (const schedule of this.o.schedules.list()) {
      const id = sharedScheduleId(schedule.id);
      const to = places.outgoing(schedule.id);
      if (!places.shared(schedule.draft.cwd) || places.held(schedule.id)) out.skipped.push(id);
      else if (to) {
        const { ends } = schedule.rule;
        const one = to[0]!.to?.kind === 'device';
        const shared: SharedSchedule = {
          places: to,
          paused: schedule.paused,
          pausedReason: schedule.pausedReason,
          ...(one && ends?.kind === 'after' ? { done: ends.done ?? 0 } : {}),
          ...(one ? { skipped: schedule.skippedRuns } : {}),
        };
        out.items.push({ id, label: `Where ${schedule.name} runs`, files: { 'shared.json': `${JSON.stringify(shared, null, 2)}\n` }, modified: Math.max(places.pickedAt(schedule.id), schedule.updatedAt) });
      }
    }
    return out;
  }

  async write(item: SyncItem): Promise<WriteOutcome> {
    const id = decodeURIComponent(item.id.slice(SHARED_SCHEDULE.length));
    if (!this.o.schedules.get(id)) return { deferred: 'Its schedule isn’t on this device' };
    const shared = readShared(item);
    if (!shared) return {};
    this.o.places.adopt(id, shared.places);
    this.o.schedules.applyShared(id, shared, item.updatedAt);
    this.tell();
    this.o.changed();
    return {};
  }

  /** Only a deleted schedule takes this with it. While the schedule is here this stays: without it, it would run everywhere. */
  async remove(): Promise<WriteOutcome> {
    return {};
  }
}

/** When a schedule ran here (started, or went to the queue). */
const runsOf = (schedule: Schedule): number[] => schedule.runs.flatMap((r) => (r.result === 'started' || r.result === 'queued' ? [r.at] : []));

/** "Runs on involv-elio", "Runs on every computer", or that it isn't decided. */
export const runsOnWords = (schedule: Pick<Schedule, 'runsOn'>, computers: ScheduleComputers): string =>
  schedule.runsOn === null ? 'every computer, until you pick one' : schedule.runsOn.kind === 'every' ? 'every computer' : schedule.runsOn.id === computers.self.id ? `this computer (${computers.self.name})` : runsOnName(schedule.runsOn, computers);
