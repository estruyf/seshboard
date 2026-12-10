/*
 * The pull request chip on a companion's job card (#424, board 16), on the computer and on the phone: its number and
 * state, from the session's own pull request (`Companions.list`'s `pr`). Plain TypeScript, for both.
 */

/** A job's pull request, as its card needs it. */
export interface JobPr {
  number: number;
  url: string;
  state: 'open' | 'merged' | 'closed';
}

/** "PR #212 · open", or null when the job has none. */
export function jobPrLabel(pr: JobPr | null | undefined): string | null {
  return pr ? `PR #${pr.number} · ${pr.state}` : null;
}
