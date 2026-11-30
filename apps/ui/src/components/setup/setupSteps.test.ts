import { describe, expect, it } from 'vitest';
import { backStep, canJump, jumpTo, nextStep, stepState } from './setupSteps.ts';

describe('the setup steps', () => {
  it('Continue and Skip go to the next step and mark it reached', () => {
    expect(nextStep({ step: 0, visited: 0 })).toEqual({ step: 1, visited: 1 });
    expect(nextStep({ step: 2, visited: 4 })).toEqual({ step: 3, visited: 4 });
    // Ready is the last one.
    expect(nextStep({ step: 5, visited: 5 })).toEqual({ step: 5, visited: 5 });
  });

  it('Back goes to the step before, and from step 1 to Welcome', () => {
    expect(backStep({ step: 3, visited: 3 })).toEqual({ step: 2, visited: 3 });
    expect(backStep({ step: 1, visited: 1 })).toEqual({ step: 0, visited: 1 });
    expect(backStep({ step: 0, visited: 0 })).toEqual({ step: 0, visited: 0 });
  });

  it('jumps only to a step reached already, or the next one', () => {
    const at = { step: 2, visited: 2 } as const;
    expect(canJump(at, 1)).toBe(true);
    expect(canJump(at, 3)).toBe(true);
    expect(canJump(at, 4)).toBe(false);
    expect(canJump(at, 0)).toBe(false);
    expect(canJump(at, 6)).toBe(false);
    // Back on step 2 after reaching 4: 3 and 4 were reached, 5 was not.
    expect(canJump({ step: 2, visited: 4 }, 4)).toBe(true);
    expect(canJump({ step: 2, visited: 4 }, 5)).toBe(false);
    expect(jumpTo(at, 4)).toBe(at);
    expect(jumpTo(at, 3)).toEqual({ step: 3, visited: 3 });
    expect(jumpTo({ step: 3, visited: 4 }, 1)).toEqual({ step: 1, visited: 4 });
  });

  it('shows the steps left behind as done', () => {
    const at = { step: 2, visited: 4 } as const;
    expect(stepState(at, 1)).toBe('done');
    expect(stepState(at, 2)).toBe('current');
    expect(stepState(at, 3)).toBe('done');
    expect(stepState(at, 4)).toBe('todo');
    expect(stepState(at, 5)).toBe('todo');
  });
});
