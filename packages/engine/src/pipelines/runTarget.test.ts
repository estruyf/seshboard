import { describe, expect, it } from 'vitest';
import { claudeProfileFor, limitProfileFor, pickedRunTool, planAsReadOnly, runTools, triggerRunTarget } from './runTarget.ts';

const profiles = {
  forProject: (root: string) => (root === '/copilot-project' ? 'work-copilot' : 'default'),
  providerOf: (id: string) => (id === 'work-copilot' ? ('copilot' as const) : 'claude' as const),
};

describe('triggerRunTarget', () => {
  it("takes the project's profile when the trigger has none, and moves the steps to its provider", () => {
    expect(triggerRunTarget(null, '/copilot-project', profiles)).toEqual({ profileId: 'work-copilot', provider: 'copilot' });
    expect(triggerRunTarget(null, '/other', profiles)).toEqual({ profileId: 'default', provider: null });
  });

  it("follows the trigger's own profile over the project's", () => {
    expect(triggerRunTarget('work-copilot', '/other', profiles)).toEqual({ profileId: 'work-copilot', provider: 'copilot' });
    expect(triggerRunTarget('default', '/copilot-project', profiles)).toEqual({ profileId: 'default', provider: null });
  });
});

describe('claudeProfileFor', () => {
  const isClaude = (id: string) => id === 'work' || id === 'default';

  it("is the run's Claude Code profile, else the project's when that is Claude Code's, else the built-in one, never a provider's", () => {
    expect(claudeProfileFor('work', 'default', isClaude, 'default')).toBe('work');
    // A Copilot parent's profile on an inferred run: the project's Claude profile, or the built-in one.
    expect(claudeProfileFor('work-copilot', 'work', isClaude, 'default')).toBe('work');
    expect(claudeProfileFor('work-copilot', 'work-copilot', isClaude, 'default')).toBe('default');
    expect(claudeProfileFor(null, 'work-copilot', isClaude, 'default')).toBe('default');
    // A run put on a provider under a Claude Code session: that session's login comes before the project's.
    expect(claudeProfileFor('work-copilot', 'default', isClaude, 'default', 'work')).toBe('work');
    expect(claudeProfileFor('work-copilot', 'work', isClaude, 'default', 'work-copilot')).toBe('work');
    expect(claudeProfileFor('default', 'work', isClaude, 'default', 'work')).toBe('default');
  });
});

describe('limitProfileFor', () => {
  it("holds a Claude Code step on its Claude Code profile's limit, and a provider's step on the profile it runs on", () => {
    const providerProfile = (provider: string) => (provider === 'copilot' ? 'work-copilot' : null);
    expect(limitProfileFor({}, 'work', providerProfile)).toBe('work');
    expect(limitProfileFor(undefined, 'work', providerProfile)).toBe('work');
    expect(limitProfileFor({ provider: 'copilot' }, 'work', providerProfile)).toBe('work-copilot');
    // A fork goes on in the forked session's profile, not the run's pick for that provider.
    expect(limitProfileFor({ provider: 'copilot' }, 'work', providerProfile, 'other-copilot')).toBe('other-copilot');
    // A provider with no profile has no limit to wait on: the step fails to start by itself.
    expect(limitProfileFor({ provider: 'codex' }, 'work', providerProfile)).toBeNull();
    expect(limitProfileFor({ provider: 'codex' }, 'work')).toBeNull();
  });
});

describe('runTools', () => {
  const claude = { id: 'default', name: 'Personal', provider: 'claude' as const };
  const providers = [
    { id: 'copilot' as const, canStart: true, supports: ['pipeline' as const] },
    { id: 'codex' as const, canStart: true, supports: [] },
    { id: 'vibe' as const, canStart: false, supports: ['pipeline' as const] },
    { id: 'antigravity' as const, canStart: true, supports: ['pipeline' as const] },
  ];

  it('offers Claude Code first, then each profile of a provider that can start sessions and runs pipelines', () => {
    const tools = runTools([claude, { id: 'cop', name: 'Work', provider: 'copilot' }, { id: 'cdx', name: 'Codex', provider: 'codex' }, { id: 'vb', name: 'Vibe', provider: 'vibe' }], providers);
    expect(tools).toEqual([
      { value: 'claude', provider: null, profileId: null, label: 'Claude Code' },
      { value: 'cop', provider: 'copilot', profileId: 'cop', label: 'GitHub Copilot' },
    ]);
  });

  it('names a provider’s profile when there are several of it', () => {
    const tools = runTools([{ id: 'a', name: 'Work', provider: 'copilot' }, { id: 'b', name: 'Home', provider: 'copilot' }], providers);
    expect(tools.map((t) => t.label)).toEqual(['Claude Code', 'GitHub Copilot (Work)', 'GitHub Copilot (Home)']);
  });

  it('offers only Claude Code with no provider profile', () => {
    expect(runTools([claude], providers).map((t) => t.value)).toEqual(['claude']);
  });
});

describe('pickedRunTool', () => {
  const tools = runTools([{ id: 'cop', name: 'Work', provider: 'copilot' }], [{ id: 'copilot', canStart: true, supports: ['pipeline'] }]);

  it('takes the profile the answer picked', () => {
    expect(pickedRunTool(tools, 'cop')).toMatchObject({ provider: 'copilot', profileId: 'cop' });
  });

  it('is Claude Code for nothing, for Claude Code, and for what the card never offered', () => {
    expect(pickedRunTool(tools, undefined).provider).toBeNull();
    expect(pickedRunTool(tools, 'claude').provider).toBeNull();
    expect(pickedRunTool(tools, 'codex-profile').provider).toBeNull();
  });
});

describe('planAsReadOnly', () => {
  it('is a plan step on a provider with no plan card, never Claude Code, Copilot or Codex', () => {
    expect(planAsReadOnly({ kind: 'claude', permissionMode: 'plan', provider: 'vibe' })).toBe(true);
    expect(planAsReadOnly({ kind: 'claude', permissionMode: 'plan', provider: 'antigravity' })).toBe(true);
    expect(planAsReadOnly({ kind: 'claude', permissionMode: 'plan', provider: 'codex' })).toBe(false);
    expect(planAsReadOnly({ kind: 'claude', permissionMode: 'plan', provider: 'copilot' })).toBe(false);
    expect(planAsReadOnly({ kind: 'claude', permissionMode: 'plan' })).toBe(false);
    expect(planAsReadOnly({ kind: 'claude', permissionMode: 'acceptEdits', provider: 'vibe' })).toBe(false);
  });
});
