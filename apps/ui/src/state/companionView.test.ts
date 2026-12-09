import { describe, expect, it } from 'vitest';
import { chatLine, chatTopParts, companionBoxPlaceholder, quietMeta, threadLine, companionWorld, entered, escapeLeaves, escapeStep, threadStays, withJob, startedByLine, viewHeaderMode, inCompanionWorld, left, listStaysInView, mainStaysInView, NO_COMPANION_VIEW, type EscapeContext, type ViewBefore } from './companionView.ts';
import { emptyHistory, record } from './navHistory.ts';
import { leaf } from './tiling.ts';

const nova = { sessionId: 'nova-chat', started: [{ sessionId: 'docs', title: 'Docs: new pages', projectRoot: '/p/docs', startedAt: 1, kind: 'worker' as const }] };
const before: ViewBefore = { view: 'upcoming', layout: leaf('other'), selectedId: 'other', list: 'upcoming', panel: 'closed' };

describe('entering and leaving', () => {
  it('remembers what was on screen and puts it back on leaving', () => {
    const on = entered(NO_COMPANION_VIEW, 'nova', before);
    expect(on).toEqual({ id: 'nova', before, job: null, activity: false });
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

describe("a job's thread", () => {
  const on = entered(NO_COMPANION_VIEW, 'nova', before);

  it('picks a job, and goes back to everything', () => {
    const thread = withJob(on, 'docs');
    expect(thread.job).toBe('docs');
    expect(thread.before).toEqual(before);
    expect(withJob(thread, null).job).toBeNull();
  });

  it('picks nothing while the view is off', () => {
    expect(withJob(NO_COMPANION_VIEW, 'docs')).toBe(NO_COMPANION_VIEW);
  });

  it('starts at everything when you enter, or switch companions', () => {
    const thread = withJob(on, 'docs');
    expect(entered(thread, 'nova', before).job).toBeNull();
    expect(entered(thread, 'juno', before).job).toBeNull();
    expect(left(thread, true).next.job).toBeNull();
  });

  it('Esc goes back from a thread to everything first, then leaves', () => {
    expect(escapeStep(withJob(on, 'docs'))).toBe('everything');
    expect(escapeStep(on)).toBe('leave');
  });

  it('goes back to everything when the job is deleted or no longer its own', () => {
    expect(threadStays(nova.started, 'docs', true, true)).toBe(true);
    // Not indexed yet: never listed, so it stays.
    expect(threadStays(nova.started, 'docs', false, false)).toBe(true);
    expect(threadStays(nova.started, 'docs', true, false)).toBe(false);
    expect(threadStays(nova.started, 'gone', false, false)).toBe(false);
  });

  it('back and forward step through the threads: each is a stop of its own', () => {
    const chat = { view: 'session' as const, layout: leaf('nova-chat'), active: 'nova-chat', companion: 'nova' };
    let history = record(emptyHistory, chat, 1_000);
    history = record(history, { ...chat, job: 'docs' }, 5_000);
    history = record(history, { ...chat, job: 'api' }, 9_000);
    expect(history.entries.map((e) => (e.view === 'session' ? (e.job ?? null) : null))).toEqual([null, 'docs', 'api']);
  });
});

describe("a thread's header line", () => {
  it('says its state and age, its project, and that only its messages show', () => {
    expect(threadLine('Done', false, { short: '12m', ago: '12m ago' }, 'Seshboard')).toBe('Done 12m ago · Seshboard · only messages about this job');
    expect(threadLine('Running', true, { short: '3m', ago: '3m ago' }, 'Seshboard')).toBe('Running · 3m · Seshboard · only messages about this job');
    expect(threadLine('Failed', false, { short: 'now', ago: 'now' }, null)).toBe('Failed now · only messages about this job');
  });
});

describe("over the companion's chat", () => {
  it('in its view: no Activity line and no job chips, the full Activity only from its menu', () => {
    expect(chatTopParts('chat', false)).toEqual({ activity: null, chips: false });
    expect(chatTopParts('chat', true)).toEqual({ activity: 'from-menu', chips: false });
  });

  it('outside its view: its Activity card and the chips, as before', () => {
    expect(chatTopParts(null, false)).toEqual({ activity: 'card', chips: true });
  });
});

describe("the message box in the companion's view", () => {
  it('says whom it goes to, and that a thread is about its job', () => {
    expect(companionBoxPlaceholder('Nova', false)).toBe('Message Nova');
    expect(companionBoxPlaceholder('Nova', true)).toBe('Message Nova about this job');
  });

  it('folds the model, profile and context into one quiet line', () => {
    expect(quietMeta('Opus 5.5', 'Personal', 41.4, false)).toEqual({ left: 'Opus 5.5 · Personal', context: 'Context 41%', warn: false });
    expect(quietMeta(null, null, null, false)).toEqual({ left: 'Default model', context: null, warn: false });
  });

  it('turns the context amber only while the large-context warning applies', () => {
    expect(quietMeta('Opus 5.5', null, 62, true)).toEqual({ left: 'Opus 5.5', context: 'Context 62%', warn: true });
    expect(quietMeta('Opus 5.5', null, null, true)).toEqual({ left: 'Opus 5.5', context: 'Large context', warn: true });
  });
});
