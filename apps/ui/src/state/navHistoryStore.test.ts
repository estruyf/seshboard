import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ProjectInfo, SessionSummary } from '@seshboard/protocol/client';
import type { RightTab } from '../components/ask/askWidth.ts';
import { emptyHistory } from './navHistory.ts';

// The panels' stores read the window's width and preferences when they load.
vi.stubGlobal('window', { addEventListener: () => {}, innerWidth: 1600, innerHeight: 1000 });
const { canGoInHistory, goInHistory, goToPlace, pressSideButton, startRecording, useNavHistory } = await import('./navHistoryStore.ts');
const { settingsOrigin } = await import('./navHistory.ts');
const { openChanges, useChangesPanel } = await import('./changesPanelStore.ts');
const { useFilesPanel } = await import('./filesPanelStore.ts');
const { frontTab, frontKept, setViewTabs, useRightPanel } = await import('./rightPanelStore.ts');
const { panelsOf, showPanels } = await import('./navPanels.ts');
const { useDrafts } = await import('./draftsStore.ts');
const { useComputers } = await import('./computersStore.ts');
const { remoteRowId } = await import('./remoteSelection.ts');
const { useWhy } = await import('./whyStore.ts');
const { useCompanionThread } = await import('./companionThreadStore.ts');
const { useCanvasPanels } = await import('./canvasPanelStore.ts');
const { useBrowserPopouts, usePopouts } = await import('./popoutsStore.ts');
const { useWebPreview } = await import('./webPreviewStore.ts');
const { usePreferences } = await import('./preferencesStore.ts');
const { useTerminals } = await import('./terminalsStore.ts');
const { openProject, useProjectPage } = await import('./projectPageStore.ts');
const { useProjects } = await import('./projectsStore.ts');
const { useSessions } = await import('./sessionsStore.ts');
const { openUsage, useUsageView } = await import('./usageViewStore.ts');

// Nothing has the focus. Not before the imports: the preferences' store styles the page when there is one.
vi.stubGlobal('document', { activeElement: null });

// The engine connection needs the preload's window.seshboard; these tests only move between views.
vi.mock('../engine/useEngine.ts', () => ({ useEngineConnection: () => ({ status: 'connecting' }) }));

/** Fake timers, an hour after the last test's: what a test did just now must not count as just now in the next. */
let hour = Date.now();
function fakeClock(): void {
  vi.useFakeTimers();
  vi.setSystemTime((hour += 3_600_000));
}

describe('goInHistory', () => {
  beforeEach(() => useSessions.setState({ view: 'session', layout: null, paneIds: [], selectedId: null }));
  afterEach(() => {
    vi.useRealTimers();
    useNavHistory.setState({ history: emptyHistory });
  });

  it('goes from a project back to the Settings page that opened it, and forward again', () => {
    fakeClock();
    useProjects.setState({ projects: new Map([['/p', { root: '/p' } as ProjectInfo]]) });
    const stop = startRecording();
    vi.advanceTimersByTime(1000);
    useSessions.getState().openSettings('memory');
    vi.advanceTimersByTime(1000);
    openProject('/p', 'memory');
    vi.advanceTimersByTime(1000);

    goInHistory(-1);
    expect(useSessions.getState()).toMatchObject({ view: 'settings', settingsSection: 'memory' });
    goInHistory(1);
    expect(useSessions.getState().view).toBe('project');
    expect(useProjectPage.getState()).toMatchObject({ root: '/p', tab: 'memory' });
    // Going back and forward added nothing.
    expect(useNavHistory.getState().history.entries).toHaveLength(3);
    stop();
  });

  it('comes back to the Usage view of the same profile', () => {
    fakeClock();
    const stop = startRecording();
    vi.advanceTimersByTime(1000);
    openUsage('work');
    vi.advanceTimersByTime(1000);
    useSessions.getState().goHome();
    vi.advanceTimersByTime(1000);

    goInHistory(-1);
    expect(useSessions.getState().view).toBe('usage');
    expect(useUsageView.getState().profileId).toBe('work');
    stop();
  });

  it('brings back the panes that were open, leaving out sessions that are gone', () => {
    fakeClock();
    const summary = (id: string) => [id, { id } as SessionSummary] as const;
    useSessions.setState({ sessions: new Map([summary('a'), summary('b'), summary('c')]), live: new Map() });
    const stop = startRecording();
    vi.advanceTimersByTime(1000);
    useSessions.getState().select('a');
    useSessions.getState().openBeside('b');
    useSessions.getState().openBeside('c');
    useSessions.getState().focusPane('b');
    vi.advanceTimersByTime(1000);
    openUsage(null);
    vi.advanceTimersByTime(1000);
    useSessions.setState({ sessions: new Map([summary('a'), summary('c')]) });

    goInHistory(-1);
    const state = useSessions.getState();
    expect(state.view).toBe('session');
    expect(state.paneIds).toEqual(['a', 'c']);
    // The active pane's session is gone, so another pane is.
    expect(state.selectedId).toBe('a');
    stop();
    useSessions.setState({ sessions: new Map() });
  });

  it('opens and closes the panels of a session as they were, also after leaving it', () => {
    fakeClock();
    useSessions.setState({ sessions: new Map([['a', { id: 'a' } as SessionSummary]]), live: new Map() });
    const stop = startRecording();
    const wait = () => vi.advanceTimersByTime(1000);
    const shown = () => ({ view: useSessions.getState().view, changes: useChangesPanel.getState().open.has('a'), files: useFilesPanel.getState().get('a').open, terminal: useTerminals.getState().openFor.has('a') });
    wait();
    useSessions.getState().select('a');
    wait();
    openChanges('a');
    wait();
    useFilesPanel.getState().setOpen('a', true);
    wait();
    useTerminals.getState().togglePanel('a', true);
    wait();
    openUsage(null);
    wait();
    // Closed out of sight: Back shows the session as you left it.
    useFilesPanel.getState().setOpen('a', false);

    goInHistory(-1);
    expect(shown()).toEqual({ view: 'session', changes: true, files: true, terminal: true });
    expect(frontTab('a')).toBe('files');
    goInHistory(-1);
    expect(shown()).toEqual({ view: 'session', changes: true, files: true, terminal: false });
    goInHistory(-1);
    expect(shown()).toEqual({ view: 'session', changes: true, files: false, terminal: false });
    expect(frontTab('a')).toBe('changes');
    goInHistory(-1);
    expect(shown()).toEqual({ view: 'session', changes: false, files: false, terminal: false });
    goInHistory(1);
    expect(shown()).toEqual({ view: 'session', changes: true, files: false, terminal: false });
    // Home, the session, its three panels and Usage: stepping added nothing.
    expect(useNavHistory.getState().history.entries).toHaveLength(6);
    stop();
    useSessions.setState({ sessions: new Map() });
  });

  it('goes from a project back to the Settings page it was opened from, over its other tabs', () => {
    fakeClock();
    useProjects.setState({ projects: new Map([['/p', { root: '/p' } as ProjectInfo]]) });
    const stop = startRecording();
    vi.advanceTimersByTime(1000);
    useSessions.getState().openSettings('memory');
    vi.advanceTimersByTime(1000);
    openProject('/p', 'memory');
    vi.advanceTimersByTime(1000);
    useProjectPage.getState().setTab('sessions');

    goToPlace(settingsOrigin(useNavHistory.getState().history, '/p')!);
    expect(useSessions.getState()).toMatchObject({ view: 'settings', settingsSection: 'memory' });
    stop();
  });

  it('skips a project that is gone', () => {
    fakeClock();
    useProjects.setState({ projects: new Map([['/gone', { root: '/gone' } as ProjectInfo]]) });
    const stop = startRecording();
    vi.advanceTimersByTime(1000);
    openProject('/gone');
    vi.advanceTimersByTime(1000);
    useSessions.getState().openSettings('general');
    vi.advanceTimersByTime(1000);
    useProjects.setState({ projects: new Map() });

    goInHistory(-1);
    expect(useSessions.getState().view).toBe('session');
    stop();
  });
});

/** Local sessions `ids` in the list, recorded from Home, with a second between steps; returns the helpers and what stops it. */
function recording(...ids: string[]) {
  fakeClock();
  useSessions.setState({ view: 'session', layout: null, paneIds: [], selectedId: null, sessions: new Map(ids.map((id) => [id, { id } as SessionSummary])), live: new Map() });
  for (const id of ids) showPanels(id, { open: [], front: null });
  vi.advanceTimersByTime(1000);
  const stop = startRecording();
  // Also when the test fails: the next one records its own.
  onTestFinished(stop);
  vi.advanceTimersByTime(1000);
  return {
    /** Does it, and stays there long enough to make it a step. */
    go(act: () => void) {
      act();
      vi.advanceTimersByTime(1000);
    },
    back() {
      goInHistory(-1);
      vi.advanceTimersByTime(1000);
    },
    forward() {
      goInHistory(1);
      vi.advanceTimersByTime(1000);
    },
    index: () => useNavHistory.getState().history.index,
    stop() {
      stop();
      useSessions.setState({ sessions: new Map() });
    },
  };
}

describe('the panels in back and forward', () => {
  beforeEach(() => {
    usePreferences.setState((s) => ({ prefs: { ...s.prefs, browserEnabled: true } }));
    useTerminals.setState({ dock: 'right' });
    useBrowserPopouts.setState({ tabs: new Map() });
    usePopouts.getState().setIds([]);
  });
  afterEach(() => {
    vi.useRealTimers();
    useNavHistory.setState({ history: emptyHistory });
  });

  const TABS: RightTab[] = ['files', 'changes', 'ask', 'agents', 'commands', 'access', 'note', 'web', 'terminal', 'canvas:board'];
  it.each(TABS)('opens %s in front of another panel, records it as a step, and closes it again', (tab) => {
    const other: RightTab = tab === 'changes' ? 'note' : 'changes';
    const r = recording('a');
    r.go(() => useSessions.getState().select('a'));
    r.go(() => showPanels('a', { open: [other], front: other }));
    const steps = r.index();
    const windowTab = useRightPanel.getState().tab;
    r.go(() => showPanels('a', { open: [other, tab], front: tab }));
    expect(panelsOf('a')).toMatchObject({ front: tab });
    expect([...panelsOf('a').open].sort()).toEqual([other, tab].sort());
    expect(r.index()).toBe(steps + 1);
    r.back();
    expect(panelsOf('a')).toEqual({ open: [other], front: other });
    goInHistory(1);
    expect(panelsOf('a').front).toBe(tab);
    // The window's default tab is only the user's pick; opening Files, Ask or the browser picks one too.
    if (!['files', 'ask', 'web'].includes(tab)) expect(useRightPanel.getState().tab).toBe(windowTab);
    r.stop();
  });

  it('brings Ask back without taking the keyboard', async () => {
    const { useAsk } = await import('./askStore.ts');
    const focus = useAsk.getState().focus;
    showPanels('a', { open: ['ask'], front: 'ask' });
    expect(useAsk.getState().focus).toBe(focus);
  });

  it('makes another tab in front a step', () => {
    const r = recording('a');
    r.go(() => useSessions.getState().select('a'));
    r.go(() => showPanels('a', { open: ['files', 'changes'], front: 'files' }));
    const steps = r.index();
    r.go(() => useRightPanel.getState().setTab('a', 'changes'));
    expect(r.index()).toBe(steps + 1);
    r.back();
    expect(frontTab('a')).toBe('files');
    r.stop();
  });

  it('puts back the panels of every pane', () => {
    const r = recording('a', 'b');
    r.go(() => useSessions.setState({ view: 'session', layout: { direction: 'row', children: [{ id: 'a' }, { id: 'b' }], sizes: [0.5, 0.5] }, paneIds: ['a', 'b'], selectedId: 'a' }));
    r.go(() => (openChanges('a'), useFilesPanel.getState().setOpen('b', true)));
    r.go(() => openUsage(null));
    showPanels('a', { open: [], front: null });
    showPanels('b', { open: [], front: null });
    r.back();
    expect([panelsOf('a').open, panelsOf('b').open]).toEqual([['changes'], ['files']]);
    r.stop();
  });

  it('never has the terminal in front on the right while it is docked below', () => {
    showPanels('a', { open: ['changes', 'terminal'], front: 'terminal' });
    expect(panelsOf('a').front).toBe('terminal');
    useTerminals.setState({ dock: 'bottom' });
    expect(panelsOf('a')).toEqual({ open: ['changes', 'terminal'], front: 'changes' });
  });

  it('shows the change when a terminal fills the view', () => {
    useTerminals.setState({ dock: 'bottom' });
    showPanels('a', { open: ['terminal'], front: null });
    useTerminals.getState().setMaximized('a', true);
    showPanels('a', { open: ['terminal'], front: null });
    expect(useTerminals.getState().maximizedFor.has('a')).toBe(true);
    showPanels('a', { open: ['files', 'terminal'], front: 'files' });
    expect(useTerminals.getState().maximizedFor.has('a')).toBe(false);
  });

  it('brings back the page of a browser closed with its ×', () => {
    showPanels('a', { open: [], front: null });
    useWebPreview.getState().open('a', 'http://localhost:3000/');
    useWebPreview.getState().close('a');
    showPanels('a', { open: ['web'], front: 'web' });
    expect(useWebPreview.getState().tabs.filter((t) => t.owner === 'a').map((t) => t.url)).toEqual(['http://localhost:3000/']);
  });

  // An entry that can't come back as it was must not hold Back there, nor take away what is ahead.
  it.each([
    ['the browser moved to its own window', (id: string) => useWebPreview.getState().open(id), (id: string) => (useWebPreview.getState().hide(id), useBrowserPopouts.setState({ tabs: new Map([[id, 1]]) as never }))],
    ['the terminal docked elsewhere', (id: string) => useTerminals.getState().togglePanel(id, true), () => useTerminals.setState({ dock: 'bottom' })],
    ['a canvas closed that was opened first', (id: string) => (useCanvasPanels.getState().setOpen(id, 'x', true), useCanvasPanels.getState().setOpen(id, 'y', true)), (id: string) => useCanvasPanels.getState().setOpen(id, 'x', false)],
  ])('goes on back past %s, and forward again', (_what, open, change) => {
    const r = recording('a');
    r.go(() => useSessions.getState().select('a'));
    r.go(() => open('a'));
    r.go(() => openUsage(null));
    r.go(() => useSessions.getState().select('a'));
    r.go(() => change('a'));
    let last = r.index();
    while (last > 0) {
      r.back();
      expect(r.index()).toBeLessThan(last);
      last = r.index();
    }
    expect(useSessions.getState().selectedId).toBeNull();
    goInHistory(1);
    expect(useSessions.getState().selectedId).toBe('a');
    r.stop();
  });

  it('skips a step that would change nothing: the browser is in a window of its own', () => {
    const r = recording('a');
    r.go(() => useSessions.getState().select('a'));
    r.go(() => useWebPreview.getState().open('a'));
    r.go(() => (useWebPreview.getState().hide('a'), useBrowserPopouts.setState({ tabs: new Map([['a', 1]]) as never })));
    r.back();
    // Past the step with the browser and the same session without a panel, to Home.
    expect(useSessions.getState().selectedId).toBeNull();
    r.stop();
  });

  it('keeps what is ahead when the view opens a panel by itself as it comes back, and not later', () => {
    const r = recording('a');
    r.go(() => useSessions.getState().select('a'));
    r.go(() => openUsage(null));
    goInHistory(-1);
    vi.advanceTimersByTime(100);
    useCanvasPanels.getState().setOpen('a', 'board', true);
    vi.advanceTimersByTime(1000);
    expect(useNavHistory.getState().history.entries.map((e) => e.view)).toEqual(['session', 'session', 'usage']);
    openChanges('a');
    expect(useNavHistory.getState().history.entries.map((e) => e.view)).toEqual(['session', 'session', 'session']);
    r.stop();
  });

  it('records another session opened just after Back', () => {
    const r = recording('a', 'b');
    r.go(() => useSessions.getState().select('a'));
    r.go(() => openUsage(null));
    goInHistory(-1);
    useSessions.getState().select('b');
    expect(useNavHistory.getState().history.index).toBe(2);
    r.stop();
  });

  it('keeps a panel that opened in the session while it was out of sight', () => {
    const r = recording('a', 'b');
    r.go(() => useSessions.getState().select('a'));
    r.go(() => useSessions.getState().select('b'));
    useCanvasPanels.getState().setOpen('a', 'board', true);
    r.back();
    expect(panelsOf('a')).toEqual({ open: ['canvas:board'], front: 'canvas:board' });
    r.stop();
  });

  it('closes a panel that forward opened again', () => {
    const r = recording('a');
    r.go(() => useSessions.getState().select('a'));
    r.go(() => useFilesPanel.getState().setOpen('a', true));
    r.back();
    // Any change of the stores notes what is on screen.
    useSessions.setState({});
    r.forward();
    expect(panelsOf('a').open).toEqual(['files']);
    r.back();
    expect(panelsOf('a').open).toEqual([]);
    r.stop();
  });

  it('goes past a session in a window of its own, and shows it again once that closes', () => {
    const r = recording('a', 'b');
    r.go(() => useSessions.getState().select('a'));
    r.go(() => openUsage(null));
    // As `usePopoutsSync` does it.
    r.go(() => (usePopouts.getState().setIds(['a']), useSessions.getState().closeSessions(['a'])));
    r.back();
    expect(useSessions.getState()).toMatchObject({ view: 'session', layout: null, selectedId: null });
    usePopouts.getState().setIds([]);
    r.forward();
    expect(useSessions.getState()).toMatchObject({ view: 'session', selectedId: 'a' });
    r.stop();
  });

  it('keeps a split whole while one of its sessions has a window of its own', () => {
    const r = recording('a', 'b');
    r.go(() => useSessions.setState({ view: 'session', layout: { direction: 'row', children: [{ id: 'a' }, { id: 'b' }], sizes: [0.5, 0.5] }, paneIds: ['a', 'b'], selectedId: 'a' }));
    r.go(() => (usePopouts.getState().setIds(['a']), useSessions.getState().closeSessions(['a'])));
    r.go(() => openUsage(null));
    r.back();
    expect(useSessions.getState()).toMatchObject({ view: 'session', paneIds: ['b'] });
    r.back();
    expect(useSessions.getState()).toMatchObject({ view: 'session', layout: null });
    usePopouts.getState().setIds([]);
    r.forward();
    expect(useSessions.getState()).toMatchObject({ paneIds: ['a', 'b'], selectedId: 'a' });
    r.stop();
  });

  it('has nowhere to go when only what is on screen is left', () => {
    const r = recording('a', 'b');
    r.go(() => useSessions.getState().select('b'));
    r.go(() => useSessions.getState().select('a'));
    r.go(() => useSessions.getState().select('b'));
    useNavHistory.setState(({ history }) => ({ history: { ...history, entries: history.entries.slice(1), index: 2 } }));
    const { history } = useNavHistory.getState();
    usePopouts.getState().setIds(['a']);
    expect(canGoInHistory(history, -1)).toBe(false);
    r.back();
    expect(useNavHistory.getState().history).toBe(history);
    usePopouts.getState().setIds([]);
    r.back();
    expect(useSessions.getState().selectedId).toBe('a');
    r.stop();
  });

  it('keeps a stop it went past because it was on screen already', () => {
    const r = recording('a', 'b');
    const shown = () => (useSessions.getState().view === 'usage' ? 'usage' : useSessions.getState().selectedId);
    r.go(() => openUsage(null));
    for (const id of ['b', 'a', 'b']) r.go(() => useSessions.getState().select(id));
    usePopouts.getState().setIds(['a']);
    r.back();
    expect(shown()).toBe('usage');
    usePopouts.getState().setIds([]);
    const forward = [1, 2, 3].map(() => (r.forward(), shown()));
    expect(forward).toEqual(['b', 'a', 'b']);
    r.stop();
  });

  it('goes past a session that was deleted', () => {
    const r = recording('a', 'b');
    r.go(() => useSessions.getState().select('a'));
    r.go(() => useSessions.getState().select('b'));
    useSessions.setState({ sessions: new Map([['b', { id: 'b' } as SessionSummary]]) });
    r.go(() => openUsage(null));
    r.back();
    const { history } = useNavHistory.getState();
    r.back();
    expect(useNavHistory.getState().history.index).toBe(history.index - 2);
    r.stop();
  });

  it('gives a companion’s thread to no other pane once its chat is gone', () => {
    const r = recording('a', 'b');
    r.go(() => useSessions.setState({ view: 'session', layout: { direction: 'row', children: [{ id: 'a' }, { id: 'b' }], sizes: [0.5, 0.5] }, paneIds: ['a', 'b'], selectedId: 'a' }));
    r.go(() => useCompanionThread.getState().setThread('a', 'job'));
    r.go(() => openUsage(null));
    useSessions.setState({ sessions: new Map([['b', { id: 'b' } as SessionSummary]]) });
    r.back();
    expect(useSessions.getState()).toMatchObject({ paneIds: ['b'], selectedId: 'b' });
    expect(useCompanionThread.getState().open).toEqual({ a: 'job' });
    useCompanionThread.getState().setThread('a', null);
    r.stop();
  });

  it('leaves a press of the button to a dialog or menu that is open', () => {
    const r = recording('a');
    r.go(() => useSessions.getState().select('a'));
    const at = r.index();
    vi.stubGlobal('document', { querySelector: () => ({}) });
    pressSideButton(-1);
    expect(r.index()).toBe(at);
    vi.stubGlobal('document', { querySelector: () => null });
    pressSideButton(-1);
    expect(r.index()).toBe(at - 1);
    r.stop();
  });

  it('gives the message box the keys when a step closes the panel you were typing in', () => {
    const r = recording('a', 'b');
    const body = { matches: () => false };
    const field = { matches: (selector: string) => selector.includes('textarea') };
    const button = { matches: () => false };
    /** Back with the focus on `from`, which is on `to` once the panels are drawn: the message box asked to take it. */
    const press = (from: object, to: object) => {
      const page = { activeElement: from, body };
      vi.stubGlobal('document', page);
      let drawn = () => {};
      vi.stubGlobal('requestAnimationFrame', (then: () => void) => (drawn = then));
      useDrafts.getState().clearFocus();
      r.back();
      page.activeElement = to;
      drawn();
      return useDrafts.getState().focus?.key ?? null;
    };
    r.go(() => useSessions.getState().select('b'));
    r.go(() => useSessions.getState().select('a'));
    r.go(() => useFilesPanel.getState().setOpen('a', true));
    r.go(() => openChanges('a'));
    expect(press(field, body)).toBe('a');
    expect(press(button, body)).toBeNull();
    r.forward();
    // Still in a field: it keeps the keys.
    expect(press(field, field)).toBeNull();
    // Another session: it opens as it does from the sidebar.
    expect(press(field, body)).toBeNull();
    expect(useSessions.getState().selectedId).toBe('b');
    // Another view: the session's box isn't there.
    r.go(() => useSessions.getState().select('a'));
    r.go(() => openUsage(null));
    r.go(() => useSessions.setState({ view: 'session' }));
    expect(press(field, body)).toBeNull();
    expect(useSessions.getState()).toMatchObject({ view: 'usage', selectedId: 'a' });
    vi.stubGlobal('document', { activeElement: null });
    r.stop();
  });

  it('asks the message box of a session on another computer by its own name', () => {
    const r = recording();
    const row = remoteRowId({ computerId: 'c', sessionId: 's' });
    useComputers.setState({ status: { computers: [{ id: 'c' }] }, lists: new Map([['c', { sessions: [{ id: 's' }] }]]) } as never);
    r.go(() => useSessions.setState({ view: 'session', layout: { id: row }, paneIds: [row], selectedId: row }));
    r.go(() => openChanges(row));
    const body = {};
    vi.stubGlobal('document', { activeElement: { matches: () => true }, body });
    vi.stubGlobal('requestAnimationFrame', (then: () => void) => {
      vi.stubGlobal('document', { activeElement: body, body });
      then();
    });
    r.back();
    expect(useDrafts.getState().focus?.key).toBe('c:session:s');
    useDrafts.getState().clearFocus();
    useComputers.setState({ status: null, lists: new Map() });
    vi.stubGlobal('document', { activeElement: null });
    r.stop();
  });

  it('closes Why is Claude asking? over a panel it changes, and leaves another session’s', () => {
    const r = recording('a');
    r.go(() => useSessions.getState().select('a'));
    r.go(() => openChanges('a'));
    useWhy.getState().toggle('a', 'request');
    r.back();
    expect(useWhy.getState().open).toBeNull();
    useWhy.getState().toggle('other', 'request');
    r.forward();
    expect(useWhy.getState().open?.sessionId).toBe('other');
    useWhy.getState().close();
    r.stop();
  });

  it('brings a mod’s pane back in front, and skips no panel around it', () => {
    const r = recording('a');
    const front = (tab: RightTab) => r.go(() => useRightPanel.getState().setTab('a', tab));
    r.go(() => useSessions.getState().select('a'));
    r.go(() => showPanels('a', { open: ['files', 'changes'], front: 'files' }));
    front('mod:pane');
    front('changes');
    r.go(() => openUsage(null));
    r.back();
    expect(frontTab('a')).toBe('changes');
    r.back();
    expect(frontTab('a')).toBe('mod:pane');
    r.back();
    expect(panelsOf('a')).toEqual({ open: ['files', 'changes'], front: 'files' });
    r.forward();
    r.forward();
    expect(frontTab('a')).toBe('changes');
    r.stop();
  });

  it('goes past a mod’s pane that closed since', () => {
    const r = recording('a');
    const front = (tab: RightTab) => r.go(() => useRightPanel.getState().setTab('a', tab));
    r.go(() => useSessions.getState().select('a'));
    r.go(() => setViewTabs('a', ['mod:pane']));
    r.go(() => showPanels('a', { open: ['files', 'changes'], front: 'changes' }));
    front('mod:pane');
    expect(panelsOf('a').front).toBe('mod:pane');
    r.go(() => setViewTabs('a', []));
    expect(panelsOf('a').front).toBe('files');
    // One press: not the closed pane, but Changes before it.
    r.back();
    expect(panelsOf('a').front).toBe('changes');
    r.back();
    expect(panelsOf('a').open).toEqual([]);
    setViewTabs('a', null);
    r.stop();
  });

  it('takes no mod’s pane picked in another session for this one’s', () => {
    const r = recording('a', 'b');
    r.go(() => useRightPanel.getState().setTab('b', 'mod:pane'));
    useRightPanel.setState({ tabs: new Map() });
    // Opens it without picking its tab.
    useChangesPanel.getState().set('a', true);
    expect(panelsOf('a').front).toBe('changes');
    useChangesPanel.getState().set('a', false);
    r.stop();
  });

  it('holds the front against a terminal that opens with it, for a moment and only there', () => {
    fakeClock();
    showPanels('a', { open: ['changes'], front: 'changes' });
    expect(frontKept('a')).toBe(false);
    showPanels('a', { open: ['changes', 'terminal'], front: 'changes' });
    expect([frontKept('a'), frontKept('b')]).toEqual([true, false]);
    vi.advanceTimersByTime(1000);
    expect(frontKept('a')).toBe(false);
    // Already open but maximized: it comes back to the right too.
    useRightPanel.getState().setTab('a', 'terminal');
    useTerminals.getState().setMaximized('a', true);
    showPanels('a', { open: ['changes', 'terminal'], front: 'changes' });
    expect(frontKept('a')).toBe(true);
  });
});
