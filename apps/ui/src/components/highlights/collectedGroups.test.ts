import { describe, expect, it } from 'vitest';
import type { CollectedHighlight } from '@seshboard/protocol/client';
import { collectedGroups } from './collectedGroups.ts';

const item = (id: number, token: string, at: number): CollectedHighlight => ({ id, sessionId: 's', title: null, token, body: 'b', cwd: null, at, restorable: [] });

describe('collectedGroups', () => {
  it('groups by block, the latest block first and newest first inside it', () => {
    const groups = collectedGroups([item(1, 'DELETED', 10), item(2, 'SECURITY', 30), item(3, 'DELETED', 20)]);
    expect(groups.map((g) => g.token)).toEqual(['SECURITY', 'DELETED']);
    expect(groups[1]!.items.map((i) => i.id)).toEqual([3, 1]);
  });

  it('is empty without items', () => {
    expect(collectedGroups([])).toEqual([]);
  });
});
