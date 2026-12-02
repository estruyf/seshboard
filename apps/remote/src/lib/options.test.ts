import { describe, expect, it } from 'vitest';
import type { RemoteOptions } from '@seshboard/protocol/remote-client';
import { autoDescription, autoFace, autoOn, changedFrom, defaultChoice, modelLabel, profilesOf, projectProfile, sessionCan, takesEffort } from './options.ts';

const options: RemoteOptions = {
  models: [
    { value: 'opus', displayName: 'Opus', description: '', supportsEffort: true },
    { value: 'haiku', displayName: 'Haiku', description: '', supportsEffort: false },
  ],
  efforts: ['low', 'medium', 'high'],
  modes: ['default', 'acceptEdits', 'plan', 'auto'],
  profiles: [
    { id: 'default', name: 'Personal', color: 'yellow', defaults: { model: null, effort: null, permissionMode: null, worktree: null } },
    { id: 'work', name: 'Work', color: 'blue', defaults: { model: 'haiku', effort: 'low', permissionMode: 'acceptEdits', worktree: true } },
  ],
  defaultProfileId: 'default',
  projects: [
    { id: 'aaaaaaaaaaaaaaaa', profileId: null, defaults: { model: 'opus', effort: 'high', permissionMode: 'plan', worktree: true } },
    { id: 'bbbbbbbbbbbbbbbb', profileId: 'work', defaults: { model: null, effort: null, permissionMode: 'plan', worktree: null } },
  ],
};

describe('New session choices', () => {
  it('start from the project\'s defaults', () => {
    expect(defaultChoice(options, 'aaaaaaaaaaaaaaaa')).toEqual({ profileId: 'default', model: 'opus', effort: 'high', permissionMode: 'plan', worktree: true, baseRef: 'fresh' });
    expect(defaultChoice(options, 'other')).toEqual({ profileId: 'default', model: null, effort: null, permissionMode: 'default', worktree: false, baseRef: 'fresh' });
    expect(defaultChoice(null, null).permissionMode).toBe('default');
  });

  it('take the project\'s profile and its defaults under the project\'s own', () => {
    expect(projectProfile(options, 'bbbbbbbbbbbbbbbb')).toBe('work');
    expect(projectProfile(options, 'aaaaaaaaaaaaaaaa')).toBe('default');
    expect(defaultChoice(options, 'bbbbbbbbbbbbbbbb')).toEqual({ profileId: 'work', model: 'haiku', effort: 'low', permissionMode: 'plan', worktree: true, baseRef: 'fresh' });
    // Another profile for this session brings its defaults where the project sets none.
    expect(defaultChoice(options, 'bbbbbbbbbbbbbbbb', 'default')).toEqual({ profileId: 'default', model: null, effort: null, permissionMode: 'plan', worktree: false, baseRef: 'fresh' });
  });

  it('work with a computer that sends no profiles', () => {
    const older = { ...options, profiles: undefined, defaultProfileId: undefined, projects: [{ id: 'aaaaaaaaaaaaaaaa', defaults: options.projects[0]!.defaults }] } as unknown as RemoteOptions;
    expect(profilesOf(older)).toEqual([]);
    expect(defaultChoice(older, 'aaaaaaaaaaaaaaaa')).toEqual({ profileId: 'default', model: 'opus', effort: 'high', permissionMode: 'plan', worktree: true, baseRef: 'fresh' });
  });

  it('send only what was changed', () => {
    const defaults = defaultChoice(options, 'aaaaaaaaaaaaaaaa');
    expect(changedFrom(defaults, defaults)).toEqual({});
    expect(changedFrom({ ...defaults, effort: 'low', worktree: false }, defaults)).toEqual({ effort: 'low', worktree: false });
    // A mode a phone can't pick is never sent, even when it is the project's default.
    expect(changedFrom({ ...defaults, permissionMode: 'bypassPermissions' }, defaults)).toEqual({});
    // Where a new worktree starts goes only with a worktree, and only when it isn't the default.
    expect(changedFrom({ ...defaults, worktree: true, baseRef: 'refs/remotes/origin/dev' }, { ...defaults, worktree: true })).toEqual({ worktreeBase: 'refs/remotes/origin/dev' });
    expect(changedFrom({ ...defaults, worktree: false, baseRef: 'head' }, { ...defaults, worktree: false })).toEqual({});
    // The profile only when it isn't the project's; what matches the new profile's defaults isn't sent.
    const work = defaultChoice(options, 'aaaaaaaaaaaaaaaa', 'work');
    expect(changedFrom(work, work, 'default')).toEqual({ profileId: 'work' });
  });

  it('name models', () => {
    expect(modelLabel(options.models, 'opus')).toBe('Opus');
    expect(modelLabel(options.models, null)).toBe('Default model');
    expect(modelLabel(options.models, 'claude-sonnet-4-5-20250929')).toBe('Sonnet');
    expect(modelLabel(options.models, 'custom-model')).toBe('custom-model');
    expect(modelLabel([{ value: 'default', displayName: 'Default (recommended)', description: '', supportsEffort: true }], null)).toBe('Default (recommended)');
  });

  it('know which models take an effort', () => {
    expect(takesEffort(options.models, 'haiku')).toBe(false);
    expect(takesEffort(options.models, null)).toBe(true);
  });

  it('offer Auto only while it is on, and start a default of Auto on the default model while it is off', () => {
    const autoDefault = { ...options, projects: [{ id: 'cccccccccccccccc', profileId: null, defaults: { model: 'auto', effort: null, permissionMode: null, worktree: null } }] };
    expect(autoOn(options)).toBe(false);
    expect(defaultChoice(autoDefault, 'cccccccccccccccc').model).toBeNull();
    const on = { ...autoDefault, auto: { enabled: true, allowed: ['sonnet' as const, 'opus' as const] } };
    expect(autoOn(on)).toBe(true);
    expect(defaultChoice(on, 'cccccccccccccccc').model).toBe('auto');
    expect(modelLabel(on.models, 'auto')).toBe('Auto');
    expect(takesEffort(on.models, 'auto')).toBe(true);
    expect(autoDescription(['haiku', 'sonnet', 'opus'])).toBe('Haiku reads your prompt and picks Haiku, Sonnet or Opus. Picked once, when the session starts.');
    expect(autoDescription(['opus'])).toBe('Haiku reads your prompt and picks Opus. Picked once, when the session starts.');
  });

  it('show on a running session\'s chip what Auto picked', () => {
    expect(autoFace({ picked: 'sonnet', choosing: false })).toBe('Auto · Sonnet');
    expect(autoFace({ picked: null, choosing: true })).toBe('Auto');
    expect(autoFace({ picked: null, choosing: false })).toBe('Auto · Default model');
    expect(autoFace(null)).toBeNull();
    expect(autoFace(undefined)).toBeNull();
  });
});

describe("a Codex session's actions on the phone", () => {
  const codex = (supports: string[]): RemoteOptions => ({
    ...options,
    profiles: [...options.profiles!, { id: 'codex', name: 'Codex', color: 'green', defaults: { model: null, effort: null, permissionMode: null, worktree: null }, provider: { id: 'codex', name: 'OpenAI Codex', modes: [], supports } }],
  }) as RemoteOptions;

  it('offers Ask once the computer says Codex has it, with nothing of its own', () => {
    expect(sessionCan(codex(['delete', 'effort']), 'codex', 'ask')).toBe(false);
    expect(sessionCan(codex(['delete', 'effort', 'ask']), 'codex', 'ask')).toBe(true);
    expect(sessionCan(codex(['ask']), null, 'ask')).toBe(true);
  });
});

describe("a Vibe session's actions on the phone", () => {
  const vibe = (supports: string[]): RemoteOptions => ({
    ...options,
    profiles: [...options.profiles!, { id: 'vibe', name: 'Vibe', color: 'orange', defaults: { model: null, effort: null, permissionMode: null, worktree: null }, provider: { id: 'vibe', name: 'Mistral Vibe', modes: [], supports } }],
  }) as RemoteOptions;

  it('offers Ask and the actions the computer says Mistral Vibe has, and its own to none of them', () => {
    expect(sessionCan(vibe(['delete', 'effort', 'ask', 'worktree', 'branch']), 'vibe', 'ask')).toBe(true);
    expect(sessionCan(vibe(['delete', 'effort']), 'vibe', 'ask')).toBe(false);
    expect(sessionCan(vibe(['ask']), 'vibe', 'rewind')).toBe(false);
  });
});
