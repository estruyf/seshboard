/**
 * A git remote's address as a web page: what the browser's new tab offers for a session's repository. Plain TypeScript
 * (no zod), without network: only what the address itself says.
 */

/** A repository on the web. `url` never holds a user name, a password or a token, whatever the remote's address had. */
export interface RepoWebPage {
  /** `owner/repo`, in the case the remote was written in (GitLab: with its groups). */
  name: string;
  url: string;
  /** The host is GitHub: github.com, or GitHub Enterprise by its name. Only then are its other pages' addresses known. */
  github: boolean;
}

/** Hosts whose pages are at another address than their remotes, which Seshboard doesn't know. */
const OTHER_PAGES = /(^|\.)(dev\.azure\.com|visualstudio\.com|amazonaws\.com|googlesource\.com|source\.developers\.google\.com)$/;
const LOOPBACK = /^(localhost|.*\.localhost|127(\.\d+){3}|0\.0\.0\.0)$/;
const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
const PART = /^[A-Za-z0-9._~+-]+$/;

/** github.com, GitHub Enterprise Cloud (`acme.ghe.com`), or a server named after it (`github.acme.com`). */
const isGithubHost = (host: string) => host === 'github.com' || host.endsWith('.ghe.com') || (host.startsWith('github.') && !host.startsWith('github.com.'));

/**
 * The page of the repository a remote points at, or null when its address doesn't say: a folder, an SSH alias
 * (`git@work:o/r`), a host whose pages are elsewhere (Azure DevOps), or a path that is no `owner/repo`.
 */
export function repoWebPage(remote: string): RepoWebPage | null {
  const text = remote.trim();
  // The user part is matched so that it can be left out; anything odd in it makes the address no match at all.
  const url = /^(https?|ssh|git):\/\/(?:[^/\s]*@)?([^/:@\s]+)(?::(\d+))?\/+(\S+)$/i.exec(text);
  const scp = url ? null : /^(?:[^/:\s]*@)?([^/:@\s]+):(?!\/\/)\/?(\S+)$/.exec(text);
  if (!url && !scp) return null;
  const scheme = url?.[1]!.toLowerCase() ?? 'ssh';
  const web = scheme === 'http' || scheme === 'https';
  let host = (url?.[2] ?? scp![1]!).toLowerCase();
  // GitHub's SSH over port 443, and the usual SSH alias for a second account (`github.com-work`).
  if (host === 'www.github.com' || (!web && (host === 'ssh.github.com' || /^github\.com-[\w-]+$/.test(host)))) host = 'github.com';
  // Without a dot an SSH host is an alias of this computer's SSH config, which no browser knows.
  if (!HOST.test(host) || LOOPBACK.test(host) || OTHER_PAGES.test(host) || (!web && !host.includes('.'))) return null;

  const parts = (url?.[4] ?? scp![2]!).replace(/\/+$/, '').replace(/\.git$/i, '').split('/');
  // Only GitLab has groups in groups; elsewhere a longer path (`/scm/project/repo`) isn't the page's.
  const groups = host.split('.').includes('gitlab');
  if (parts.length < 2 || (parts.length > 2 && !groups) || parts.some((p) => !PART.test(p) || p === '.' || p === '..')) return null;
  const name = parts.join('/');
  const github = isGithubHost(host);
  // Only a web remote's port is the website's; an SSH one's is the SSH server's.
  const origin = host === 'github.com' ? 'https://github.com' : web ? `${scheme}://${host}${url![3] ? `:${url![3]}` : ''}` : `https://${host}`;
  return { name, url: `${origin}/${name}`, github };
}

/** A branch's page, on a GitHub repository. */
export const branchWebUrl = (repo: Pick<RepoWebPage, 'url'>, branch: string): string => `${repo.url}/tree/${branch.split('/').map(encodeURIComponent).join('/')}`;
