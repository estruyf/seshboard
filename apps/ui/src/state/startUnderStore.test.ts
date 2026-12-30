import { beforeEach, describe, expect, it, vi } from 'vitest';

// The stores reach the engine connection and `window` as they load: only what New session from selection uses.
const startIn = vi.hoisted(() => vi.fn());
const openNewSession = vi.hoisted(() => vi.fn());
const showInMain = vi.hoisted(() => vi.fn(() => true));
const toast = vi.hoisted(() => vi.fn());
const popout = vi.hoisted(() => ({ session: null as string | null }));
const sessions = vi.hoisted(() => new Map<string, unknown>());
vi.mock('./projectsStore.ts', () => ({ useProjects: { getState: () => ({ startIn, questionsDirs: ['/home/me/questions'], companionFolders: [{ folder: '/home/me/companions/nova', name: 'Nova' }] }) } }));
vi.mock('./sessionsStore.ts', () => ({ useSessions: { getState: () => ({ openNewSession, sessions, live: new Map() }) } }));
vi.mock('./popoutsStore.ts', () => ({
  get popoutSession() {
    return popout.session;
  },
  showInMain,
}));
vi.mock('./toastStore.ts', () => ({ toast }));

import { padTag } from '../components/composer/tags.ts';
import { newDraftKey } from './drafts.ts';
import { useDrafts } from './draftsStore.ts';
import { startFromSelection, useStartUnder } from './startUnderStore.ts';

const summary = (id: string, projectRoot: string, cwd = projectRoot) => sessions.set(id, { id, title: `Session ${id}`, projectRoot, cwd });

describe('startFromSelection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessions.clear();
    popout.session = null;
    useStartUnder.setState({ request: null, seq: 0 });
    useDrafts.setState({ drafts: {} });
  });

  it('opens New session on the session’s project, filled in, and starts nothing', () => {
    summary('s1', '/work/shop', '/work/shop/.claude/worktrees/brave-fox');
    startFromSelection('Ship the plugin loader.', { kind: 'session', sessionId: 's1' });
    // The project as its defaults say: no worktree asked for, and not the session's worktree.
    expect(startIn).toHaveBeenCalledWith('/work/shop');
    expect(openNewSession).toHaveBeenCalledOnce();
    const request = useStartUnder.getState().request!;
    expect(request.prompt.startsWith('> Ship the plugin loader.\n\nFrom ')).toBe(true);
    expect(request.parent).toEqual({ sessionId: 's1', label: 'Session s1' });
    // Only a request for New session: it takes it once, and nothing else was asked of anyone.
    expect(useStartUnder.getState().take()).toBe(request);
    expect(useStartUnder.getState().take()).toBeNull();
    expect(toast).not.toHaveBeenCalled();
  });

  it('opens the picker for a quick question and a companion’s chat', () => {
    summary('q1', '/home/me/questions/q1');
    startFromSelection('Which port?', { kind: 'session', sessionId: 'q1' });
    expect(startIn).toHaveBeenLastCalledWith(null);
    expect(useStartUnder.getState().request?.root).toBeNull();
    summary('c1', '/home/me/companions/nova');
    startFromSelection('Look at the PR.', { kind: 'session', sessionId: 'c1' });
    expect(useStartUnder.getState().request?.prompt).toContain('From your chat with Nova');
    expect(startIn).toHaveBeenLastCalledWith(null);
  });

  it('says so when a long selection goes in as Pasted text', () => {
    summary('s1', '/work/shop');
    startFromSelection('x\n'.repeat(60), { kind: 'session', sessionId: 's1' });
    expect(useStartUnder.getState().request?.long).toBe(true);
    expect(toast).toHaveBeenCalledWith('The selection is long, so it is in the message as Pasted text.');
  });

  it('says so and changes nothing when the box has no room for its text or link', () => {
    summary('s1', '/work/shop');
    const files = (count: number) => Array.from({ length: count }, (_, i) => ({ kind: 'file' as const, path: `/work/shop/${i}.ts`, directory: false }));
    useDrafts.getState().addContext(newDraftKey('/work/shop'), files(99));
    // Room for the link, not for the pasted text too.
    startFromSelection('x\n'.repeat(60), { kind: 'session', sessionId: 's1' });
    expect(toast).toHaveBeenCalledExactlyOnceWith('New session’s message box holds up to 100 items. Remove one, then try again.', { tone: 'error' });
    expect(useStartUnder.getState().request).toBeNull();
    expect(openNewSession).not.toHaveBeenCalled();
    startFromSelection('Ship it.', { kind: 'session', sessionId: 's1' });
    expect(openNewSession).toHaveBeenCalledOnce();
  });

  it('has room in a full box when something goes with the text it replaces', () => {
    summary('s1', '/work/shop');
    const key = newDraftKey('/work/shop');
    const files = Array.from({ length: 99 }, (_, i) => ({ kind: 'file' as const, path: `/work/shop/${i}.ts`, directory: false }));
    useDrafts.getState().addContext(key, [...files, { kind: 'text', source: 'paste', label: 'Pasted text', text: 'old' }]);
    useDrafts.getState().setDraft(key, { text: `fix ${padTag('@Pasted text')} `, attachments: [] });
    startFromSelection('Ship it.', { kind: 'session', sessionId: 's1' });
    expect(toast).not.toHaveBeenCalled();
    expect(openNewSession).toHaveBeenCalledOnce();
  });

  it('from a pop-out, asks the main window to do it', () => {
    popout.session = 's1';
    startFromSelection('Ship it.', { kind: 'terminal', sessionId: 's1' });
    expect(showInMain).toHaveBeenCalledWith({ kind: 'new-session-from', text: 'Ship it.', origin: { kind: 'terminal', sessionId: 's1' } });
    expect(startIn).not.toHaveBeenCalled();
    expect(useStartUnder.getState().request).toBeNull();
  });
});
