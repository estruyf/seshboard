import { describe, expect, it } from 'vitest';
import { agentChange, canvasAgent, offeredMode, fieldValue, settingsFields } from './canvasSettingsForm.ts';

describe('a canvas\'s own settings form', () => {
  it('draws strings, numbers, switches and choices, and leaves the rest out', () => {
    const fields = settingsFields({
      type: 'object',
      properties: {
        folder: { type: 'string', title: 'Content folder', description: 'Where the posts are' },
        limit: { type: 'integer' },
        drafts: { type: 'boolean', title: 'Show drafts' },
        sort: { type: 'string', enum: ['newest', 'oldest'] },
        nested: { type: 'object' },
      },
    });
    expect(fields.map((f) => [f.key, f.kind, f.title])).toEqual([
      ['folder', 'text', 'Content folder'],
      ['limit', 'number', 'limit'],
      ['drafts', 'switch', 'Show drafts'],
      ['sort', 'choice', 'sort'],
    ]);
    expect(settingsFields(null)).toEqual([]);
  });

  it('keeps a number as a number', () => {
    const [field] = settingsFields({ properties: { limit: { type: 'number' } } });
    expect(fieldValue(field!, '12')).toBe(12);
    expect(fieldValue(field!, '')).toBeUndefined();
    expect(fieldValue(field!, 'x')).toBeUndefined();
  });
});

describe('canvasAgent', () => {
  const profiles = [{ id: 'me', provider: 'claude' }, { id: 'v', provider: 'vibe' }, { id: 'v2', provider: 'vibe' }];

  it('is the picked one, else what every project the canvas can run in uses', () => {
    expect(canvasAgent('v', ['me'], profiles, 'me')?.id).toBe('v');
    expect(canvasAgent(null, ['v', 'v2'], profiles, 'me')?.id).toBe('v');
    expect(canvasAgent(null, [null], profiles, 'v')?.id).toBe('v');
    expect(canvasAgent(null, [], profiles, 'v')?.id).toBe('v');
  });

  it('is none when the projects run different tools, or the picked profile is not here', () => {
    expect(canvasAgent(null, ['v', null], profiles, 'me')).toBeNull();
    expect(canvasAgent('gone', ['v'], profiles, 'me')).toBeNull();
  });
});

describe('a change of agent', () => {
  const claude = { provider: 'claude' };
  const vibe = { provider: 'vibe' };
  const cleared = { model: null, effort: null, permissionMode: null };

  it('takes the choices along only within one tool', () => {
    expect(agentChange('a', claude, claude)).toEqual({});
    expect(agentChange(null, null, claude)).toEqual({});
    expect(agentChange('v', vibe, claude)).toEqual(cleared);
    expect(agentChange(null, vibe, null)).toEqual(cleared);
    // The saved agent isn't on this computer.
    expect(agentChange('gone', null, claude)).toEqual(cleared);
  });

  it('drops a saved mode the agent lacks, once its modes are in', () => {
    expect(offeredMode('plan', ['default', 'auto'])).toBeNull();
    expect(offeredMode('auto', ['default', 'auto'])).toBe('auto');
    expect(offeredMode('plan', [])).toBe('plan');
    expect(offeredMode(undefined, ['default'])).toBeNull();
  });
});
