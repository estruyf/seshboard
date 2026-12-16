import { describe, expect, it } from 'vitest';
import { agentName, claudeOnlyLine, midSentence, noLookLine, notWithYet, switchLosses, switchNotice, type SwitchChoices } from './providerConstants.ts';

const nothing: SwitchChoices = { worktree: false, branch: null, pipeline: null, later: false, schedule: false };

describe('switching to another provider', () => {
  it('turns off only what was on and the provider has no support for', () => {
    expect(switchLosses({ ...nothing, worktree: true }, 'copilot', [])).toEqual(['worktree']);
    expect(switchLosses({ ...nothing, worktree: true, pipeline: 'review' }, 'copilot', [])).toEqual(['worktree', 'pipeline']);
    expect(switchLosses({ ...nothing, worktree: true }, 'copilot', ['worktree'])).toEqual([]);
    expect(switchLosses(nothing, 'copilot', [])).toEqual([]);
  });

  it('never turns anything off for Claude Code', () => {
    expect(switchLosses({ worktree: true, branch: 'main', pipeline: 'review', later: true, schedule: true }, 'claude', [])).toEqual([]);
  });

  it('says what was turned off, and why', () => {
    expect(switchNotice(['worktree'], 'copilot')).toBe("Worktree turned off. GitHub Copilot can't run in a worktree yet.");
    expect(switchNotice(['pipeline'], 'copilot')).toBe("Pipeline turned off. GitHub Copilot can't run pipelines yet.");
    expect(switchNotice(['worktree', 'pipeline'], 'copilot')).toBe("Worktree and pipeline turned off. GitHub Copilot can't run in a worktree and run pipelines yet.");
    expect(switchNotice([], 'copilot')).toBeNull();
  });

  it('names the provider on controls it has no support for yet', () => {
    expect(notWithYet('copilot')).toBe('Not with GitHub Copilot yet');
  });
});

describe("the ⋯ menu's Claude Code only line", () => {
  it('lists the session actions the provider has no support for, and shrinks as it gets them', () => {
    expect(claudeOnlyLine([])).toBe('Fork, Rewind, Rename and Ask about this session work with Claude Code only, for now.');
    expect(claudeOnlyLine(['fork', 'rewind'])).toBe('Rename and Ask about this session work with Claude Code only, for now.');
    expect(claudeOnlyLine(['fork', 'rewind', 'rename'])).toBe('Ask about this session works with Claude Code only, for now.');
    // Codex once Phase 3 turns on fork, Ask and rename: only Rewind stays Claude Code's.
    expect(claudeOnlyLine(['delete', 'effort', 'fork', 'ask', 'rename'])).toBe('Rewind works with Claude Code only, for now.');
    expect(claudeOnlyLine(['fork', 'rewind', 'rename', 'ask'])).toBeNull();
  });
});

describe("who works in a session, by name", () => {
  it('is Claude for Claude Code, the short name for another provider, and neutral for one this build does not know', () => {
    expect(agentName(null)).toBe('Claude');
    expect(agentName(undefined)).toBe('Claude');
    expect(agentName('claude')).toBe('Claude');
    expect(agentName('codex')).toBe('Codex');
    expect(agentName('copilot')).toBe('Copilot');
    expect(agentName('cursor')).toBe('The agent');
  });

  it('lowers only the unknown one inside a sentence', () => {
    expect(midSentence(agentName('cursor'))).toBe('the agent');
    expect(midSentence(agentName('codex'))).toBe('Codex');
  });
});

describe('noLookLine', () => {
  it('gives Antigravity the reason and the others "yet"', () => {
    expect(noLookLine('Google Antigravity')).toBe('Check in and Proactive are off with Google Antigravity, because its own settings can let tools run without asking.');
    expect(noLookLine('Mistral Vibe')).toBe('Check in and Proactive are not available with Mistral Vibe yet.');
  });
});
