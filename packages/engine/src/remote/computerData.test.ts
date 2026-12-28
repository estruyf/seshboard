import { describe, expect, it } from 'vitest';
import { checkEvent, checkResult, checkSessions } from './computerData.ts';

const session = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: id,
  projectId: 'aaaaaaaaaaaaaaaa',
  projectName: 'Web',
  branch: null,
  status: 'idle',
  updatedAt: 1,
  unread: false,
  pinned: false,
  model: null,
  permissionMode: null,
  profile: null,
  ...over,
});

describe('What another computer sends', () => {
  it('keeps the sessions this version can read, and counts the rest', () => {
    const checked = checkSessions({ sessions: [session('s1'), null, session('s2', { status: 'thinking' }), session('s3', { title: 7 })], prompts: [{ requestId: 'r1' }], runs: [{}] });
    expect(checked).toEqual({ ok: true, value: { sessions: [session('s1')], prompts: [], runs: [] }, dropped: 5 });
  });

  it('refuses a file list or a search no computer sends: a window would hang or blank on it', () => {
    const deep = 'a/'.repeat(10_000);
    expect(checkResult('files.list', { files: ['src/a.ts'], truncated: false }).ok).toBe(true);
    expect(checkResult('files.list', { files: [deep], truncated: false }).ok).toBe(false);
    expect(checkResult('files.search', { files: [deep] }).ok).toBe(false);
    const found = (count: number, path = 'a.ts') => ({ matches: Array.from({ length: count }, () => ({ path, line: 1, column: 1, length: 1, text: 'a', textStart: 0 })), files: 1, truncated: false });
    expect(checkResult('files.grep', found(2_000)).ok).toBe(true);
    expect(checkResult('files.grep', found(2_001)).ok).toBe(false);
    expect(checkResult('files.grep', found(1, deep)).ok).toBe(false);
  });

  it('keeps the orchestrators this version can read', () => {
    const orchestrator = { sessionId: 's1', createdAt: 1, workers: [{ sessionId: null, itemId: 'q1', title: 'Then this', startedAt: 2 }] };
    const checked = checkSessions({ sessions: [session('s1')], prompts: [], orchestrators: [orchestrator, { sessionId: 's2' }] });
    expect(checked).toMatchObject({ ok: true, value: { orchestrators: [{ sessionId: 's1', workers: [{ itemId: 'q1', title: 'Then this' }] }] }, dropped: 1 });
  });

  describe('companions (#424)', () => {
    // As 1.6.0-beta.16 and .17 send one: no panel (`startedSessions`) yet.
    const older = { id: 'c1', name: 'Innie', sessionId: 'chat', projects: 'All projects', paused: false, state: 'idle', working: 0, needsYou: 0, started: [], suggestions: [], appearance: 'face', body: 'cup', color: 'teal' };
    // As a current computer sends one: with its panel.
    const current = { ...older, startedSessions: [{ id: 'work', title: 'Fix it', startedAt: 1 }] };

    it.each([
      ['an older computer', older],
      ['a current one', current],
    ])('passes on the companions of %s, so the window can tell its chat from the sessions', (_, companion) => {
      const checked = checkSessions({ sessions: [session('chat'), session('work')], prompts: [], companions: [companion] });
      expect(checked).toMatchObject({ ok: true, dropped: 0, value: { companions: [{ id: 'c1', name: 'Innie', sessionId: 'chat' }] } });
    });

    it('keeps a companion whose look it can’t read, without the look, and drops one it can’t read at all', () => {
      const checked = checkSessions({ sessions: [], prompts: [], companions: [{ ...current, body: 'a-body-from-later' }, { id: 'c2' }] });
      expect(checked).toMatchObject({ ok: true, dropped: 1 });
      const [kept] = (checked as { value: { companions: Array<Record<string, unknown>> } }).value.companions;
      expect(kept).toMatchObject({ id: 'c1', sessionId: 'chat' });
      expect(kept!.body).toBeUndefined();
    });

    it('sends none for a computer from before companions', () => {
      expect((checkSessions({ sessions: [], prompts: [] }) as { value: object }).value).not.toHaveProperty('companions');
    });
  });

  it('refuses a list that isn’t one, and says where, without the data', () => {
    const checked = checkResult('sessions.list', { sessions: 'secret', prompts: [] });
    expect(checked).toEqual({ ok: false, issue: expect.stringMatching(/^sessions: /) });
    expect(JSON.stringify(checked)).not.toContain('secret');
  });

  it('checks other answers and events whole', () => {
    expect(checkResult('projects.list', { projects: [{ id: 'aaaaaaaaaaaaaaaa', name: 'Web' }] })).toMatchObject({ ok: true, dropped: 0 });
    expect(checkResult('projects.list', { projects: [{ id: 'aaaaaaaaaaaaaaaa', name: null }] })).toMatchObject({ ok: false });
    expect(checkEvent('sessions.changed', { sessions: [null], prompts: [] })).toMatchObject({ ok: true, dropped: 1 });
    expect(checkEvent('upNext.changed', { sessionId: 's1', queue: 'x' })).toMatchObject({ ok: false });
    expect(checkEvent('nothing.like.this', {})).toBeNull();
  });
});
