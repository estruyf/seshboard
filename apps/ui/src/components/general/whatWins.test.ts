import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, type ModelOption } from '@seshboard/protocol/client';
import { setsItsOwn, whatWins, type WinsInput } from './whatWins.ts';

const models = [{ value: 'opus', displayName: 'Opus' }, { value: 'sonnet', displayName: 'Sonnet' }] as ModelOption[];
const rows = (over: Partial<WinsInput>) => Object.fromEntries(whatWins({ prefs: DEFAULT_PREFERENCES, project: null, profile: null, models, provider: null, ...over }).map((r) => [r.field, r]));

describe('whatWins', () => {
  it('starts on Claude Code’s default where nothing is set', () => {
    const { model, fallbackModel, permissionMode } = rows({});
    expect(model).toMatchObject({ seshboard: null, profile: null, project: null, result: "Claude Code's default", from: 'agent' });
    expect(fallbackModel).toMatchObject({ result: 'Off', from: 'agent' });
    // The global mode always has a value.
    expect(permissionMode).toMatchObject({ result: 'Ask before edits', from: 'seshboard' });
  });

  it('lets a project beat its profile, and a profile beat Seshboard', () => {
    const prefs = { ...DEFAULT_PREFERENCES, newSessionModel: 'sonnet', newSessionEffort: 'low' as const };
    const { model, effort, permissionMode } = rows({ prefs, profile: { model: 'opus', permissionMode: 'plan' }, project: { permissionMode: 'acceptEdits' } });
    expect(model).toMatchObject({ seshboard: 'Sonnet', profile: 'Opus', result: 'Opus', from: 'profile' });
    expect(effort).toMatchObject({ result: 'Low', from: 'seshboard' });
    expect(permissionMode).toMatchObject({ profile: 'Plan mode', result: 'Accept edits', from: 'project' });
  });

  it('follows a project that skips its profile', () => {
    const prefs = { ...DEFAULT_PREFERENCES, newSessionModel: 'sonnet' };
    expect(rows({ prefs, profile: { model: 'opus' }, project: { model: null, globalModel: true } }).model).toMatchObject({ project: 'Skips the profile', result: 'Sonnet', from: 'seshboard' });
  });

  it('starts on the default model where Auto is asked for but off', () => {
    const prefs = { ...DEFAULT_PREFERENCES, newSessionModel: 'auto', autoModel: { ...DEFAULT_PREFERENCES.autoModel, enabled: false } };
    expect(rows({ prefs }).model).toMatchObject({ seshboard: 'Auto (off)', result: "Claude Code's default", from: 'agent' });
    expect(rows({ prefs: { ...prefs, autoModel: DEFAULT_PREFERENCES.autoModel } }).model).toMatchObject({ result: 'Auto', from: 'seshboard' });
  });

  it('keeps Claude Code’s global model away from another provider', () => {
    const prefs = { ...DEFAULT_PREFERENCES, newSessionModel: 'opus', newSessionFallbackModel: 'sonnet' };
    const provider = { name: 'Copilot', models: [{ value: 'gpt-5', displayName: 'GPT-5' }] };
    const out = rows({ prefs, provider, project: { model: 'opus' } });
    // A Claude model saved before the profile changed is left out too.
    expect(out.model).toMatchObject({ seshboard: null, result: "Copilot's default", from: 'agent' });
    expect(out.fallbackModel).toBeUndefined();
    expect(rows({ prefs, provider, profile: { model: 'gpt-5' } }).model).toMatchObject({ result: 'GPT-5', from: 'profile' });
  });
});

describe('setsItsOwn', () => {
  it('counts only what the table shows', () => {
    expect(setsItsOwn({ model: null, workspace: 'worktree' })).toBe(false);
    expect(setsItsOwn({ effort: 'high' })).toBe(true);
    expect(setsItsOwn(null)).toBe(false);
  });
});
