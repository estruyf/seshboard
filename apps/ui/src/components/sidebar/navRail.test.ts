import { describe, expect, it } from 'vitest';
import { NAV_RAIL_ITEMS } from '@seshboard/protocol/bridge';
import { bottomStart, moveNavItem, navClick, navItemSelected, navPageStep, navRailEntries, navRailIds, resetNav, stepNavItem, toggleNavItem, withCanvases, withCompanions, type NavRailEntry } from './navRail.ts';

const ALL = { browser: true, computers: true, running: true };
/** The rows as short text: ids, `|` for the line after Home, `~` for the space. */
const rows = (entries: NavRailEntry[]) => entries.map((e) => (e.kind === 'item' || e.kind === 'canvas' || e.kind === 'companion' ? e.id : e.kind === 'divider' ? '|' : '~'));

describe('navRailEntries', () => {
  it('lists every item in the default order, a line after Home and the space above Projects', () => {
    expect(rows(navRailEntries(ALL))).toEqual(['home', '|', 'sessions', 'upcoming', 'triggers', 'activity', 'browser', '~', 'projects', 'computers', 'running']);
  });

  it('leaves out hidden items', () => {
    expect(rows(navRailEntries(ALL, ['activity', 'computers']))).toEqual(['home', '|', 'sessions', 'upcoming', 'triggers', 'browser', '~', 'projects', 'running']);
  });

  it('leaves out what does not apply: Browser off, no Remote, no focus limit', () => {
    expect(rows(navRailEntries({ browser: false, computers: false, running: false }))).toEqual(['home', '|', 'sessions', 'upcoming', 'triggers', 'activity', '~', 'projects']);
  });

  it('draws the line only while Home and a view are both shown, Home first', () => {
    expect(rows(navRailEntries(ALL, ['home']))).toEqual(['sessions', 'upcoming', 'triggers', 'activity', 'browser', '~', 'projects', 'computers', 'running']);
    expect(rows(navRailEntries(ALL, ['sessions', 'upcoming', 'triggers', 'activity', 'browser']))).toEqual(['home', '~', 'projects', 'computers', 'running']);
    const homeLast = ['sessions', 'upcoming', 'activity', 'browser', 'home', 'projects', 'computers', 'running'] as const;
    expect(rows(navRailEntries(ALL, [], homeLast))).toEqual(['sessions', 'upcoming', 'activity', 'browser', 'home', '~', 'projects', 'computers', 'running']);
  });

  it('puts the space at the end when nothing of the bottom comes last', () => {
    const order = ['home', 'projects', 'computers', 'running', 'sessions', 'upcoming', 'activity', 'browser'] as const;
    expect(rows(navRailEntries(ALL, [], order))).toEqual(['home', 'projects', 'computers', 'running', 'sessions', 'upcoming', 'activity', 'browser', '~']);
  });

  it('lists the ids alone', () => {
    expect(navRailIds(navRailEntries(ALL, ['home']))).toEqual(['sessions', 'upcoming', 'triggers', 'activity', 'browser', 'projects', 'computers', 'running']);
  });
});

describe('your canvases on the rail', () => {
  const WITH = { ...ALL, canvases: true };

  it('puts a canvas without a place after the Canvases item, after the canvases already there', () => {
    expect(withCanvases(['home', 'canvases', '~a', 'browser'], ['~a', '~b'])).toEqual(['home', 'canvases', '~a', '~b', 'browser']);
  });

  it('keeps a dragged canvas where it is and drops the places of canvases off the bar', () => {
    expect(withCanvases(['home', '~b', 'canvases', '~gone', 'browser'], ['~a', '~b'])).toEqual(['home', '~b', 'canvases', '~a', 'browser']);
  });

  it('lists the canvases as rows of their own, a canvas after Home counting as a view for the line', () => {
    expect(rows(navRailEntries(WITH, [], ['home', '~a', 'sessions', 'canvases', 'projects'], ['~a', '~b']))).toEqual(['home', '|', '~a', 'sessions', 'canvases', '~b', '~', 'projects']);
  });

  it('keeps the canvases at the place of a hidden Canvases item', () => {
    expect(rows(navRailEntries(WITH, ['canvases'], ['home', 'sessions', 'canvases', 'projects'], ['~a']))).toEqual(['home', '|', 'sessions', '~a', '~', 'projects']);
  });

  it('moves a canvas among the items', () => {
    const order = withCanvases(['home', 'sessions', 'canvases', 'projects'], ['~a']);
    expect(moveNavItem(order, '~a', 0)).toEqual(['~a', 'home', 'sessions', 'canvases', 'projects']);
    expect(moveNavItem(order, 'sessions', 3)).toEqual(['home', 'canvases', '~a', 'sessions', 'projects']);
  });
});

describe('bottomStart', () => {
  it('finds the last run of Projects, Computers and Running', () => {
    expect(bottomStart(NAV_RAIL_ITEMS)).toBe(7);
    expect(bottomStart(['home', 'projects', 'sessions'])).toBe(3);
    expect(bottomStart(['projects', 'running'])).toBe(0);
  });
});

describe('navItemSelected', () => {
  it('selects the item whose list the panel shows', () => {
    expect(navItemSelected('sessions', { panelOpen: true, list: 'sessions', companionOpen: false })).toBe(true);
    expect(navItemSelected('sessions', { panelOpen: false, list: 'sessions', companionOpen: false })).toBe(false);
    expect(navItemSelected('browser', { panelOpen: true, list: 'sessions', companionOpen: false })).toBe(false);
  });

  it('leaves Sessions unselected while a companion on the rail has its chat open', () => {
    expect(navItemSelected('sessions', { panelOpen: true, list: 'sessions', companionOpen: true })).toBe(false);
    expect(navItemSelected('browser', { panelOpen: true, list: 'browser', companionOpen: true })).toBe(true);
  });
});

describe('navPageStep', () => {
  const over = (settingsFrom: Parameters<typeof navPageStep>[1]['settingsFrom']) => ({ view: 'settings' as const, settingsFrom });

  it('shows the page of an item whose page is not on screen', () => {
    expect(navPageStep('sessions', { view: 'upcoming', settingsFrom: 'session' })).toBe('show');
    expect(navPageStep('upcoming', { view: 'session', settingsFrom: 'session' })).toBe('show');
    expect(navPageStep('projects', { view: 'session', settingsFrom: 'session' })).toBe('show');
    expect(navPageStep('settings', { view: 'session', settingsFrom: 'session' })).toBe('show');
  });

  it('does nothing to the main area when the page is on screen, or the item has only a list', () => {
    expect(navPageStep('sessions', { view: 'session', settingsFrom: 'session' })).toBeNull();
    expect(navPageStep('projects', { view: 'project', settingsFrom: 'session' })).toBeNull();
    expect(navPageStep('running', { view: 'session', settingsFrom: 'session' })).toBeNull();
    expect(navPageStep('canvases', over('session'))).toBeNull();
  });

  it('never leaves Settings open over the page of the item you click', () => {
    // Settings over the item's own page closes, which shows that page as it was.
    expect(navPageStep('sessions', over('session'))).toBe('close-settings');
    expect(navPageStep('projects', over('project'))).toBe('close-settings');
    expect(navPageStep('projects', over('projects'))).toBe('close-settings');
    expect(navPageStep('upcoming', over('upcoming'))).toBe('close-settings');
    expect(navPageStep('browser', over('browser'))).toBe('close-settings');
    // Over another page: the item's page replaces Settings.
    expect(navPageStep('sessions', over('upcoming'))).toBe('show');
    expect(navPageStep('activity', over('session'))).toBe('show');
  });

  it('leaves Settings to its own second click', () => {
    expect(navPageStep('settings', over('session'))).toBeNull();
  });
});

describe('navClick', () => {
  it('opens the closed panel on that list', () => {
    expect(navClick('sessions', { panelOpen: false, list: 'sessions' })).toBe('open');
    expect(navClick('browser', { panelOpen: false, list: 'sessions' })).toBe('open');
  });

  it('switches to the list when the panel shows the other', () => {
    expect(navClick('browser', { panelOpen: true, list: 'sessions' })).toBe('switch');
    expect(navClick('sessions', { panelOpen: true, list: 'browser' })).toBe('switch');
    expect(navClick('projects', { panelOpen: true, list: 'sessions' })).toBe('switch');
  });

  it('closes the panel when it shows this list', () => {
    expect(navClick('sessions', { panelOpen: true, list: 'sessions' })).toBe('close');
    expect(navClick('browser', { panelOpen: true, list: 'browser' })).toBe('close');
    expect(navClick('projects', { panelOpen: true, list: 'projects' })).toBe('close');
  });
});

describe('customizing', () => {
  it('hides and shows items, in the default order', () => {
    expect(toggleNavItem([], 'activity')).toEqual(['activity']);
    expect(toggleNavItem(['running', 'home'], 'sessions')).toEqual(['home', 'sessions', 'running']);
    expect(toggleNavItem(['home', 'activity'], 'home')).toEqual(['activity']);
  });

  it('moves an item among the shown ones, the hidden ones keeping their places', () => {
    const order = [...NAV_RAIL_ITEMS];
    expect(moveNavItem(order, 'browser', 1)).toEqual(['home', 'browser', 'sessions', 'upcoming', 'triggers', 'activity', 'canvases', 'projects', 'computers', 'running']);
    expect(moveNavItem(order, 'home', 9)).toEqual(['sessions', 'upcoming', 'triggers', 'activity', 'canvases', 'browser', 'projects', 'computers', 'running', 'home']);
    // Upcoming is hidden: Browser moved up one place on the rail lands before Activity, Upcoming stays where it was.
    const shown = order.filter((id) => id !== 'upcoming' && id !== 'triggers' && id !== 'canvases');
    expect(moveNavItem(order, 'browser', 2, shown)).toEqual(['home', 'sessions', 'upcoming', 'triggers', 'browser', 'activity', 'canvases', 'projects', 'computers', 'running']);
  });

  it('steps an item up or down, not past either end', () => {
    const ids = ['home', 'sessions', 'upcoming'] as const;
    expect(stepNavItem(ids, 'sessions', -1)).toBe(0);
    expect(stepNavItem(ids, 'sessions', 1)).toBe(2);
    expect(stepNavItem(ids, 'home', -1)).toBeNull();
    expect(stepNavItem(ids, 'upcoming', 1)).toBeNull();
    expect(stepNavItem(ids, 'browser', 1)).toBeNull();
  });

  it('resets to every item in the default order', () => {
    expect(resetNav()).toEqual({ navRailOrder: [...NAV_RAIL_ITEMS], navRailHidden: [] });
  });
});

describe('the Canvases item', () => {
  it('shows after Activity once a canvas of yours is on, and can be hidden', () => {
    const withCanvases = { browser: true, computers: true, running: true, canvases: true };
    expect(rows(navRailEntries(withCanvases))).toEqual(['home', '|', 'sessions', 'upcoming', 'triggers', 'activity', 'canvases', 'browser', '~', 'projects', 'computers', 'running']);
    expect(rows(navRailEntries(withCanvases, ['canvases']))).not.toContain('canvases');
    expect(rows(navRailEntries({ ...withCanvases, canvases: false }))).not.toContain('canvases');
  });
});

describe('companions pinned to the rail', () => {
  it('go under Sessions until you move them, in pin order', () => {
    expect(withCompanions(NAV_RAIL_ITEMS, ['@a', '@b']).slice(0, 5)).toEqual(['home', 'sessions', '@a', '@b', 'upcoming']);
    // A new pin joins the ones already under Sessions; one you moved keeps its place.
    expect(withCompanions(['@a', 'home', 'sessions', '@b', 'upcoming'], ['@a', '@b', '@c'])).toEqual(['@a', 'home', 'sessions', '@b', '@c', 'upcoming']);
    // Unpinned: its place goes.
    expect(withCompanions(['home', '@a', 'sessions'], [])).toEqual(['home', 'sessions']);
  });

  it('can move above Sessions, as any item can', () => {
    const order = withCompanions(NAV_RAIL_ITEMS, ['@a']);
    expect(moveNavItem(order, '@a', 1).slice(0, 3)).toEqual(['home', '@a', 'sessions']);
    expect(rows(navRailEntries(ALL, [], ['home', '@a', 'sessions', 'projects'], [], ['@a']))).toEqual(['home', '|', '@a', 'sessions', '~', 'projects']);
  });
});

describe('other computers’ companions on the rail', () => {
  const ALL = { browser: true, computers: true, running: true, canvases: true };
  const rows = (entries: NavRailEntry[]) => entries.map((e) => (e.kind === 'divider' ? '|' : e.kind === 'spacer' ? '~' : e.id));
  it('puts a new remote pin under Sessions after the local ones, and keeps each where it was dragged', () => {
    const order = withCompanions(NAV_RAIL_ITEMS, ['@a', '@pc-1:c-1']);
    expect(order.slice(0, 4)).toEqual(['home', 'sessions', '@a', '@pc-1:c-1']);
    // Dragged above the local one, it stays there.
    const moved = moveNavItem(order, '@pc-1:c-1', 1);
    expect(moved.slice(0, 4)).toEqual(['home', '@pc-1:c-1', 'sessions', '@a']);
    expect(rows(navRailEntries(ALL, [], moved, [], ['@a', '@pc-1:c-1'])).slice(0, 5)).toEqual(['home', '|', '@pc-1:c-1', 'sessions', '@a']);
  });
  it('drops a remote pin’s place once it is unpinned or gone, the others keeping theirs', () => {
    const order = ['home', '@pc-1:c-1', 'sessions', '@a', '@pc-2:c-1', 'projects'] as const;
    expect(withCompanions([...order], ['@a', '@pc-2:c-1'])).toEqual(['home', 'sessions', '@a', '@pc-2:c-1', 'projects']);
    expect(rows(navRailEntries(ALL, [], [...order], [], ['@pc-1:c-1']))).toContain('@pc-1:c-1');
  });
});
