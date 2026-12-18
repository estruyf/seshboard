/** Where the open job is in its run: 1-based for "2 of 3", and the jobs either side (null at the ends: no wrapping). */
export interface NavPlace {
  index: number;
  total: number;
  previous: string | null;
  next: string | null;
}

/** The open job's place in its run, or null when the run doesn't hold it. */
export function navPlace(ids: readonly string[], job: string): NavPlace | null {
  const at = ids.indexOf(job);
  if (at < 0) return null;
  return { index: at + 1, total: ids.length, previous: at > 0 ? ids[at - 1]! : null, next: at + 1 < ids.length ? ids[at + 1]! : null };
}
