import { describe, expect, it } from 'vitest';
import type { SyncIssue } from '@seshboard/protocol/client';
import { canvasConflictOf, canvasItemId, conflictDevice } from './canvasSync.ts';

const issue = (over: Partial<SyncIssue>): SyncIssue => ({ key: 'k', kind: 'canvasConflict', label: 'posts changed on MacBook Air and here', detail: null, itemId: 'canvas/posts', projectId: null, ...over });

describe('a canvas clash in sync', () => {
  it('finds the clash of one of your canvases by its id', () => {
    expect(canvasItemId('~posts')).toBe('canvas/posts');
    expect(canvasConflictOf([issue({ kind: 'heldItem' }), issue({})], '~posts')?.kind).toBe('canvasConflict');
    expect(canvasConflictOf([issue({ itemId: 'canvas/other' })], '~posts')).toBeNull();
  });

  it('names the device it came from', () => {
    expect(conflictDevice('posts changed on MacBook Air and here')).toBe('MacBook Air');
    expect(conflictDevice('something else')).toBe('another device');
  });
});
