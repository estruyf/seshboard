import { describe, expect, it } from 'vitest';
import { exceptionFor, presetChanges, presetTools, ruleExceptions, RULE_TOOLS, type CompanionRule } from './companions.ts';

type Rule = Pick<CompanionRule, 'projectRoot' | 'tool' | 'choice'> & { lastAppliedAt?: number | null };
const allow = (tool: Rule['tool'], projectRoot: string | null = null): Rule => ({ tool, projectRoot, choice: 'allow' });

describe('ruleExceptions', () => {
  it('has no exceptions when the rules match a preset, and every tool follows it', () => {
    const rules = presetTools('sessions').map((t) => allow(t));
    const split = ruleExceptions(rules);
    expect(split.preset).toBe('sessions');
    expect(split.exceptions).toEqual([]);
    expect(split.fromPreset).toHaveLength(RULE_TOOLS.length);
    expect(split.fromPreset.find((r) => r.tool === 'start_session')?.choice).toBe('allow');
    expect(split.fromPreset.find((r) => r.tool === 'save_pipeline')?.choice).toBe('ask');
  });

  it('shows two rules that differ from the nearest preset, and 14 from the preset', () => {
    const rules: Rule[] = [...presetTools('sessions').map((t) => allow(t)), allow('run_pipeline'), { tool: 'delete', projectRoot: null, choice: 'block', lastAppliedAt: 5 }];
    const split = ruleExceptions(rules);
    expect(split.preset).toBe('sessions');
    expect(split.exceptions.map((e) => `${e.tool}:${e.choice}`)).toEqual(['run_pipeline:allow', 'delete:block']);
    expect(split.exceptions[1]!.rule?.lastAppliedAt).toBe(5);
    expect(split.fromPreset).toHaveLength(RULE_TOOLS.length - 2);
  });

  it('counts a preset Allow with no rule as an exception that asks', () => {
    const rules = presetTools('sessions').filter((t) => t !== 'message_session').map((t) => allow(t));
    const split = ruleExceptions(rules);
    expect(split.preset).toBe('sessions');
    expect(split.exceptions).toEqual([{ tool: 'message_session', projectRoot: null, choice: 'ask', presetChoice: 'allow', rule: null }]);
  });

  it('lists a rule for one project as an exception, and the tool still follows the preset in all projects', () => {
    const split = ruleExceptions([allow('start_session', '/p')]);
    expect(split.preset).toBe('ask');
    expect(split.exceptions.map((e) => [e.tool, e.projectRoot, e.choice])).toEqual([['start_session', '/p', 'allow']]);
    expect(split.fromPreset.some((r) => r.tool === 'start_session')).toBe(true);
  });

  it('ignores an Allow on what always asks, and an Ask for all projects where the preset asks', () => {
    const split = ruleExceptions([allow('delete'), { tool: 'save_trigger', projectRoot: null, choice: 'ask' }]);
    expect(split.preset).toBe('ask');
    expect(split.exceptions).toEqual([]);
  });

  it('picks the preset with the fewest changes', () => {
    const rules = presetTools('automation').filter((t) => t !== 'run_action').map((t) => allow(t));
    const split = ruleExceptions(rules);
    expect(split.preset).toBe('automation');
    expect(presetChanges(rules, 'automation')).toHaveLength(1);
    expect(split.exceptions.map((e) => e.tool)).toEqual(['run_action']);
  });
});

describe('exceptionFor', () => {
  it('turns an Allow into Ask, an Ask into Allow, or Block where Allow is not offered', () => {
    expect(exceptionFor('start_session', 'allow')).toBe('ask');
    expect(exceptionFor('start_session', 'ask')).toBe('allow');
    expect(exceptionFor('delete', 'ask')).toBe('block');
  });
});
