import { describe, expect, it } from 'vitest';
import { mcpToolInfo } from './copilotCapabilities.ts';

describe('mcpToolInfo', () => {
  it('lists the tools the model can call, with their annotations, and leaves out a tool only a page may call', () => {
    expect(
      mcpToolInfo([
        { name: 'search', description: 'Find things', annotations: { readOnlyHint: true, destructiveHint: false } },
        { name: 'delete', annotations: { destructiveHint: true } },
        { name: 'page_only', _meta: { ui: { visibility: ['app'] } } },
        { name: 'both', ui: { visibility: ['model', 'app'] } },
        { title: 'no name' },
        null,
      ]),
    ).toEqual([
      { name: 'search', description: 'Find things', readOnly: true, destructive: false },
      { name: 'delete', description: null, destructive: true },
      { name: 'both', description: null },
    ]);
  });
});
