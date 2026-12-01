import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runGh } from '../git/pullRequest.ts';
import { removeDir } from '../util/removeDir.ts';
import type { GhRun } from './sources/gh.ts';
import { branchExists, readFitRepo, readLabelList, readRepoInfo, REPO_LABELS_MAX } from './repoInfo.ts';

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
    expect(await readRepoInfo(gh, root)).toEqual({ repo: 'o/web', login: 'estruyf', defaultBranch: 'dev', workflows: ['CI', 'Release'], labels: ['bug', 'seshboard'], collaborators: 3, problem: null });
  });

  it('caps the labels', async () => {
    const { root, gh } = repo({ repo: 'o/web', labels: Array.from({ length: REPO_LABELS_MAX + 20 }, (_, i) => `label-${i}`) });
    expect((await readRepoInfo(gh, root)).labels).toHaveLength(REPO_LABELS_MAX);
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

  it('has no labels when gh can’t tell', async () => {
    const { root, gh } = repo({ fail: 'signed-out' });
    expect(await readRepoInfo(gh, root)).toMatchObject({ repo: null, labels: [], workflows: [], problem: 'gh is signed out' });
  });
});
