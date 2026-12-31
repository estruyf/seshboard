import type { RepoPages, WorktreePullRequest } from '@seshboard/protocol/client';
import { describe, expect, it } from 'vitest';
import { projectTiles, sessionTiles } from './repoTiles.ts';

const pages = (name: string, branch: string | null = null): RepoPages => ({ repo: { name, url: `https://github.com/${name}`, github: true }, branch: branch ? { name: branch, url: `https://github.com/${name}/tree/${branch}` } : null });
const pr = (state: WorktreePullRequest['state']): WorktreePullRequest => ({ number: 7, state, url: 'https://github.com/a/b/pull/7' });
const kinds = (...args: Parameters<typeof sessionTiles>) => sessionTiles(...args).map((t) => t.kind);

describe('sessionTiles', () => {
  it('has none without a repository', () => {
    expect(sessionTiles(null, pr('open'))).toEqual([]);
  });

  it('shows the repository first, and the rest once gh answered', () => {
    expect(kinds(pages('a/b', 'feat/x'), undefined)).toEqual(['github']);
    expect(kinds(pages('a/b', 'feat/x'), null)).toEqual(['github', 'branch']);
    expect(sessionTiles(pages('a/b', 'feat/x'), pr('open')).map((t) => t.name)).toEqual(['a/b', '#7', 'feat/x']);
  });

  it('leaves an old pull request out on the default branch', () => {
    expect(kinds(pages('a/b'), pr('merged'))).toEqual(['github']);
    expect(kinds(pages('a/b'), pr('open'))).toEqual(['github', 'pr']);
    expect(sessionTiles(pages('a/b', 'feat/x'), pr('merged'))[1]!.label).toBe('Open pull request #7 (merged)');
  });

  it('takes no address the browser would not load', () => {
    expect(sessionTiles({ repo: { name: 'a/b', url: 'javascript:alert(1)', github: true }, branch: null }, null)).toEqual([]);
    expect(sessionTiles({ repo: { name: 'a/b', url: 'https://me:secret@github.com/a/b', github: true }, branch: null }, null)).toEqual([]);
  });
});

describe('projectTiles', () => {
  it('lists each repository once, three at most', () => {
    expect(projectTiles([pages('a/a'), null, pages('a/a'), pages('a/b'), pages('a/c'), pages('a/d')]).map((t) => t.name)).toEqual(['a/a', 'a/b', 'a/c']);
  });
});
