import { describe, expect, it } from 'vitest';
import type { PipelineStep } from '@seshboard/protocol';
import { runCard, settingsLines, simpleCard } from './cards.ts';

describe('settingsLines', () => {
  it('has no lines for no settings', () => {
    expect(settingsLines({})).toEqual([]);
  });

  it('puts each setting on its own indented row, strings as they are and the rest as JSON', () => {
    expect(settingsLines({ personId: '379220', ids: ['1204', '1311'], showClosed: false, limit: 15, board: { name: 'Dev' }, empty: '', none: null })).toEqual([
      ['Its own settings', '7 settings', 0],
      ['personId', '379220', 1],
      ['ids', '["1204","1311"]', 1],
      ['showClosed', 'false', 1],
      ['limit', '15', 1],
      ['board', '{"name":"Dev"}', 1],
      ['empty', '""', 1],
      ['none', 'null', 1],
    ]);
  });

  it('says one setting, not one settings', () => {
    expect(settingsLines({ tag: 'ai' })[0]).toEqual(['Its own settings', '1 setting', 0]);
  });

  it('collapses past the limit into one line that counts the rest', () => {
    const values = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`key${i}`, i]));
    const lines = settingsLines(values, 5);
    expect(lines).toHaveLength(6);
    expect(lines.slice(1, 5).map(([key]) => key)).toEqual(['key0', 'key1', 'key2', 'key3']);
    expect(lines[5]).toEqual(['and 8 more', null, 1]);
  });

  it('shows every setting when they are exactly at the limit', () => {
    const values = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`key${i}`, i]));
    expect(settingsLines(values, 5).map(([key]) => key)).toEqual(['Its own settings', 'key0', 'key1', 'key2', 'key3', 'key4']);
  });
});

describe('simpleCard', () => {
  it('keeps the depth a line asks for, and 0 when it asks none', () => {
    const card = simpleCard('canvas', 'Save', [['Canvas', 'Productive'], ...settingsLines({ tag: 'ai' })]);
    expect(card.lines).toEqual([
      { text: 'Canvas', detail: 'Productive', depth: 0 },
      { text: 'Its own settings', detail: '1 setting', depth: 0 },
      { text: 'tag', detail: 'ai', depth: 1 },
    ]);
  });
});

describe('runCard', () => {
  const step = (name: string, provider?: 'copilot'): PipelineStep => ({ kind: 'claude', name, start: 'fresh', model: null, effort: null, permissionMode: null, readOnly: false, prompt: 'Do it', actionsFirst: [], verdict: null, confirmBefore: false, approvePlan: false, ...(provider ? { provider } : {}) }) as PipelineStep;

  it('names the tool that runs the steps: Claude Code unless a step names another', () => {
    const tools = (steps: PipelineStep[]) => runCard({ name: 'P', steps, autoPush: false }, 'task', null).card.lines.find((l) => l.text === 'Steps run with')?.detail;
    expect(tools([step('Plan'), step('Execute')])).toBe('Claude Code');
    expect(tools([step('Plan'), step('Execute', 'copilot')])).toBe('Claude Code and GitHub Copilot');
    expect(tools([step('Plan', 'copilot')])).toBe('GitHub Copilot');
  });

  it('says the tool in the description too, for a phone that shows no picker', () => {
    expect(runCard({ name: 'P', steps: [step('Plan')], autoPush: false }, 'task', null).description).toContain('Steps run with Claude Code.');
  });

  it('offers the tools in a picker set to Claude Code, in place of the line, when a provider can run it', () => {
    const { card } = runCard({ name: 'P', steps: [step('Plan')], autoPush: false }, 'task', null, [{ value: 'claude', label: 'Claude Code' }, { value: 'cop', label: 'GitHub Copilot' }]);
    expect(card.choices).toEqual([{ key: 'runOn', label: 'Steps run with', value: 'claude', options: [{ value: 'claude', label: 'Claude Code', detail: null }, { value: 'cop', label: 'GitHub Copilot', detail: null }] }]);
    expect(card.lines.some((l) => l.text === 'Steps run with')).toBe(false);
    // The description doesn't name a tool the picker may change.
    expect(runCard({ name: 'P', steps: [step('Plan')], autoPush: false }, 'task', null, [{ value: 'claude', label: 'Claude Code' }, { value: 'cop', label: 'GitHub Copilot' }]).description).not.toContain('Steps run with');
  });

  it('has no picker with only Claude Code to pick', () => {
    const { card } = runCard({ name: 'P', steps: [step('Plan')], autoPush: false }, 'task', null, [{ value: 'claude', label: 'Claude Code' }]);
    expect(card.choices).toBeUndefined();
  });
});
