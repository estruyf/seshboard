import { describe, expect, it } from 'vitest';
import { canvasAgent, fieldValue, settingsFields } from './canvasSettingsForm.ts';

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
