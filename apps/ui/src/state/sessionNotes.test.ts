import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionSummary } from '@seshboard/protocol/client';
import { panelDraft, usePanelDrafts } from './panelDraftsStore.ts';
import { saveNote } from './sessionNotes.ts';
import { useSessions } from './sessionsStore.ts';

const summary = { id: 'a', title: 'a', note: 'push after review' } as SessionSummary;
const noteOf = () => useSessions.getState().sessions.get('a')?.note ?? null;

describe('saveNote', () => {
  beforeEach(() => useSessions.setState({ sessions: new Map([['a', summary]]) }));

  it('shows the note at once and keeps it once the engine saved it', async () => {
    const calls: unknown[] = [];
    await saveNote({ call: async (_m, params) => void calls.push(params) }, 'a', '  waiting on Jan ');
    expect(noteOf()).toBe('waiting on Jan');
    expect(calls).toEqual([{ sessionId: 'a', note: 'waiting on Jan' }]);
  });

  it('puts the note it had back when saving fails', async () => {
    await expect(saveNote({ call: async () => Promise.reject(new Error('offline')) }, 'a', 'new')).rejects.toThrow('offline');
    expect(noteOf()).toBe('push after review');
    await expect(saveNote(null, 'a', null)).rejects.toThrow('Not connected');
    expect(noteOf()).toBe('push after review');
  });

  it('takes what was typed in the Note panel once it is saved, and leaves it when that fails', async () => {
    const typed = () => panelDraft(usePanelDrafts.getState().drafts, 'a', 'note', noteOf());
    usePanelDrafts.getState().write('a', 'note', 'waiting on Jan', noteOf());
    await expect(saveNote(null, 'a', typed())).rejects.toThrow('Not connected');
    expect(typed()).toBe('waiting on Jan');
    await saveNote({ call: async () => {} }, 'a', typed());
    expect([typed(), usePanelDrafts.getState().drafts.size]).toEqual(['waiting on Jan', 0]);
  });
});
