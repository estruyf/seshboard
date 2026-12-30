import { describe, expect, it } from 'vitest';
import type { SessionHostInfo } from '@seshboard/protocol/client';
import { startedWith, startNewSession, type NewSessionStart, type StartDeps } from '../newSession/startSession.ts';
import { notRunningText, restartAsNew } from './restartAsNew.ts';

const host = (over: Partial<SessionHostInfo> = {}): SessionHostInfo => ({
  sessionId: 's1',
  cwd: '/work/acme-store',
  state: 'error',
  model: 'claude-opus-4-1',
  permissionMode: 'acceptEdits',
  effort: 'high',
  costUsd: 0,
  contextPercent: null,
  contextTokens: null,
  contextMax: null,
  error: 'Not logged in · Please run /login',
  startedAt: 1,
  promptedAt: 1,
  queue: [],
  queueHold: null,
  profileId: 'work',
  backgroundTasks: [],
  ...over,
});

const fresh = { hasTranscript: false, openElsewhere: false };

describe('restartAsNew', () => {
  it('starts a session that failed before writing a transcript again, as it was', () => {
    expect(restartAsNew(host(), fresh)).toEqual({
      cwd: '/work/acme-store',
      choices: { model: 'claude-opus-4-1', permissionMode: 'acceptEdits', effort: 'high', workspace: 'current', baseRef: 'fresh', branch: '' },
      worktree: false,
      currentBranch: null,
      profileId: 'work',
    });
  });

  it('keeps the defaults when the session had no model or effort of its own', () => {
    expect(restartAsNew(host({ model: null, effort: null, state: 'closed' }), fresh)?.choices).toMatchObject({ model: '', effort: '' });
  });

  it('starts another provider’s session with the model, effort and mode it has now, not the ones it started with', async () => {
    const sent: unknown[] = [];
    const deps: StartDeps = { createSession: async (params) => (sent.push(params), { sessionId: 's1' }), gate: async () => 'start', addProject: async () => {}, keep: () => {}, open: () => {} };
    const choices = { model: '', permissionMode: 'default' as const, effort: '' as const, workspace: 'current' as const, baseRef: 'fresh' as const, branch: '' };
    const asked: NewSessionStart = { cwd: '/work/acme-store', prompt: 'Go', choices, worktree: false, currentBranch: null, profileId: 'vibe', provider: { model: 'large', effort: 'high', permissionMode: 'bypassPermissions' } };
    const again = async (over: Partial<SessionHostInfo>) => {
      await startNewSession({ ...restartAsNew(host({ profileId: 'vibe', provider: 'vibe', ...over }), fresh)!, prompt: 'Again' }, deps);
      return sent.at(-1);
    };
    await startNewSession(asked, deps);
    expect(await again({ model: 'small', effort: 'low', permissionMode: 'default' })).toMatchObject({ profileId: 'vibe', model: 'small', effort: 'low', permissionMode: 'default' });
    // Back on the provider's own model, which takes no effort.
    const bare = await again({ model: null, effort: null, permissionMode: 'plan' });
    expect(bare).toMatchObject({ model: null, permissionMode: 'plan' });
    expect(bare).not.toHaveProperty('effort');
    // After a reload of the window, only the session itself says how it runs.
    startedWith.delete('s1');
    expect(await again({ model: 'small', effort: 'low', permissionMode: 'default' })).toMatchObject({ profileId: 'vibe', model: 'small', effort: 'low', permissionMode: 'default' });
  });

  it('leaves sessions that can be resumed alone', () => {
    expect(restartAsNew(undefined, fresh)).toBeNull();
    expect(restartAsNew(host({ state: 'idle' }), fresh)).toBeNull();
    expect(restartAsNew(host({ state: 'running' }), fresh)).toBeNull();
    expect(restartAsNew(host(), { hasTranscript: true, openElsewhere: false })).toBeNull();
    expect(restartAsNew(host(), { hasTranscript: false, openElsewhere: true })).toBeNull();
  });
});

describe('a start in a new worktree that failed', () => {
  const asked: NewSessionStart = {
    cwd: '/work/acme-store',
    prompt: 'Fix the totals',
    choices: { model: '', permissionMode: 'default', effort: '', workspace: 'worktree', baseRef: 'refs/heads/dev', branch: '' },
    worktree: true,
    currentBranch: 'main',
    profileId: 'work',
  };
  const deps: StartDeps = { createSession: async () => ({ sessionId: 's1' }), gate: async () => 'start', addProject: async () => {}, keep: () => {}, open: () => {} };

  it('asks for the same worktree again while there is none', async () => {
    await startNewSession(asked, deps);
    const name = startedWith.get('s1')!.worktreeName!;
    expect(name).toBeTruthy();
    expect(restartAsNew(host(), fresh)).toMatchObject({ cwd: '/work/acme-store', worktree: true, worktreeName: name, choices: { workspace: 'worktree', baseRef: 'refs/heads/dev' } });
  });

  it('says which session it replaces, so the engine gives it the worktree that one left', async () => {
    const sent: unknown[] = [];
    const keep: StartDeps = { ...deps, createSession: async (params) => (sent.push(params), { sessionId: 's1' }) };
    await startNewSession(asked, keep);
    await startNewSession({ ...restartAsNew(host(), fresh)!, prompt: 'Again' }, keep);
    expect(sent[0]).not.toHaveProperty('restartOf');
    expect(sent[1]).toMatchObject({ restartOf: 's1' });
    // It belongs to that one start.
    expect(startedWith.get('s1')).not.toHaveProperty('restartOf');
  });

  it('uses the worktree that was made before it failed', async () => {
    await startNewSession({ ...asked, worktreeName: 'calm-blue-fox' }, deps);
    // The last one is where a WorktreeCreate hook may put it.
    for (const cwd of ['/work/acme-store/.claude/worktrees/calm-blue-fox', 'C:\\acme\\.claude\\worktrees\\calm-blue-fox\\apps', '/trees/calm-blue-fox']) {
      expect(restartAsNew(host({ cwd }), fresh)).toMatchObject({ cwd, worktree: false, choices: { workspace: 'current', branch: '' } });
    }
  });

  it('asks for a new one from the subfolder it started in', async () => {
    await startNewSession({ ...asked, cwd: '/work/acme-store/apps/web' }, deps);
    expect(restartAsNew(host({ cwd: '/work/acme-store/apps/web' }), fresh)).toMatchObject({ cwd: '/work/acme-store/apps/web', worktree: true });
  });

  it('keeps the pull request it is for, whose branch the worktree has once it is made', async () => {
    const github = { origin: { type: 'pr' as const, repo: 'o/r', number: 151, readOnly: false }, worktreeFrom: { branch: 'feat/issue-start', pullRequest: 151 } };
    await startNewSession({ ...asked, github }, deps);
    expect(restartAsNew(host(), fresh)!.github).toEqual(github);
    expect(restartAsNew(host({ cwd: '/work/acme-store/.claude/worktrees/x' }), fresh)!.github).toEqual({ origin: github.origin });
  });

  it('says that no worktree is made when it isn’t known whether one was asked for', async () => {
    await startNewSession(asked, deps);
    expect(notRunningText('s1', true, null)).toBe('Last run failed. Send a message to start it again.');
    expect(notRunningText('from-before-a-reload', true, null)).toBe('Sending starts it again in this folder, without a new worktree.');
    expect(notRunningText(null, false, 'Terminal')).toBe('Open in Terminal, not in Seshboard.');
    expect(notRunningText(null, false, null)).toBe('Not running in Seshboard. Send a message to pick it up here.');
  });
});
