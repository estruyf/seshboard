import { describe, expect, it, vi } from 'vitest';
import { startAfter, useStartAfter } from './startAfterStore.ts';

// The engine connection needs the preload's window.seshboard; these tests only read the store and the entries.
vi.mock('../engine/useEngine.ts', () => ({ useEngineConnection: () => ({ status: 'connecting' }) }));

describe('Start after this one…', () => {
  it("carries the session's profile to the request, and none as null", () => {
    startAfter({ id: 's1', projectRoot: '/work/app', profileId: 'copilot' });
    expect(useStartAfter.getState().request).toMatchObject({ sessionId: 's1', profileId: 'copilot' });
    startAfter({ id: 's2', projectRoot: '/work/app' });
    expect(useStartAfter.getState().request).toMatchObject({ sessionId: 's2', profileId: null });
  });
});
