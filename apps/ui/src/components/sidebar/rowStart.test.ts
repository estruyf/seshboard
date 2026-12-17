import { describe, expect, it } from 'vitest';
import type { SessionRowData } from '../../state/sessionsStore.ts';
import { rowStartOf, worktreeFolderOf, type RowPlaces } from './rowStart.ts';

const QUESTIONS = '/home/.seshboard/questions';
const LEGACY = '/home/app/questions';
const places: RowPlaces = { projects: new Map([['/work/shop', { name: 'Shop' }]]), questionsDir: QUESTIONS, questionsDirs: [QUESTIONS, LEGACY] };
const session = (projectRoot: string, cwd: string | null = projectRoot, over: Partial<SessionRowData> = {}) => ({ id: 's1', projectRoot, summary: { cwd, projectRoot, worktree: null }, remote: null, ...over }) as unknown as SessionRowData;

describe('rowStartOf', () => {
  const shop = { folder: '/work/shop', label: 'New session in Shop' };

  it('a session in the project’s folder starts in the project', () => {
    expect(rowStartOf(session('/work/shop'), places)).toEqual(shop);
  });

  it('a session in a worktree starts in the project, not the worktree', () => {
    expect(rowStartOf(session('/work/shop', '/work/shop/.claude/worktrees/vivid-river'), places)).toEqual(shop);
    expect(rowStartOf(session('/work/shop', '/work/shop-hotfix'), places)).toEqual(shop);
  });

  it('a session in a folder inside the repository, or one that moved, starts where the sidebar lists it', () => {
    expect(rowStartOf(session('/work/shop', '/work/shop/apps/web'), places)).toEqual(shop);
    expect(rowStartOf(session('/work/other', '/work/other'), places)).toEqual({ folder: '/work/other', label: 'New session in other' });
  });

  it('a folder that isn’t a project starts there, named after the folder', () => {
    expect(rowStartOf(session('/tmp/notes'), places)).toEqual({ folder: '/tmp/notes', label: 'New session in notes' });
  });

  it('a question starts a new question, never a second session in its folder', () => {
    const fresh = { folder: QUESTIONS, label: 'New quick question' };
    expect(rowStartOf(session(QUESTIONS, `${QUESTIONS}/2026-12-16-why`), places)).toEqual(fresh);
    expect(rowStartOf(session(`${QUESTIONS}/2026-12-16-why`), places)).toEqual(fresh);
    expect(rowStartOf(session(LEGACY), places)).toEqual(fresh);
    expect(rowStartOf(session(LEGACY), { ...places, questionsDir: null })).toBeNull();
  });

  it('no + without a folder here: another computer, a session still starting, an unknown folder', () => {
    expect(rowStartOf(session('/work/shop', '/work/shop', { remote: { offline: false } as SessionRowData['remote'] }), places)).toBeNull();
    expect(rowStartOf(session('/work/shop', null, { summary: null }), places)).toBeNull();
    expect(rowStartOf(session('Unknown folder', null), places)).toBeNull();
  });
});

describe('worktreeFolderOf', () => {
  const summary = (worktree: { name: string; branch: string | null } | null) => ({ cwd: '/work/shop-hotfix', worktree }) as SessionRowData['summary'];

  it('the folder of a session in a worktree, for New session in this worktree', () => {
    expect(worktreeFolderOf(summary({ name: 'shop-hotfix', branch: 'hotfix' }))).toBe('/work/shop-hotfix');
  });

  it('nothing in the project’s own folder, in a worktree git no longer lists, or without a summary', () => {
    expect(worktreeFolderOf(summary(null))).toBeNull();
    expect(worktreeFolderOf(summary({ name: 'shop-hotfix', branch: null }))).toBeNull();
    expect(worktreeFolderOf(null)).toBeNull();
  });
});
