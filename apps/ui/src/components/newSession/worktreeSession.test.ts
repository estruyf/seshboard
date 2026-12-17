import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineClient } from '../../engine/connection.ts';

// The stores reach the engine connection, which reads `window` as it loads.
const startIn = vi.hoisted(() => vi.fn());
const openNewSession = vi.hoisted(() => vi.fn());
const showInMain = vi.hoisted(() => vi.fn(() => false));
vi.mock('../../state/projectsStore.ts', () => ({ useProjects: { getState: () => ({ startIn }) } }));
vi.mock('../../state/sessionsStore.ts', () => ({ useSessions: { getState: () => ({ openNewSession }) } }));
vi.mock('../../state/popoutsStore.ts', () => ({ showInMain }));

import { worktreeEntry, worktreeGone } from './worktreeSession.tsx';

const pick = () => {
  const entry = worktreeEntry('/work/shop-hotfix');
  if (typeof entry !== 'object' || !('onSelect' in entry)) throw new Error('not an item');
  expect(entry).toMatchObject({ label: 'New session in this worktree' });
  entry.onSelect?.();
};

describe('New session in this worktree', () => {
  beforeEach(() => vi.clearAllMocks());

  it('opens New session in the worktree as it is, whatever the defaults say about worktrees', () => {
    pick();
    expect(startIn).toHaveBeenCalledWith('/work/shop-hotfix', { current: true });
    expect(openNewSession).toHaveBeenCalledOnce();
  });

  it('from a pop-out, opens it in the main window', () => {
    showInMain.mockReturnValueOnce(true);
    pick();
    expect(showInMain).toHaveBeenCalledWith({ kind: 'new-session', cwd: '/work/shop-hotfix', worktree: false, current: true });
    expect(startIn).not.toHaveBeenCalled();
  });

  it('is gone only when the engine says the folder is', async () => {
    const client = (call: () => Promise<unknown>) => ({ call: vi.fn(call) }) as unknown as EngineClient;
    expect(await worktreeGone(client(async () => ({ exists: false })), '/w')).toBe(true);
    expect(await worktreeGone(client(async () => ({ exists: true })), '/w')).toBe(false);
    expect(await worktreeGone(client(async () => Promise.reject(new Error('offline'))), '/w')).toBe(false);
  });
});
