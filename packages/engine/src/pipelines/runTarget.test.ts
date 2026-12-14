import { describe, expect, it } from 'vitest';
import { claudeProfileFor, limitProfileFor, triggerRunTarget } from './runTarget.ts';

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
  });
});

describe('limitProfileFor', () => {
  it("holds a Claude Code step on its Claude Code profile's limit, and a provider's step on the profile it runs on", () => {
    const providerProfile = (provider: string) => (provider === 'copilot' ? 'work-copilot' : null);
    expect(limitProfileFor({}, 'work', providerProfile)).toBe('work');
    expect(limitProfileFor(undefined, 'work', providerProfile)).toBe('work');
    expect(limitProfileFor({ provider: 'copilot' }, 'work', providerProfile)).toBe('work-copilot');
    // A provider with no profile has no limit to wait on: the step fails to start by itself.
    expect(limitProfileFor({ provider: 'codex' }, 'work', providerProfile)).toBeNull();
    expect(limitProfileFor({ provider: 'codex' }, 'work')).toBeNull();
  });
});
