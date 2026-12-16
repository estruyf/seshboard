import { describe, expect, it } from 'vitest';
import { fieldValue, settingsFields } from './canvasSettingsForm.ts';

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
