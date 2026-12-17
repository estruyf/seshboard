import { describe, expect, it } from 'vitest';
import { agyAbilities } from './agyInit.ts';

const init = (version: string, extra: Record<string, unknown> = {}) => ({
  agentInfo: { version },
  agentCapabilities: { sessionCapabilities: { fork: {}, close: {} }, _meta: { antigravity: { turnUsage: true, systemPrompt: { append: true } } }, ...extra },
});

describe('agyAbilities', () => {
  it('reads what agy 1.5.30 says', () => {
    expect(agyAbilities(init('1.5.30'))).toEqual({ fork: true, turnFork: true, turnUsage: true });
  });

  it('forks only whole sessions before the version that forks a turn', () => {
    expect(agyAbilities(init('1.5.23'))).toMatchObject({ fork: true, turnFork: false });
    expect(agyAbilities(init('1.5.28'))).toMatchObject({ turnFork: true });
  });

  it('assumes nothing without an answer, or when agy does not list fork', () => {
    expect(agyAbilities(null)).toEqual({ fork: false, turnFork: false, turnUsage: false });
    expect(agyAbilities(init('1.5.30', { sessionCapabilities: { close: {} } }))).toMatchObject({ fork: false, turnFork: false });
    expect(agyAbilities({ agentCapabilities: { _meta: 'x' as never } }).turnUsage).toBe(false);
  });
});
