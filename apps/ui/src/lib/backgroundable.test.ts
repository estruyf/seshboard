import { describe, expect, it } from 'vitest';
import { canBackground } from './backgroundable.ts';

describe('canBackground', () => {
  it('is true while Claude Code has a command or an agent in the foreground', () => {
    expect(canBackground({ state: 'running', canBackground: true })).toBe(true);
  });
  it('is false with none, for other agents, for idle sessions and for no host', () => {
    expect(canBackground({ state: 'running' })).toBe(false);
    expect(canBackground({ state: 'running', provider: 'codex', canBackground: true })).toBe(false);
    expect(canBackground({ state: 'idle', canBackground: true })).toBe(false);
    expect(canBackground(null)).toBe(false);
  });
});
