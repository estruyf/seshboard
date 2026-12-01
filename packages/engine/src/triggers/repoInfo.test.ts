import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runGh } from '../git/pullRequest.ts';
import { removeDir } from '../util/removeDir.ts';
import type { GhRun } from './sources/gh.ts';
import { branchExists, FIT_LIST_MAX, readFitRepo, readLabelList, readRepoInfo, REPO_LABELS_MAX } from './repoInfo.ts';

const FAKE_GH = resolve(import.meta.dirname, '../../../../tests/fixtures/fake-gh-triggers.cjs');

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => removeDir(d)));
});

/** A project folder with the fake gh's repository in it, as `state` says. */
function repo(state: Record<string, unknown>): { root: string; gh: GhRun } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-repo-info-')));
  dirs.push(root);
  const file = join(root, 'gh.json');
  writeFileSync(file, JSON.stringify(state));
  writeFileSync(`${file}.calls`, '');
  return { root, gh: (args, cwd, timeout) => runGh({ file: process.execPath, args: [FAKE_GH] }, args, { cwd, env: { FAKE_GH_TRIGGERS: file }, timeout }) };
}

describe('triggers.repoInfo', () => {
  it('reads the repository, its workflows and its labels', async () => {
    const { root, gh } = repo({ repo: 'o/web', login: 'estruyf', defaultBranch: 'dev', workflows: ['CI', 'Release'], labels: ['bug', 'seshboard', 'bug'], collaborators: 3 });
    expect(await readRepoInfo(gh, root)).toEqual({
      repo: 'o/web',
      login: 'estruyf',
      defaultBranch: 'dev',
      workflows: ['CI', 'Release'],
      labels: ['bug', 'seshboard'],
      collaborators: 3,
      problem: null,
      workflowsRead: true,
      workflowsComplete: true,
      labelsRead: true,
      labelsComplete: true,
    });
  });

  it('caps the labels, and says the list is cut off', async () => {
    const { root, gh } = repo({ repo: 'o/web', labels: Array.from({ length: REPO_LABELS_MAX + 20 }, (_, i) => `label-${i}`) });
    const info = await readRepoInfo(gh, root);
    expect(info.labels).toHaveLength(REPO_LABELS_MAX);
    expect(info).toMatchObject({ labelsRead: true, labelsComplete: false });
  });

  it('reads every workflow, also disabled ones, as Fit with AI does', async () => {
    const { root, gh } = repo({ repo: 'o/web', workflows: ['CI'] });
    await readRepoInfo(gh, root);
    const calls = readFileSync(join(root, 'gh.json.calls'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as string[]);
    const list = calls.find((c) => c[0] === 'workflow' && c[1] === 'list')!;
    expect(list).toContain('--all');
    expect(Number(list[list.indexOf('--limit') + 1])).toBe(FIT_LIST_MAX);
  });

  it('says a list gh couldn’t read wasn’t read, apart from an empty one', async () => {
    const { root, gh } = repo({ repo: 'o/web', workflows: [], labels: [] });
    // gh answers the repository, but not the labels.
    const failing: GhRun = (args, cwd, timeout) => (args[0] === 'label' ? Promise.resolve({ code: 1, stdout: '', stderr: 'HTTP 502', missing: false }) : gh(args, cwd, timeout));
    expect(await readRepoInfo(failing, root)).toMatchObject({ labels: [], labelsRead: false, labelsComplete: false, workflows: [], workflowsRead: true, workflowsComplete: true });
  });

  it('reads lists for Fit with AI: none when gh can’t tell, cut off when they reach the limit, and branches', async () => {
    const { root, gh } = repo({ repo: 'o/web', defaultBranch: 'dev', workflows: [], labels: ['a', 'b', 'c'], branches: ['dev', 'feature/x'] });
    expect(await readFitRepo(gh, root)).toEqual({ repo: 'o/web', defaultBranch: 'dev', problem: null, labels: { names: ['a', 'b', 'c'], complete: true }, workflows: { names: [], complete: true } });
    expect(await readLabelList(gh, root, 3)).toEqual({ names: ['a', 'b', 'c'], complete: false });
    expect(await branchExists(gh, root, 'feature/x')).toBe(true);
    expect(await branchExists(gh, root, 'main')).toBe(false);
    const signedOut = repo({ fail: 'signed-out' });
    expect(await readFitRepo(signedOut.gh, signedOut.root)).toEqual({ repo: null, defaultBranch: null, problem: 'gh is signed out', labels: null, workflows: null });
    expect(await branchExists(signedOut.gh, signedOut.root, 'dev')).toBeNull();
  });

  it('takes a name that can’t be a branch as not there, without asking gh', async () => {
    const { root, gh } = repo({ repo: 'o/web', branches: ['dev', 'feature/x'] });
    let asked = 0;
    const counting: GhRun = (args, cwd, timeout) => {
      asked++;
      return gh(args, cwd, timeout);
    };
    for (const name of ['../dev', 'dev/../x', '/dev', 'dev/', 'a//b', 'dev.', '.hidden', 'x/.y', 'dev.lock', 'a b', 'a~1', 'a^', 'a:b', 'a?', 'a*', 'a[b', 'a\\b', 'a@{1}', '@', '']) {
      expect([name, await branchExists(counting, root, name)]).toEqual([name, false]);
    }
    expect(asked).toBe(0);
    expect(await branchExists(counting, root, 'feature/x')).toBe(true);
    expect(asked).toBe(1);
  });

  it('has no labels when gh can’t tell', async () => {
    const { root, gh } = repo({ fail: 'signed-out' });
    expect(await readRepoInfo(gh, root)).toMatchObject({ repo: null, labels: [], workflows: [], problem: 'gh is signed out', labelsRead: false, workflowsRead: false });
  });
});
