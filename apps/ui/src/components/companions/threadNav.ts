import { trayGroups, type JobFilterItem, type JobFilterState } from '@seshboard/protocol/client';

/*
 * Previous and next in a job's thread (#424): through the jobs of the tray state the thread was opened from, in the
 * tray's order (`trayGroups`), with "2 of 3". The list is the one you started from, so a job you read and left (it moves
 * on to Done today) is still one step back; a job that comes into that state meanwhile joins it at its place in the
 * tray. Done and Review later set the job aside and open the next one still in that state; with none left, the thread
 * closes. Pure, so tests import it.
 */

/** A thread's run through one tray state: the jobs in order, and the ones Done or Review later set aside. */
export interface ThreadNav {
  state: JobFilterState;
  ids: readonly string[];
  setAside: readonly string[];
}

/** Where the open job is in its run: 1-based for "2 of 3", and the jobs either side (null at the ends: no wrapping). */
export interface NavPlace {
  index: number;
  total: number;
  previous: string | null;
  next: string | null;
}

/** The jobs of a tray state, in the tray's order: Done's today first, then its earlier ones. */
export function trayIds(jobs: readonly JobFilterItem[], state: JobFilterState, dayStart: number): string[] {
  const groups = trayGroups(jobs, [], dayStart);
  const cards = groups.cards[state].flatMap((card) => (card.kind === 'job' ? [card.job.id] : []));
  return state === 'done' ? [...cards, ...groups.earlier.map((job) => job.id)] : cards;
}

/** A run from the state `job` is in now: that state's jobs, `job` among them (at the end, if the tray doesn't list it). */
export function startNav(state: JobFilterState, live: readonly string[], job: string): ThreadNav {
  return { state, ids: live.includes(job) ? [...live] : [...live, job], setAside: [] };
}

/**
 * The run's jobs now: its own, less those that are gone (`exists`), with the jobs that came into its state since
 * (`live`, in the tray's order) each put before the next job of the tray the run holds, or at its end.
 */
export function navIds(nav: ThreadNav, live: readonly string[], exists: (job: string) => boolean = () => true): string[] {
  const out = nav.ids.filter(exists);
  const held = new Set(out);
  const aside = new Set(nav.setAside);
  live.forEach((id, i) => {
    if (held.has(id) || aside.has(id)) return;
    const before = live.slice(i + 1).find((other) => held.has(other));
    out.splice(before === undefined ? out.length : out.indexOf(before), 0, id);
    held.add(id);
  });
  return out;
}

/** The open job's place in its run, or null when the run doesn't hold it. */
export function navPlace(ids: readonly string[], job: string): NavPlace | null {
  const at = ids.indexOf(job);
  if (at < 0) return null;
  return { index: at + 1, total: ids.length, previous: at > 0 ? ids[at - 1]! : null, next: at + 1 < ids.length ? ids[at + 1]! : null };
}

/**
 * Done or Review later on `job`: it leaves the run, and the next job still in the run's state (`live`) opens: the one
 * after it, else the nearest before it, else none (the thread closes).
 */
export function moveOn(nav: ThreadNav, job: string, live: readonly string[], exists: (job: string) => boolean = () => true): { nav: ThreadNav; open: string | null } {
  const ids = navIds(nav, live, exists);
  const at = ids.indexOf(job);
  const stillThere = new Set(live);
  const waiting = (id: string) => id !== job && stillThere.has(id);
  const after = at < 0 ? [] : ids.slice(at + 1);
  const before = at < 0 ? ids : ids.slice(0, at).reverse();
  const open = after.find(waiting) ?? before.find(waiting) ?? null;
  return { nav: { state: nav.state, ids: ids.filter((id) => id !== job), setAside: [...nav.setAside.filter((id) => id !== job), job] }, open };
}
