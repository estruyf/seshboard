/**
 * Posts the drafts of the upstream watch (`.upstream-watch/drafts/*.md`) as issues and comments, and ends the run:
 *
 *   node scripts/upstream-watch/post.ts [--dry-run]
 *
 * The agent that wrote them read text from outside, so this is the only way it posts, and the limits are here and not
 * in its prompt: new issues with the watch's labels, comments on the watch's own issues, so many a night. One wrong
 * draft posts none. Without drafts it only ends the run.
 */
import { existsSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { draftsDir, github, pendingFile, repository, stateFile, work } from './github.ts';
import { draftProblems, issueDigest, LABEL, parseDraft, safeText, type Draft } from './lib.ts';

const dryRun = process.argv.includes('--dry-run');
if (!existsSync(pendingFile)) throw new Error('No run to end: run collect.ts first');

const known = JSON.parse(readFileSync(join(work, 'issues.json'), 'utf8')) as ReturnType<typeof issueDigest>;
const numbers = new Set(known.map((i) => i.number));
const problems: string[] = [];
const drafts: Draft[] = [];
for (const file of readdirSync(draftsDir).filter((f) => f.endsWith('.md')).sort()) {
  try {
    drafts.push(parseDraft(file, readFileSync(join(draftsDir, file), 'utf8')));
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }
}
problems.push(...draftProblems(drafts, known));
if (problems.length) {
  console.error(`Nothing was posted. Correct these drafts and run this again:\n${problems.map((p) => `- ${p}`).join('\n')}`);
  process.exit(1);
}

for (const draft of drafts) {
  const body = `${safeText(draft.body, repository, numbers)}\n\n<sub>Written by the upstream watch, an AI agent that reads the release notes every night.</sub>`;
  if (dryRun) {
    console.log(`--- ${draft.title ? `${LABEL}, ${draft.kind}: ${safeText(draft.title, repository, numbers)}` : `on #${draft.commentOn}`}\n${body}\n`);
    continue;
  }
  const { html_url: url } = draft.title
    ? await github<{ html_url: string }>(`repos/${repository}/issues`, { title: safeText(draft.title, repository, numbers), body, labels: [LABEL, draft.kind] })
    : await github<{ html_url: string }>(`repos/${repository}/issues/${draft.commentOn}/comments`, { body });
  // Gone once posted, so a run that stops here doesn't post it again.
  rmSync(join(draftsDir, draft.file));
  console.log(`${draft.title ?? `Comment on #${draft.commentOn}`}: ${url}`);
}

if (!dryRun) renameSync(pendingFile, stateFile);
console.log(dryRun ? 'Dry run: nothing was posted.' : `Done: ${drafts.length} posted.`);
