import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

export const repository = 'estruyf/seshboard';

/**
 * Where a run keeps what it collected, the drafts and how far it got: in the folder it runs in, so a session there may
 * read it. The folder ignores itself in git (`collect.ts`).
 */
export const work = join(process.cwd(), '.upstream-watch');
export const draftsDir = join(work, 'drafts');
/** The newest `dev` from GitHub, to compare with. */
export const snapshotDir = join(work, 'repo');
/** The copy of these scripts a schedule runs: no branch switch or removed worktree takes it away. */
export const binDir = join(work, 'bin');
export const stateFile = join(work, 'state.json');
/** When the run that is going on started; `post.ts` makes it the state once everything is posted. */
export const pendingFile = join(work, 'pending.json');

/**
 * A request, a GET tried three times: one hiccup shouldn't cost a day. A POST is never repeated, it could post twice.
 * `read` takes the body within the same try, since a connection can also drop halfway through a large reply.
 */
export async function request<T>(url: string, read: (response: Response) => Promise<T>, init: RequestInit = {}): Promise<T> {
  const tries = init.method === 'POST' ? 1 : 3;
  let problem = '';
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt) await new Promise((done) => setTimeout(done, attempt * 2_000));
    try {
      const response = await fetch(url, { ...init, headers: { 'user-agent': 'upstream-watch', ...init.headers }, signal: AbortSignal.timeout(30_000) });
      if (response.ok) return await read(response);
      problem = `HTTP ${response.status}`;
      if (response.status === 404) break;
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(`${url}: ${problem}`);
}

let token: string | null = null;

/** GitHub's API with the login of the `gh` CLI. */
export async function github<T>(path: string, post?: object): Promise<T> {
  token ??= process.env.GITHUB_TOKEN || execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
  return request(`https://api.github.com/${path}`, (response) => response.json() as Promise<T>, {
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}` },
    ...(post ? { method: 'POST', body: JSON.stringify(post) } : {}),
  });
}
