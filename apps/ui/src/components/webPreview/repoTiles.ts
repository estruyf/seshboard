import { webPageUrl, type RepoPages, type WorktreePullRequest } from '@seshboard/protocol/client';

/** What a new tab offers of a session's project: its repository, its pull request and its branch, or a companion's repositories. */
export interface RepoTile {
  kind: 'github' | 'repo' | 'pr' | 'branch';
  /** Under the icon, cut when long. */
  name: string;
  /** The tooltip's first line and what a screen reader says. */
  label: string;
  url: string;
}

/** The most tiles: one row, so a pull request that comes later never moves what is under it. */
export const REPO_TILES = 3;

const repoTile = ({ repo }: RepoPages): RepoTile => ({ kind: repo.github ? 'github' : 'repo', name: repo.name, label: `Open ${repo.name}`, url: repo.url });

/** The addresses can come from another computer: only what the browser loads, and shows without a name in front. */
const usable = (tiles: RepoTile[]) => tiles.filter((tile) => webPageUrl(tile.url) !== null).slice(0, REPO_TILES);

/**
 * A session's tiles. `pr` is undefined while gh hasn't answered: the pull request and the branch then wait, and come
 * after the repository together. A merged or closed one counts only on a branch that is still on GitHub and isn't the
 * default one, where it is an older one of a branch that goes on.
 */
export function sessionTiles(pages: RepoPages | null, pr: WorktreePullRequest | null | undefined): RepoTile[] {
  if (!pages) return [];
  const tiles = [repoTile(pages)];
  if (pr === undefined) return usable(tiles);
  if (pr && (pr.state === 'open' || pages.branch)) tiles.push({ kind: 'pr', name: `#${pr.number}`, label: `Open pull request #${pr.number}${pr.state === 'open' ? (pr.draft ? ' (draft)' : '') : ` (${pr.state})`}`, url: pr.url });
  if (pages.branch) tiles.push({ kind: 'branch', name: pages.branch.name, label: `Open branch ${pages.branch.name}`, url: pages.branch.url });
  return usable(tiles);
}

/** A companion's tiles: the repositories of its projects, each once. */
export function projectTiles(pages: readonly (RepoPages | null)[]): RepoTile[] {
  const tiles = pages.flatMap((p) => (p ? [repoTile(p)] : []));
  return usable(tiles.filter((tile, i) => tiles.findIndex((t) => t.url === tile.url) === i));
}
