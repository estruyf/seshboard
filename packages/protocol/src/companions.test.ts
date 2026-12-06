import { describe, expect, it } from 'vitest';
import { moveRailPin, parseCompanionAddress, pinToRail, railPinCount, railPinned, resolveRule, ruleChoicesFor, ruleLine, unpinFromRail, type CompanionRule } from './companions.ts';

const rule = (over: Partial<CompanionRule>): CompanionRule => ({ companionId: 'c1', projectRoot: null, tool: 'start_session', choice: 'allow', lastAppliedAt: null, ...over });

describe('companion rules', () => {
  it('takes the project’s rule over the one for all projects, and Ask without one', () => {
    const rules = [rule({ choice: 'allow' }), rule({ projectRoot: '/w/app', choice: 'block' }), rule({ tool: 'run_pipeline', choice: 'block' })];
    expect(resolveRule(rules, 'start_session', '/w/app')).toMatchObject({ choice: 'block', rule: { projectRoot: '/w/app' } });
    expect(resolveRule(rules, 'start_session', '/w/site')).toMatchObject({ choice: 'allow', rule: { projectRoot: null } });
    expect(resolveRule(rules, 'message_session', '/w/app')).toEqual({ choice: 'ask', rule: null });
    expect(resolveRule([], 'start_orchestrator', null)).toEqual({ choice: 'ask', rule: null });
  });

  it('always asks before delete and clean_worktrees, whatever a rule says, though Block still blocks', () => {
    expect(ruleChoicesFor('delete')).toEqual(['ask', 'block']);
    expect(ruleChoicesFor('clean_worktrees')).toEqual(['ask', 'block']);
    expect(ruleChoicesFor('save_pipeline')).toEqual(['ask', 'allow', 'block']);
    expect(resolveRule([rule({ tool: 'delete', choice: 'allow' })], 'delete', '/w/app').choice).toBe('ask');
    expect(resolveRule([rule({ tool: 'clean_worktrees', choice: 'block' })], 'clean_worktrees', '/w/app').choice).toBe('block');
  });

  it('says a rule in a line', () => {
    expect(ruleLine(rule({ projectRoot: '/w/app' }), () => 'app')).toBe('Allow · Start sessions in app');
    expect(ruleLine(rule({ tool: 'run_pipeline', choice: 'block' }), () => 'x')).toBe('Block · Run pipelines in all projects');
  });

  it('reads an address at the start of a message only', () => {
    expect(parseCompanionAddress('@Nova: go', [{ name: 'Nova' }])?.text).toBe('go');
    expect(parseCompanionAddress('go @Nova', [{ name: 'Nova' }])).toBeNull();
  });
});

describe('companions pinned to the rail', () => {
  it('holds three at most: a fourth asks which makes room, and takes its place', () => {
    expect(pinToRail([], 'a')).toEqual(['a']);
    expect(pinToRail(['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
    expect(pinToRail(['a', 'b', 'c'], 'd')).toBeNull();
    expect(pinToRail(['a', 'b', 'c'], 'd', 'b')).toEqual(['a', 'd', 'c']);
    expect(pinToRail(['a', 'b'], 'a')).toEqual(['a', 'b']);
    expect(railPinCount(['a', 'b'])).toBe('2 of 3');
  });

  it('keeps the pin order, reorders and unpins', () => {
    const list = [
      { id: 'a', pinnedToRail: true, railOrder: 2 },
      { id: 'b', pinnedToRail: false, railOrder: null },
      { id: 'c', pinnedToRail: true, railOrder: 0 },
    ];
    expect(railPinned(list).map((c) => c.id)).toEqual(['c', 'a']);
    expect(moveRailPin(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(moveRailPin(['a', 'b', 'c'], 'a', 9)).toEqual(['b', 'c', 'a']);
    expect(unpinFromRail(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
  });
});
