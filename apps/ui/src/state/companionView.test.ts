import { describe, expect, it } from 'vitest';
import { chatLine, companionWorld, entered, escapeLeaves, startedByLine, viewHeaderMode, inCompanionWorld, left, listStaysInView, mainStaysInView, NO_COMPANION_VIEW, type EscapeContext, type ViewBefore, escapeAction } from './companionView.ts';
import { emptyHistory, record } from './navHistory.ts';
import { leaf } from './tiling.ts';

const nova = { sessionId: 'nova-chat', started: [{ sessionId: 'docs', title: 'Docs: new pages', projectRoot: '/p/docs', startedAt: 1, kind: 'worker' as const, lane: 0 }] };
const before: ViewBefore = { view: 'upcoming', layout: leaf('other'), selectedId: 'other', list: 'upcoming', panel: 'closed' };

describe('entering and leaving', () => {
  it('remembers what was on screen and puts it back on leaving', () => {
    const on = entered(NO_COMPANION_VIEW, 'nova', before);
    expect(on).toEqual({ id: 'nova', before });
    expect(left(on, true)).toEqual({ next: NO_COMPANION_VIEW, restore: before });
  });

  it('puts nothing back when you leave by opening something else', () => {
    expect(left(entered(NO_COMPANION_VIEW, 'nova', before), false).restore).toBeNull();
  });

  it('leaving while off does nothing', () => {
    expect(left(NO_COMPANION_VIEW, true)).toEqual({ next: NO_COMPANION_VIEW, restore: null });
  });

  it('switching to another companion keeps what was there before the first one', () => {
    const nova = entered(NO_COMPANION_VIEW, 'nova', before);
    const chat: ViewBefore = { view: 'session', layout: null, selectedId: 'nova-chat', list: 'companion', panel: 'open' };
    const juno = entered(nova, 'juno', chat);
    expect(juno.id).toBe('juno');
    expect(left(juno, true).restore).toEqual(before);
  });
});

describe("a companion's world", () => {
  it('is its own chat and the sessions it started', () => {
    expect([...companionWorld(nova)].sort()).toEqual(['docs', 'nova-chat']);
    expect(inCompanionWorld(nova, 'docs')).toBe(true);
    expect(inCompanionWorld(nova, 'else')).toBe(false);
    expect(inCompanionWorld(nova, null)).toBe(false);
    expect([...companionWorld({ sessionId: null, started: [] })]).toEqual([]);
  });

  it('keeps the view while the panes show only its world, or Settings is over it', () => {
    expect(mainStaysInView(nova, { view: 'session', paneIds: ['nova-chat'] })).toBe(true);
    expect(mainStaysInView(nova, { view: 'session', paneIds: ['docs'] })).toBe(true);
    expect(mainStaysInView(nova, { view: 'settings', paneIds: ['nova-chat'] })).toBe(true);
  });

  it('leaves when a session outside it opens, or Home, or another view', () => {
    expect(mainStaysInView(nova, { view: 'session', paneIds: ['else'] })).toBe(false);
    expect(mainStaysInView(nova, { view: 'session', paneIds: ['docs', 'else'] })).toBe(false);
    expect(mainStaysInView(nova, { view: 'session', paneIds: [] })).toBe(false);
    expect(mainStaysInView(nova, { view: 'upcoming', paneIds: ['nova-chat'] })).toBe(false);
    expect(mainStaysInView(nova, { view: 'new', paneIds: ['nova-chat'] })).toBe(false);
  });

  it('keeps the view while the panel shows its world or Settings', () => {
    expect(listStaysInView('companion')).toBe(true);
    expect(listStaysInView('settings')).toBe(true);
    expect(listStaysInView('sessions')).toBe(false);
    expect(listStaysInView('upcoming')).toBe(false);
  });
});

describe('Esc', () => {
  const esc = (over: Partial<EscapeContext> = {}): EscapeContext => ({ key: 'Escape', defaultPrevented: false, overlayOpen: false, findOpen: false, target: 'other', composerEmpty: true, ...over });

  it('leaves when nothing else uses it', () => {
    expect(escapeLeaves(esc())).toBe(true);
    expect(escapeLeaves(esc({ target: 'composer', composerEmpty: true }))).toBe(true);
  });

  it('defers to menus, dialogs, popups, the find bar and fields', () => {
    expect(escapeLeaves(esc({ key: 'Enter' }))).toBe(false);
    expect(escapeLeaves(esc({ defaultPrevented: true }))).toBe(false);
    expect(escapeLeaves(esc({ overlayOpen: true }))).toBe(false);
    expect(escapeLeaves(esc({ findOpen: true }))).toBe(false);
    expect(escapeLeaves(esc({ target: 'field' }))).toBe(false);
    expect(escapeLeaves(esc({ target: 'composer', composerEmpty: false }))).toBe(false);
  });
});

describe('back and forward', () => {
  it('entering and leaving the view on the same chat are steps of their own', () => {
    const layout = leaf('nova-chat');
    let history = record(emptyHistory, { view: 'session', layout, active: 'nova-chat' }, 1_000);
    history = record(history, { view: 'session', layout, active: 'nova-chat', companion: 'nova' }, 5_000);
    expect(history.entries).toHaveLength(2);
    history = record(history, { view: 'session', layout, active: 'nova-chat' }, 9_000);
    expect(history.entries).toHaveLength(3);
  });

  it('moving between its chat and its sessions inside the view is a step too', () => {
    let history = record(emptyHistory, { view: 'session', layout: leaf('nova-chat'), active: 'nova-chat', companion: 'nova' }, 1_000);
    history = record(history, { view: 'session', layout: leaf('docs'), active: 'docs', companion: 'nova' }, 5_000);
    expect(history.entries.map((e) => (e.view === 'session' ? e.active : null))).toEqual(['nova-chat', 'docs']);
  });
});

describe('the headers in the view', () => {
  it("gives its chat the slim header, its sessions the breadcrumb, and others the usual one", () => {
    expect(viewHeaderMode(nova, 'nova-chat')).toBe('chat');
    expect(viewHeaderMode(nova, 'docs')).toBe('inside');
    expect(viewHeaderMode(nova, 'else')).toBeNull();
    expect(viewHeaderMode(null, 'nova-chat')).toBeNull();
  });

  it('ends a session\'s line with who started it, and whether it reports back', () => {
    expect(startedByLine('Nova', true)).toBe('Started by Nova, reports back');
    expect(startedByLine('Nova', false)).toBe('Started by Nova');
  });

  it("says the chat's agent, profile and reach", () => {
    expect(chatLine('Claude Code', 'Personal', '3 projects')).toBe('Claude Code · Personal · its notes and 3 projects');
    expect(chatLine('Claude Code', null, 'All projects')).toBe('Claude Code · its notes and all projects');
    expect(chatLine('Claude Code', null, 'No projects')).toBe('Claude Code · its notes');
  });
});

describe('Esc with a job’s thread open', () => {
  const base = { key: 'Escape', defaultPrevented: false, overlayOpen: false, findOpen: false, target: 'other' as const, composerEmpty: true };
  it('closes the thread first, then leaves the view', () => {
    expect(escapeAction({ ...base, threadOpen: true })).toBe('close-thread');
    expect(escapeAction({ ...base, threadOpen: false })).toBe('leave');
  });

  it('closes it from an empty message box, never from one with text or another field, a menu or the find bar', () => {
    expect(escapeAction({ ...base, threadOpen: true, target: 'composer', composerEmpty: true })).toBe('close-thread');
    expect(escapeAction({ ...base, threadOpen: true, target: 'composer', composerEmpty: false })).toBeNull();
    expect(escapeAction({ ...base, threadOpen: true, target: 'field' })).toBeNull();
    expect(escapeAction({ ...base, threadOpen: true, overlayOpen: true })).toBeNull();
    expect(escapeAction({ ...base, threadOpen: true, findOpen: true })).toBeNull();
    expect(escapeAction({ ...base, threadOpen: true, key: 'Enter' })).toBeNull();
  });
});
