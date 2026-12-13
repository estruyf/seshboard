import { describe, expect, it } from 'vitest';
import { triggerRunTarget } from './runTarget.ts';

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
