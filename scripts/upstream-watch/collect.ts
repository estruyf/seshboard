/**
 * Collects what the agents Seshboard drives published since the last run, for the upstream watch (see `PROMPT.md`,
 * which a schedule on the maintainer's computer runs every night):
 *
 *   node scripts/upstream-watch/collect.ts [--days 3]
 *
 * Writes, in `.upstream-watch/` in the current folder: `<agent>.md` for each agent with something new, `issues.json`
 * (what to compare with), `summary.json`, and the newest `dev` in `repo/`. With nothing new it says so and the run is
 * done; otherwise `post.ts` ends it.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { binDir, draftsDir, github, pendingFile, repository, request, snapshotDir, stateFile, work } from './github.ts';
import { issueDigest, LABEL, newNews, newReleases, newsText, parseFeed, readSince, releaseText, type Issue, type Release } from './lib.ts';
import { WATCHED } from './sources.ts';

const { values } = parseArgs({ options: { days: { type: 'string' } } });
const days = values.days ? Number(values.days) : null;
if (days !== null && !(days > 0)) throw new Error(`--days takes a number of days, not "${values.days}"`);

/** Page by page until one is older than `since`: Codex's alphas fill a page in days. */
async function releasesOf(repo: string, since: Date): Promise<Release[]> {
  const all: Release[] = [];
  for (let page = 1; page <= 5; page++) {
    const releases = await github<Release[]>(`repos/${repo}/releases?per_page=100&page=${page}`);
    all.push(...releases);
    const oldest = releases.at(-1)?.published_at;
    if (releases.length < 100 || (oldest && new Date(oldest) < since)) break;
  }
  return newReleases(all, since);
}

const git = (...args: string[]) => execFileSync('git', args, { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, maxBuffer: 512 * 1024 * 1024 });

/**
 * Puts the newest `dev` from GitHub in `repo/`, and these scripts as they are there in `bin/`, for the next run. The
 * checkout it runs in is left alone: someone may have another branch or unfinished work there. It fetches over https,
 * since an SSH key may need its owner, who is asleep.
 */
function takeSnapshot(): string {
  const ref = 'refs/upstream-watch/dev';
  git('fetch', '--quiet', '--no-tags', '--no-write-fetch-head', `https://github.com/${repository}.git`, `+refs/heads/dev:${ref}`);
  rmSync(snapshotDir, { recursive: true, force: true });
  mkdirSync(snapshotDir, { recursive: true });
  const archive = git('archive', ref, 'AGENTS.md', 'packages', 'apps', 'docs/*.md', 'scripts');
  execFileSync('tar', ['-x', '-C', snapshotDir], { input: archive });
  // The folder ignores itself in git, and a search skips what git ignores, unless told otherwise.
  writeFileSync(join(snapshotDir, '.ignore'), '!*\n');
  const scripts = join(snapshotDir, 'scripts/upstream-watch');
  if (existsSync(scripts)) cpSync(scripts, binDir, { recursive: true });
  return git('rev-parse', '--short', ref).toString().trim();
}

const started = new Date();
const lastRun = existsSync(stateFile) ? new Date((JSON.parse(readFileSync(stateFile, 'utf8')) as { lastRun: string }).lastRun) : null;
const since = readSince(started, lastRun, days);

// What a run that stopped halfway left is collected again: only `post.ts` moves the last run on.
for (const name of [...Object.keys(WATCHED).map((agent) => `${agent}.md`), 'issues.json', 'summary.json', 'pending.json', 'drafts']) rmSync(join(work, name), { recursive: true, force: true });
mkdirSync(draftsDir, { recursive: true });
writeFileSync(join(work, '.gitignore'), '*\n');

const dev = takeSnapshot();

const found: Record<string, { releases: string[]; news: number }> = {};
/** Feeds that didn't answer. Releases have no such way out: without them the run fails, and the next one reads them. */
const unread: string[] = [];
for (const [agent, { releases, feeds }] of Object.entries(WATCHED)) {
  const parts: string[] = [];
  const tags: string[] = [];
  let news = 0;
  for (const { repo, what } of releases) {
    const fresh = await releasesOf(repo, since);
    if (fresh.length) parts.push(`# ${repo}: ${what}\n`, ...fresh.map((r) => releaseText(repo, r)));
    tags.push(...fresh.map((r) => `${repo} ${r.tag_name}`));
  }
  for (const { url, ...filter } of feeds) {
    try {
      const items = newNews(parseFeed(await request(url, (response) => response.text())), since, filter);
      parts.push(...items.map(newsText));
      news += items.length;
    } catch (error) {
      unread.push(error instanceof Error ? error.message : url);
    }
  }
  if (!parts.length) continue;
  writeFileSync(join(work, `${agent}.md`), parts.join('\n'));
  found[agent] = { releases: tags, news };
}

const issues = [
  ...(await github<Issue[]>(`repos/${repository}/issues?state=all&labels=${LABEL}&sort=updated&per_page=100`)),
  ...(await github<Issue[]>(`repos/${repository}/issues?state=open&sort=updated&per_page=100`)),
];
writeFileSync(join(work, 'issues.json'), JSON.stringify(issueDigest(issues), null, 2));

const summary = JSON.stringify({ since: since.toISOString(), dev, found, unread }, null, 2);
writeFileSync(join(work, 'summary.json'), summary);
console.log(summary);

const run = JSON.stringify({ lastRun: started.toISOString() });
if (Object.keys(found).length) {
  writeFileSync(pendingFile, run);
  console.log(`\nCollected in ${work}`);
} else {
  writeFileSync(stateFile, run);
  console.log('\nNothing new. The run is done.');
}
