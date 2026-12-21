import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionSummary } from '@seshboard/protocol/client';
import { usePipelineTree } from './pipelineTreeStore.ts';
import { followSelection } from './sidebarSelection.ts';

const summary = (sessionId: string, parentId?: string): SessionSummary => ({ id: sessionId, title: sessionId, ...(parentId ? { parentId } : {}) }) as unknown as SessionSummary;

describe('following the selection', () => {
  beforeEach(() => usePipelineTree.setState({ open: new Set() }));

  it('opens the parent of a sub-session in the tree', () => {
    followSelection({ selectedId: 'step', sessions: new Map([['step', summary('step', 'run')]]) }, { selectedId: null });
    expect([...usePipelineTree.getState().open]).toEqual(['run']);
  });

  it('changes nothing for a session without a parent, such as a companion chat, or the same selection again', () => {
    const sessions = new Map([['companion-chat', summary('companion-chat')], ['step', summary('step', 'run')]]);
    followSelection({ selectedId: 'companion-chat', sessions }, { selectedId: null });
    followSelection({ selectedId: 'step', sessions }, { selectedId: 'step' });
    expect(usePipelineTree.getState().open.size).toBe(0);
  });
});
