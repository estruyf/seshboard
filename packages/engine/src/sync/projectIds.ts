import { pathInside } from '@seshboard/protocol';

/**
 * How sync names a project on every device: by its Git remote, never by its path (docs/device-sync.md, Projects).
 * Pure, and independent of the platform it runs on, so the same tests cover a Mac and a Windows device.
 */

/**
 * A remote URL as `host/path`, lowercased, without the scheme, user, port and `.git`: `git@github.com:Owner/Repo.git`,
 * `https://github.com/owner/repo` and `ssh://git@github.com:22/owner/repo` all become `github.com/owner/repo`. Azure
 * DevOps' two forms (`https://dev.azure.com/o/p/_git/r`, `git@ssh.dev.azure.com:v3/o/p/r`) become
 * `dev.azure.com/o/p/r`. Null for a remote that is a folder on this computer, which names nothing on another one.
 */
export function normaliseRemote(url: string): string | null {
  let text = url.trim();
  if (!text) return null;
  // A local remote: a path, or file://.
  if (/^file:/i.test(text) || text.startsWith('/') || text.startsWith('.') || /^[A-Za-z]:[\\/]/.test(text) || text.startsWith('\\\\')) return null;
  let host: string;
  let path: string;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(text);
  if (scheme) {
    const rest = scheme[2]!;
    const slash = rest.indexOf('/');
    const authority = slash === -1 ? rest : rest.slice(0, slash);
    path = slash === -1 ? '' : rest.slice(slash + 1);
    host = authority.replace(/^[^@]*@/, '').replace(/:\d*$/, '');
  } else {
    // scp-like: [user@]host:path
    const scp = /^(?:[^@/]+@)?([^:/]+):(.*)$/.exec(text);
    if (!scp) return null;
    host = scp[1]!;
    path = scp[2]!;
  }
  host = host.toLowerCase().replace(/^www\./, '');
  path = path.replace(/\\/g, '/').replace(/\/+$/, '').replace(/\.git$/i, '').replace(/^\/+/, '');
  if (!host || !path) return null;
  text = `${host}/${path}`.toLowerCase();
  // Azure DevOps.
  const azure = /^(?:ssh\.)?dev\.azure\.com\/(?:v3\/)?([^/]+)\/([^/]+)\/(?:_git\/)?([^/]+)$/.exec(text);
  if (azure) return `dev.azure.com/${azure[1]}/${azure[2]}/${azure[3]}`;
  const visualstudio = /^([^.]+)\.visualstudio\.com\/(?:defaultcollection\/)?([^/]+)\/_git\/([^/]+)$/.exec(text);
  if (visualstudio) return `dev.azure.com/${visualstudio[1]}/${visualstudio[2]}/${visualstudio[3]}`;
  return text;
}

/** The prefix of a project id made up for a repository without a remote. */
export const LOCAL_PREFIX = 'local:';

/** A project's id: the remote's, plus `#sub/folder` for a project that is a folder inside its repository (a monorepo). */
export function projectIdOf(remote: string, subfolder: string): string {
  return subfolder ? `${remote}#${subfolder}` : remote;
}

export function parseProjectId(id: string): { remote: string; subfolder: string } {
  const hash = id.indexOf('#');
  return hash === -1 ? { remote: id, subfolder: '' } : { remote: id.slice(0, hash), subfolder: id.slice(hash + 1) };
}

/** The part of `root` inside the repository's top folder, with `/` between parts ('' for the top itself). */
export function subfolderOf(root: string, top: string): string | null {
  const inside = pathInside(root, top);
  return inside === null ? null : inside.replace(/\\/g, '/').replace(/\/+$/, '');
}

/** What git says about a folder, for matching it to a project id. */
export interface FolderFacts {
  /** The folder itself. */
  root: string;
  /** The main repository's top folder (a worktree's main checkout), or null outside git. */
  repoTop: string | null;
  /** The folder inside its repository ('' at the top), in `/` form. */
  subfolder: string;
  /** Remote name → URL. */
  remotes: Record<string, string>;
  /**
   * The folder a project id of it points at: the main checkout (for a worktree too), or for a folder inside the
   * repository, that folder in the main checkout. Defaults to `root`.
   */
  projectPath?: string;
}

/**
 * The ids a folder answers to, best first: `origin`'s, then `upstream`'s (the original of a fork), then any other
 * remote's. Empty for a folder without a remote that names a repository.
 */
export function candidateIds(facts: FolderFacts): string[] {
  const order = [facts.remotes.origin, facts.remotes.upstream, ...Object.entries(facts.remotes).filter(([name]) => name !== 'origin' && name !== 'upstream').map(([, url]) => url)];
  const ids: string[] = [];
  for (const url of order) {
    const remote = url ? normaliseRemote(url) : null;
    if (remote) ids.push(projectIdOf(remote, facts.subfolder));
  }
  return [...new Set(ids)];
}

/** A short name for a project id: the repository's name, and its folder for a monorepo project. */
export function projectLabel(id: string): string {
  if (id.startsWith(LOCAL_PREFIX)) return 'Project without a remote';
  const { remote, subfolder } = parseProjectId(id);
  const parts = remote.split('/');
  const repo = parts.slice(-2).join('/');
  return subfolder ? `${repo} › ${subfolder}` : repo;
}

/**
 * The folders on this device that hold a project id, how strongly: `origin` (or the only remote) is a match, `upstream`
 * is a fork's. Folders of one repository (its worktrees, a folder inside it) count once, by their repository top.
 */
export function matchFolders(id: string, folders: readonly FolderFacts[]): { strong: string[]; fork: string[] } {
  const strong = new Map<string, string>();
  const fork = new Map<string, string>();
  for (const facts of folders) {
    const ids = candidateIds(facts);
    const key = `${facts.repoTop ?? facts.root}\0${facts.subfolder}`;
    const origin = facts.remotes.origin ? normaliseRemote(facts.remotes.origin) : null;
    const first = ids[0];
    // With an origin, only origin is a match; without one, the first remote that names a repository.
    if ((origin ? projectIdOf(origin, facts.subfolder) : first) === id) {
      if (!strong.has(key)) strong.set(key, facts.projectPath ?? facts.root);
    } else if (ids.includes(id) && !fork.has(key)) fork.set(key, facts.projectPath ?? facts.root);
  }
  return { strong: [...strong.values()], fork: [...fork.values()] };
}
