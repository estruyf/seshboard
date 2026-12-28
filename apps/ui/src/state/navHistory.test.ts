import { describe, expect, it } from 'vitest';
import { emptyHistory, HISTORY_LIMIT, PASSING_MS, record, sameStop, settingsOrigin, step, type NavHistory, type NavPlace } from './navHistory.ts';
import { leaf } from './tiling.ts';
import type { RightTab } from '../components/ask/askWidth.ts';

/** A session place: no pane (Home), one, or two side by side; `active` is the first unless said. */
const session = (first: string | null, second: string | null = null, active: 'first' | 'second' = 'first'): NavPlace => ({
  view: 'session',
  layout: first === null ? null : second === null ? { id: first } : { direction: 'row', children: [{ id: first }, { id: second }], sizes: [0.5, 0.5] },
  active: active === 'second' ? second : first,
});
/** One pane with these panels open. */
const panels = (id: string, open: RightTab[], front: RightTab): NavPlace => ({ view: 'session', layout: { id }, active: id, panels: { [id]: { open, front } } });
const project = (root: string, tab: 'overview' | 'memory' = 'overview'): NavPlace => ({ view: 'project', root, tab });
const settings = (section: 'general' | 'memory'): NavPlace => ({ view: 'settings', section, from: 'session' });

/** Records each place a second after the previous one. */
const visit = (...places: NavPlace[]) => places.reduce<NavHistory>((h, place, i) => record(h, place, (i + 1) * 1000), emptyHistory);

describe('record', () => {
  it('adds an entry for each new place', () => {
    const h = visit(session('a'), settings('memory'), project('/p', 'memory'));
    expect(h.entries).toEqual([session('a'), settings('memory'), project('/p', 'memory')]);
    expect(h.index).toBe(2);
  });

  it('ignores the same place again', () => {
    const h = visit(session('a'));
    expect(record(h, session('a'), 5000)).toBe(h);
  });

  it('adds an entry for another tab of a project or page of Settings', () => {
    expect(record(visit(project('/p')), project('/p', 'memory'), 9000).entries).toEqual([project('/p'), project('/p', 'memory')]);
    expect(record(visit(settings('general')), settings('memory'), 9000).entries).toEqual([settings('general'), settings('memory')]);
  });

  it('adds an entry when a panel opens, comes to the front or closes', () => {
    const changes = panels('a', ['changes'], 'changes');
    const both = panels('a', ['files', 'changes'], 'files');
    const switched = panels('a', ['files', 'changes'], 'changes');
    expect(visit(session('a'), changes, both, switched, session('a')).entries).toEqual([session('a'), changes, both, switched, session('a')]);
  });

  it('takes the same panels in another order as the same stop', () => {
    const at = (...open: RightTab[]): NavPlace => ({ view: 'session', layout: null, active: 'a', panels: { a: { open, front: 'canvas:x' } } });
    expect(sameStop(at('canvas:x', 'canvas:y'), at('canvas:y', 'canvas:x'))).toBe(true);
    expect(sameStop(at('canvas:x', 'canvas:y'), at('canvas:x'))).toBe(false);
  });

  it('takes back the entry of a panel closed at once', () => {
    const opened = record(visit(session('b'), session('a')), panels('a', ['changes'], 'changes'), 9000);
    const closed = record(opened, session('a'), 9000 + PASSING_MS - 1);
    expect(closed.entries).toEqual([session('b'), session('a')]);
    expect(closed.index).toBe(1);
  });

  it('changes the entry for another active pane', () => {
    expect(record(visit(session('a', 'b')), session('a', 'b', 'second'), 9000).entries).toEqual([session('a', 'b', 'second')]);
  });

  it('changes the entry when the two panes swap places', () => {
    expect(record(visit(session('a', 'b')), session('b', 'a', 'second'), 9000).entries).toEqual([session('b', 'a', 'second')]);
  });

  it('changes the entry when panes are resized or moved, and adds one when a pane opens or closes', () => {
    const three: NavPlace = { view: 'session', layout: { direction: 'row', children: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], sizes: [0.2, 0.3, 0.5] }, active: 'c' };
    const resized: NavPlace = { view: 'session', layout: { direction: 'row', children: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], sizes: [0.3, 0.3, 0.4] }, active: 'c' };
    const stacked: NavPlace = { view: 'session', layout: { direction: 'column', children: [{ id: 'c' }, { id: 'a' }, { id: 'b' }], sizes: [0.3, 0.3, 0.4] }, active: 'a' };
    expect(record(visit(three), resized, 9000).entries).toEqual([resized]);
    expect(record(visit(resized), stacked, 9000).entries).toEqual([stacked]);
    expect(record(visit(session('a', 'b')), three, 9000).entries).toEqual([session('a', 'b'), three]);
    expect(record(visit(three), session('a', 'b'), 9000).entries).toEqual([three, session('a', 'b')]);
  });

  it('records a switch to another project like a change of view, so Back returns to the project and its tab', () => {
    const h = visit(project('/a', 'memory'), project('/b', 'memory'));
    expect(h.entries).toEqual([project('/a', 'memory'), project('/b', 'memory')]);
    expect(step(h, -1, () => true)).toBe(0);
    // Projects settling on a project as it opens is passed through, not a stop of its own.
    expect(record(record(emptyHistory, { view: 'projects' }, 1000), project('/a'), 1000 + PASSING_MS - 1).entries).toEqual([project('/a')]);
  });

  it('lets a place only passed through give its entry to the next', () => {
    let h = visit(session('home'));
    h = record(h, session('a'), 5000);
    h = record(h, session('b'), 5000 + PASSING_MS - 1);
    h = record(h, session('c'), 5000 + 2 * PASSING_MS - 2);
    expect(h.entries).toEqual([session('home'), session('c')]);
  });

  it('drops what was ahead when a new place follows a step back', () => {
    const h = visit(session('a'), session('b'), session('c'));
    const back: NavHistory = { ...h, index: 0, at: 0 };
    expect(record(back, project('/p'), 9000).entries).toEqual([session('a'), project('/p')]);
  });

  it('keeps what is ahead when only the active pane changes after a step back', () => {
    const h = visit(session('a', 'b'), project('/p'));
    const back: NavHistory = { ...h, index: 0, at: 0 };
    expect(record(back, session('a', 'b', 'second'), 9000).entries).toEqual([session('a', 'b', 'second'), project('/p')]);
  });

  it('keeps the latest entries only', () => {
    const h = visit(...Array.from({ length: HISTORY_LIMIT + 5 }, (_, i) => session(String(i))));
    expect(h.entries).toHaveLength(HISTORY_LIMIT);
    expect(h.entries[0]).toEqual(session('5'));
    expect(h.index).toBe(HISTORY_LIMIT - 1);
  });
});

describe('step', () => {
  const h = visit(session('a'), project('/gone'), settings('memory'));

  it('goes back and forward', () => {
    expect(step(h, -1, () => true)).toBe(1);
    expect(step({ ...h, index: 0 }, 1, () => true)).toBe(1);
  });

  it('skips places that are gone', () => {
    expect(step(h, -1, (p) => !(p.view === 'project' && p.root === '/gone'))).toBe(0);
  });

  it('stops at the ends', () => {
    expect(step(h, 1, () => true)).toBeNull();
    expect(step({ ...h, index: 0 }, -1, () => true)).toBeNull();
    expect(step(emptyHistory, -1, () => true)).toBeNull();
  });
});

describe('settingsOrigin', () => {
  const over = (section: 'general' | 'memory'): NavPlace => ({ view: 'settings', section, from: 'project' });

  it('names the Settings page a project was opened from', () => {
    expect(settingsOrigin(visit(session('a'), settings('memory'), project('/p', 'memory')), '/p')).toEqual(settings('memory'));
    expect(settingsOrigin(visit(project('/q'), over('memory'), project('/p', 'memory')), '/p')).toEqual(over('memory'));
    // Other tabs opened in it since.
    expect(settingsOrigin(visit(settings('memory'), project('/p', 'memory'), project('/p')), '/p')).toEqual(settings('memory'));
  });

  it('is null after closing Settings opened over the same project', () => {
    expect(settingsOrigin(visit(project('/p'), over('memory'), project('/p')), '/p')).toBeNull();
    expect(settingsOrigin(visit(project('/p'), over('general'), over('memory'), project('/p')), '/p')).toBeNull();
  });

  it('is null for a project not reached from Settings', () => {
    expect(settingsOrigin(visit(session('a'), project('/p')), '/p')).toBeNull();
    expect(settingsOrigin(visit(settings('memory'), project('/p')), '/q')).toBeNull();
  });
});

describe('back and forward through a companion’s job threads', () => {
  it('makes each thread opened beside the chat a step of its own, and closing it another', () => {
    const chat = { view: 'session' as const, layout: leaf('chat'), active: 'chat' };
    let h = record(emptyHistory, chat, 1_000);
    h = record(h, { ...chat, thread: 'job-a' }, 5_000);
    h = record(h, { ...chat, thread: 'job-b' }, 9_000);
    h = record(h, chat, 13_000);
    expect(h.entries.map((e) => (e.view === 'session' ? (e.thread ?? 'none') : e.view))).toEqual(['none', 'job-a', 'job-b', 'none']);
  });
});
