import { describe, expect, it } from 'vitest';
import { MIN_AGENT_VERSIONS, tooOldNotice, tooOldProblem } from './agentVersions.ts';

describe('too old CLIs', () => {
  it('names the agent, what Seshboard needs and what is installed', () => {
    expect(tooOldNotice('codex', '0.150.0')).toBe('Seshboard needs OpenAI Codex 0.151.0 or newer. You have 0.150.0.');
    expect(tooOldNotice('claude', '2.1.300')).toBe('Seshboard needs Claude Code 2.1.326 or newer. You have 2.1.300.');
    expect(tooOldProblem('antigravity', '1.4.0')).toBe('Seshboard needs Google Antigravity 1.5.12 or newer. You have 1.4.0. Update it in Settings › About.');
    expect(tooOldProblem('vibe', '2.0.0')).toContain('Mistral Vibe 2.26.0');
    expect(tooOldProblem('copilot', '1.0.100')).toContain('GitHub Copilot 1.0.124');
  });
  it('compares numbers, not text', () => {
    expect(tooOldNotice('codex', '0.9.0')).not.toBeNull();
    expect(tooOldNotice('codex', '0.150.0')).not.toBeNull();
    expect(tooOldNotice('copilot', '1.0.125')).toBeNull();
    expect(tooOldNotice('codex', '0.168.0-alpha.2')).toBeNull();
  });
  it('lets the minimum and anything newer through, and never blocks a version it cannot read', () => {
    for (const agent of Object.keys(MIN_AGENT_VERSIONS) as Array<keyof typeof MIN_AGENT_VERSIONS>) {
      expect(tooOldNotice(agent, MIN_AGENT_VERSIONS[agent])).toBeNull();
      expect(tooOldNotice(agent, '99.0.0')).toBeNull();
      expect(tooOldNotice(agent, null)).toBeNull();
      expect(tooOldNotice(agent, 'nightly')).toBeNull();
    }
  });
});
