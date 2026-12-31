import { describe, expect, it } from 'vitest';
import { dutySchedules, draftToInput, dutyToDraft, keepByHand, missingSkillWhy, proposalToDraft, sameDraft, skillChoices, skillCloseness, swapSkill, type DutyDraft } from './dutyEdit.ts';

const DUTY = { id: 'd1', name: 'Timesheet check', sentence: 'Every Tuesday at 4pm, check my timesheet with /productive-api-personal.', when: { kind: 'every', hours: 4 } as const, sources: ['s1', 's2'], outcome: 'draft' as const, on: true, runs: [], paused: { sourceId: 's1', reason: 'x', at: 1 } };

describe('a duty in the form', () => {
  it('fills the form from a saved duty, without its runs or pause, and copies its sources', () => {
    const draft = dutyToDraft(DUTY);
    expect(draft).toEqual({ id: 'd1', name: 'Timesheet check', sentence: DUTY.sentence, when: DUTY.when, sources: ['s1', 's2'], outcome: 'draft', on: true });
    draft.sources.push('s3');
    expect(DUTY.sources).toEqual(['s1', 's2']);
  });

  it('saves a trimmed sentence, and New duty for an empty name', () => {
    expect(draftToInput({ ...dutyToDraft(DUTY), name: '  ', sentence: ' go ' })).toMatchObject({ id: 'd1', name: 'New duty', sentence: 'go' });
    const { id: _, ...fresh } = dutyToDraft(DUTY);
    expect('id' in draftToInput(fresh as DutyDraft)).toBe(false);
  });
});

describe('another skill in place of one it can’t find', () => {
  const draft = dutyToDraft(DUTY);
  it('swaps the source and the name in the sentence, as a whole word', () => {
    const next = swapSkill(draft, { id: 's1', name: '/productive-api-personal' }, { id: 's9', name: '/anthropic-skills:productive-api' });
    expect(next.sources).toEqual(['s9', 's2']);
    expect(next.sentence).toBe('Every Tuesday at 4pm, check my timesheet with /anthropic-skills:productive-api.');
  });
  it('leaves a longer name alone, and adds a skill already there once', () => {
    const next = swapSkill({ ...draft, sentence: 'use /productive-api-personal-v2' }, { id: 's1', name: '/productive-api-personal' }, { id: 's2', name: '/x' });
    expect(next.sentence).toBe('use /productive-api-personal-v2');
    expect(next.sources).toEqual(['s2']);
  });
});

describe('the skills to offer', () => {
  const options = [
    { kind: 'skill', name: '/pdf' },
    { kind: 'skill', name: '/anthropic-skills:productive-backlog' },
    { kind: 'skill', name: '/anthropic-skills:productive-api' },
    { kind: 'mcp', name: '@productive' },
    { kind: 'skill', name: '/docs' },
  ];
  it('rates the same name under a prefix closest, then a name inside the other, then the same first word', () => {
    expect(skillCloseness('/productive-api', '/anthropic-skills:productive-api')).toBe(0);
    expect(skillCloseness('/productive-api-personal', '/anthropic-skills:productive-api')).toBeLessThan(2);
    expect(skillCloseness('/productive-api-personal', '/anthropic-skills:productive-backlog')).toBe(2);
    expect(skillCloseness('/productive-api-personal', '/pdf')).toBeNull();
  });
  it('lists skills only, the close ones first', () => {
    const list = skillChoices(options, '/productive-api-personal');
    expect(list.map((o) => [o.name, o.close])).toEqual([
      ['/anthropic-skills:productive-api', true],
      ['/anthropic-skills:productive-backlog', true],
      ['/docs', false],
      ['/pdf', false],
    ]);
  });
  it('says why it is not found', () => {
    expect(missingSkillWhy('/productive-api-personal', options, 'Personal')).toBe('It is not installed in the Personal profile. The closest there is /anthropic-skills:productive-api.');
    expect(missingSkillWhy('/productive-api', options, null)).toBe('It is installed as /anthropic-skills:productive-api.');
    expect(missingSkillWhy('/docs', [...options, { kind: 'skill', name: '/x:docs' }], null)).toBe('More than one skill is called that in its profile: /docs, /x:docs. Pick one.');
    expect(missingSkillWhy('/zzz', options, 'Work')).toBe('It is not installed in the Work profile or in its projects.');
  });
});

describe('dutySchedules', () => {
  const all = [{ id: 'b', name: 'Weekly', draft: { cwd: '/p/shop' } }, { id: 'a', name: 'Daily', draft: { cwd: '/p/shop/sub' } }, { id: 'x', name: 'Other', draft: { cwd: '/p/other' } }];
  it('offers the schedules in its projects by name, all of them without projects, and keeps one that is gone', () => {
    expect(dutySchedules(all, ['/p/shop'], null).map((s) => s.id)).toEqual(['a', 'b']);
    expect(dutySchedules(all, null, null)).toHaveLength(3);
    expect(dutySchedules(all, ['/p/shop'], { id: 'gone', name: 'Gone' }).map((s) => s.name)).toEqual(['Daily', 'Gone', 'Weekly']);
  });
});

describe('a changed sentence', () => {
  const reasons = { name: '', when: '', sources: '', outcome: '' };
  const before = { sentence: 'check my mail every morning', name: 'Check my mail', when: { kind: 'brief' } as const, sources: ['mail', 'tasks'], outcome: 'tell' as const, reasons };
  const next = { sentence: 'check my mail every 4 hours', name: 'Mail check', when: { kind: 'every', hours: 4 } as const, sources: ['mail', 'tasks', 'web'], outcome: 'draft' as const, reasons };

  it('takes the new proposal where nothing was set by hand', () => {
    expect(keepByHand(proposalToDraft(before), before, next)).toEqual({ draft: proposalToDraft(next), kept: [] });
  });
  it('keeps the name, the time and the outcome set by hand', () => {
    const { draft, kept } = keepByHand({ ...proposalToDraft(before), name: 'Post', outcome: 'act' }, before, next);
    expect(draft).toMatchObject({ sentence: next.sentence, name: 'Post', outcome: 'act', when: next.when });
    expect(kept).toEqual(['name', 'outcome']);
  });
  it('keeps added sources in and removed ones out, and follows the sentence for the rest', () => {
    const { draft, kept } = keepByHand({ ...proposalToDraft(before), sources: ['mail', 'notes'] }, before, next);
    expect(draft.sources).toEqual(['mail', 'web', 'notes']);
    expect(kept).toEqual(['sources']);
  });
  it('keeps a field again when the proposal after it happens to say the same', () => {
    expect(keepByHand({ ...proposalToDraft(next), name: 'Mail check' }, next, { ...before, name: 'Other' }, ['name']).draft.name).toBe('Mail check');
  });
});

describe('sameDraft', () => {
  const draft = dutyToDraft(DUTY);
  it('sees a change, and not the order of the sources or spaces around the words', () => {
    expect(sameDraft(draft, { ...draft, sources: ['s2', 's1'], name: ` ${draft.name} ` })).toBe(true);
    expect(sameDraft(draft, { ...draft, on: false })).toBe(false);
    expect(sameDraft(draft, { ...draft, when: { kind: 'every', hours: 5 } })).toBe(false);
  });
});
