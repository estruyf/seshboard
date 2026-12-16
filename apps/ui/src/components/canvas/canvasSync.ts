import type { SyncIssue } from '@seshboard/protocol/client';

/*
 * Your canvases and device sync (#384), as pure functions of sync's status, for their tests.
 */

/** The sync item of one of your canvases (`~posts` is `canvas/posts`). */
export const canvasItemId = (canvasId: string): string => `canvas/${canvasId.replace(/^~/, '')}`;

/** The clash sync reports for one of your canvases, if there is one. */
export const canvasConflictOf = (issues: readonly SyncIssue[], canvasId: string): SyncIssue | null =>
  issues.find((issue) => issue.kind === 'canvasConflict' && issue.itemId === canvasItemId(canvasId)) ?? null;

/** The device a clash came from, from its label ("posts changed on MacBook Air and here"). */
export const conflictDevice = (label: string): string => / changed on (.+) and here$/.exec(label)?.[1] ?? 'another device';
