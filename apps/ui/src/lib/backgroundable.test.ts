import { describe, expect, it } from 'vitest';
import { canBackground } from './backgroundable.ts';

describe('canBackground', () => {
  it('is true while Claude Code runs a command or an agent', () => {
    expect(canBackground({ state: 'running', step: { tool: 'Bash' } })).toBe(true);
    expect(canBackground({ state: 'running', step: { tool: 'Task' } })).toBe(true);
    expect(canBackground({ state: 'running', step: { tool: 'Agent' } })).toBe(true);
  });
  it('is false for other calls, between calls, other agents and idle sessions', () => {
    expect(canBackground({ state: 'running', step: { tool: 'Read' } })).toBe(false);
    expect(canBackground({ state: 'running' })).toBe(false);
    expect(canBackground({ state: 'running', provider: 'codex', step: { tool: 'Bash' } })).toBe(false);
    expect(canBackground({ state: 'idle', step: { tool: 'Bash' } })).toBe(false);
    expect(canBackground(null)).toBe(false);
  });
});
