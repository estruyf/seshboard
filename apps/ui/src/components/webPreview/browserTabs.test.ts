import { describe, expect, it } from 'vitest';
import { BROWSER_OWNER, cleanTabName, closeTabButton, favoriteTab, linkFavorite, listedTabs, nextZoom, zoomLabel, closePanelTab, closeTab, frontTab, livePages, moveOwner, moveTab, NO_TABS, openTab, ownerTabs, pinTab, rememberClosed, restore, rowIndicators, sameAddress, sameGroup, showTab, stepTab, switchTabProfile, tabName, tabsOfProfile, takeClosed, unpinTab, updateTab, type TabsState } from './browserTabs.ts';

let n = 0;
const open = (state: TabsState, owner: string, url: string | null, focus = true) => openTab(state, owner, url, { id: `t${++n}`, now: ++n, seq: n, focus });
const ids = (state: TabsState, owner: string) => ownerTabs(state, owner).map((t) => t.id);

function three(owner = 's1') {
  let state = NO_TABS;
  const made: string[] = [];
  for (const url of ['https://a.test/', 'https://b.test/', 'https://c.test/']) {
    const r = open(state, owner, url);
    state = r.state;
    made.push(r.id);
  }
  return { state, made };
}

describe('moveOwner', () => {
  it('gives a session’s tabs and its tab in front to its new id', () => {
    const { state, made } = three('s1');
    const other = open(state, 's2', 'https://d.test/').state;
    const moved = moveOwner(other, 's1', 's1b');
    expect(ids(moved, 's1')).toEqual([]);
    expect(ids(moved, 's1b')).toEqual(made);
    expect(moved.active.get('s1b')).toBe(other.active.get('s1'));
    expect(moved.active.has('s1')).toBe(false);
    expect(ids(moved, 's2')).toHaveLength(1);
    expect(moveOwner(moved, 'nobody', 'x')).toBe(moved);
  });
});

describe('browser profiles', () => {
  it('opens the same address again in another profile, and keeps the profile when restored', () => {
    let state = open(NO_TABS, 's1', 'https://a.test/').state;
    const admin = openTab(state, 's1', 'https://a.test/', { id: 'admin', now: 1, seq: 1, profileId: 'p1' });
    expect(admin.id).toBe('admin');
    state = admin.state;
    expect(state.tabs.find((t) => t.id === 'admin')?.profileId).toBe('p1');
    // The same profile's tab on that address comes forward instead of another.
    expect(openTab(state, 's1', 'https://a.test/#x', { id: 'again', now: 2, seq: 2, profileId: 'p1' }).id).toBe('admin');
    const restored = restore(NO_TABS, [{ id: 'pin', owner: 'browser', url: 'https://b.test/', title: 'B', position: 0, profileId: 'p2' }, { id: 'old', owner: 'browser', url: 'https://c.test/', title: 'C', position: 1 }]);
    expect(restored.tabs.map((t) => [t.id, t.profileId])).toEqual([['pin', 'p2'], ['old', null]]);
    expect(tabsOfProfile(state, 'p1').map((t) => t.id)).toEqual(['admin']);
  });
});

describe('switchTabProfile', () => {
  it("puts a tab in another profile in the old one's place, pinned and in front as it was", () => {
    let { state, made } = three();
    state = pinTab(state, made[1]!);
    state = showTab(state, made[1]!, 50);
    const before = ids(state, 's1');
    const switched = switchTabProfile(state, made[1]!, 'p1', { id: 'new', now: 99, seq: 99 });
    expect(ids(switched, 's1')).toEqual(before.map((id) => (id === made[1] ? 'new' : id)));
    expect(switched.tabs.find((t) => t.id === 'new')).toMatchObject({ profileId: 'p1', pinned: true, url: 'https://b.test/', seq: 99, lastShownAt: 99 });
    expect(switched.active.get('s1')).toBe('new');
    expect(switched.tabs.some((t) => t.id === made[1])).toBe(false);
    // Back to Default works the same way; the same profile, or a tab that is gone, changes nothing.
    expect(switchTabProfile(switched, 'new', null, { id: 'back', now: 100, seq: 100 }).tabs.find((t) => t.id === 'back')?.profileId).toBeNull();
    expect(switchTabProfile(switched, 'new', 'p1', { id: 'x', now: 1, seq: 1 })).toBe(switched);
    expect(switchTabProfile(switched, 'gone', 'p2', { id: 'x', now: 1, seq: 1 })).toBe(switched);
  });

  it('leaves the front tab alone when another tab switches', () => {
    const { state, made } = three();
    const switched = switchTabProfile(state, made[0]!, 'p1', { id: 'new', now: 99, seq: 99 });
    expect(switched.active.get('s1')).toBe(made[2]);
  });
});

describe('sameAddress', () => {
  it('compares origin, path and query, ignoring #', () => {
    expect(sameAddress('https://github.com/a/pull/1#files', 'https://github.com/a/pull/1')).toBe(true);
    expect(sameAddress('https://github.com/a/pull/1', 'https://github.com/a/pull/2')).toBe(false);
    expect(sameAddress('http://github.com/a', 'https://github.com/a')).toBe(false);
    expect(sameAddress(null, 'https://github.com/')).toBe(false);
    expect(sameAddress('https://news.ycombinator.com/item?id=1', 'https://news.ycombinator.com/item?id=2')).toBe(false);
    expect(sameAddress('https://news.ycombinator.com/item?id=1#c', 'https://news.ycombinator.com/item?id=1')).toBe(true);
  });
});

describe('openTab', () => {
  it('opens a tab in front, at the end', () => {
    const { state, made } = three();
    expect(ids(state, 's1')).toEqual(made);
    expect(state.active.get('s1')).toBe(made[2]);
  });

  it('shows the tab already on that address instead of opening another', () => {
    const { state, made } = three();
    const again = open(state, 's1', 'https://a.test/#section');
    expect(again.id).toBe(made[0]);
    expect(again.state.tabs).toHaveLength(3);
    expect(again.state.active.get('s1')).toBe(made[0]);
  });

  it("keeps owners apart: another owner's tab on the address doesn't count", () => {
    const { state } = three();
    const other = open(state, BROWSER_OWNER, 'https://a.test/');
    expect(other.state.tabs).toHaveLength(4);
    expect(other.state.active.get(BROWSER_OWNER)).toBe(other.id);
  });

  it('opens an empty tab every time, and in the background on request', () => {
    const { state, made } = three();
    const empty = open(state, 's1', null);
    expect(open(empty.state, 's1', null).state.tabs).toHaveLength(5);
    const behind = open(state, 's1', 'https://d.test/', false);
    expect(behind.state.active.get('s1')).toBe(made[2]);
  });
});

describe('closeTab', () => {
  it('shows the tab to the right, else the left, else nothing', () => {
    const { state, made } = three();
    const middle = closeTab({ ...state, active: new Map([['s1', made[1]!]]) }, made[1]!);
    expect(middle.active.get('s1')).toBe(made[2]);
    const last = closeTab(state, made[2]!);
    expect(last.active.get('s1')).toBe(made[1]);
    let all = state;
    for (const id of made) all = closeTab(all, id);
    expect(all.active.has('s1')).toBe(false);
    expect(all.tabs).toEqual([]);
  });

  it('leaves the front tab alone when another one closes', () => {
    const { state, made } = three();
    expect(closeTab(state, made[0]!).active.get('s1')).toBe(made[2]);
  });
});

describe('closePanelTab', () => {
  const close = (state: TabsState, id: string, options: { profileId?: string | null; quiet?: boolean } = {}) => closePanelTab(state, id, { id: `t${++n}`, now: ++n, seq: n, ...options });

  it('leaves one empty New tab in front when the last tab closes, in its browser profile', () => {
    const made = openTab(NO_TABS, 's1', 'https://a.test/', { id: 'only', now: 1, seq: 1, profileId: 'p1' });
    const closed = close(made.state, 'only');
    expect(closed.tabs).toHaveLength(1);
    expect(closed.tabs[0]).toMatchObject({ url: null, title: 'New tab', owner: 's1', pinned: false, profileId: 'p1', standIn: { quiet: false } });
    expect(closed.active.get('s1')).toBe(closed.tabs[0]!.id);
    // A browser profile being deleted: the New tab is in Default.
    expect(close(made.state, 'only', { profileId: null, quiet: true }).tabs[0]).toMatchObject({ profileId: null, standIn: { quiet: true } });
  });

  it('gives an only New tab closed another one in its place', () => {
    const made = open(NO_TABS, 's1', null);
    const once = close(made.state, made.id);
    const twice = close(once, once.tabs[0]!.id);
    expect(twice.tabs).toHaveLength(1);
    expect(twice.tabs[0]!.url).toBeNull();
    expect(new Set([made.id, once.tabs[0]!.id, twice.tabs[0]!.id]).size).toBe(3);
  });

  it('closes one of several tabs as closeTab does, whoever else has tabs', () => {
    const { state, made } = three();
    for (const id of made) expect(close(state, id)).toEqual(closeTab(state, id));
    const other = open(open(NO_TABS, 's2', 'https://d.test/').state, 's1', 'https://a.test/');
    expect(ownerTabs(close(other.state, other.id), 's1').map((t) => t.url)).toEqual([null]);
    expect(ownerTabs(close(other.state, other.id), 's2')).toHaveLength(1);
    // A tab that is gone already (its page closing itself after you did) adds nothing.
    expect(close(state, 'gone')).toBe(state);
  });

  it('gives its place to the next page opened, not to one opened behind it or after it was used', () => {
    const page = open(NO_TABS, 's1', 'https://a.test/');
    const left = close(page.state, page.id);
    const id = left.tabs[0]!.id;
    expect(ownerTabs(open(left, 's1', 'https://b.test/').state, 's1').map((t) => t.url)).toEqual(['https://b.test/']);
    expect(frontTab(open(left, 's1', 'https://b.test/').state, 's1')?.url).toBe('https://b.test/');
    expect(ids(open(left, 's1', 'https://b.test/', false).state, 's1')).toContain(id);
    expect(ids(open(left, 's1', null).state, 's1')).toHaveLength(2);
    expect(ids(open(updateTab(left, id, { url: 'https://c.test/' }), 's1', 'https://b.test/').state, 's1')).toHaveLength(2);
    // A New tab you opened yourself stays.
    expect(ids(open(open(NO_TABS, 's1', null).state, 's1', 'https://b.test/').state, 's1')).toHaveLength(2);
  });
});

describe('pin, unpin and move', () => {
  it('puts pinned tabs first, in the order they were pinned', () => {
    const { state, made } = three();
    const pinned = pinTab(pinTab(state, made[2]!), made[1]!);
    expect(ids(pinned, 's1')).toEqual([made[2], made[1], made[0]]);
    expect(ownerTabs(pinned, 's1').map((t) => t.position)).toEqual([0, 1, 2]);
    // Unpinned, a tab goes first among the others.
    expect(ids(unpinTab(pinned, made[2]!), 's1')).toEqual([made[1], made[2], made[0]]);
  });

  it('moves a tab only inside its group', () => {
    const { state, made } = three();
    const pinned = pinTab(state, made[2]!);
    // An unpinned tab can't go before a pinned one.
    expect(ids(moveTab(pinned, made[1]!, 0), 's1')).toEqual([made[2], made[1], made[0]]);
    // A pinned tab can't go after an unpinned one.
    expect(ids(moveTab(pinned, made[2]!, 5), 's1')).toEqual([made[2], made[0], made[1]]);
  });

  it('steps a tab one place, staying put at the end of its group', () => {
    const { state, made } = three();
    expect(ids(stepTab(state, made[0]!, 1), 's1')).toEqual([made[1], made[0], made[2]]);
    expect(ids(stepTab(state, made[2]!, -1), 's1')).toEqual([made[0], made[2], made[1]]);
    expect(ids(stepTab(state, made[2]!, 1), 's1')).toEqual(made);
    const pinned = pinTab(state, made[2]!);
    // The first unpinned tab doesn't step in among the pinned ones.
    expect(ids(stepTab(pinned, made[0]!, -1), 's1')).toEqual([made[2], made[0], made[1]]);
  });

  it('lets a dragged tab land only among its own kind', () => {
    expect(sameGroup({ pinned: true }, { pinned: true })).toBe(true);
    expect(sameGroup({ pinned: false }, { pinned: true })).toBe(false);
    expect(sameGroup(undefined, { pinned: false })).toBe(false);
  });
});

describe('restore', () => {
  it('adds the saved pinned tabs in order, without a page, and keeps tabs already here', () => {
    const { state, made } = three();
    const restored = restore(state, [
      { id: 'p2', owner: 's1', url: 'https://p2.test/', title: 'P2', name: 'Docs', position: 1 },
      { id: 'p1', owner: 's1', url: 'https://p1.test/', title: '', position: 0 },
      { id: made[0]!, owner: 's1', url: 'https://changed.test/', title: 'x', position: 0 },
    ]);
    expect(ids(restored, 's1')).toEqual(['p1', 'p2', ...made]);
    const p1 = restored.tabs.find((t) => t.id === 'p1')!;
    expect(p1).toMatchObject({ pinned: true, lastShownAt: 0, title: 'https://p1.test/' });
    expect(p1.name).toBeNull();
    expect(tabName(restored.tabs.find((t) => t.id === 'p2')!)).toBe('Docs');
    expect(restored.tabs.find((t) => t.id === made[0])!.url).toBe('https://a.test/');
    expect(livePages(restored)).not.toContain('p1');
  });
});

describe('livePages', () => {
  it('keeps the pages shown most recently', () => {
    let state = NO_TABS;
    const made: string[] = [];
    for (let i = 0; i < 10; i++) {
      const r = open(state, 's1', `https://${i}.test/`);
      state = r.state;
      made.push(r.id);
    }
    expect(livePages(state)).toEqual(made.slice(2).reverse());
  });
});

describe('rememberClosed and takeClosed', () => {
  it('brings back the last closed tab, of an owner when asked, one at a time', () => {
    const { state, made } = three();
    const [a, b, c] = made.map((id) => state.tabs.find((t) => t.id === id)!);
    const other = { ...a!, id: 'x', owner: BROWSER_OWNER };
    let closed = rememberClosed(rememberClosed(rememberClosed(rememberClosed([], a!), b!), other), c!);
    const first = takeClosed(closed);
    expect(first.tab?.id).toBe(c!.id);
    const browser = takeClosed(first.closed, BROWSER_OWNER);
    expect(browser.tab?.id).toBe('x');
    closed = browser.closed;
    expect(takeClosed(closed, 's1').tab?.id).toBe(b!.id);
    expect(takeClosed([], 's1').tab).toBeNull();
  });

  it('skips empty tabs and keeps only the newest', () => {
    const { state } = three();
    const tab = state.tabs[0]!;
    expect(rememberClosed([], { ...tab, url: null })).toEqual([]);
    let closed: readonly (typeof tab)[] = [];
    for (let i = 0; i < 30; i++) closed = rememberClosed(closed, { ...tab, id: `c${i}` });
    expect(closed).toHaveLength(25);
    expect(closed.at(-1)!.id).toBe('c29');
  });
});

describe('rowIndicators', () => {
  it('shows a terminal and one browser mark, however many tabs', () => {
    expect(rowIndicators({ terminal: false, tabs: 0 })).toEqual([]);
    expect(rowIndicators({ terminal: true, tabs: 0 })).toEqual(['terminal']);
    expect(rowIndicators({ terminal: true, tabs: 4 })).toEqual(['terminal', 'browser']);
    expect(rowIndicators({ terminal: false, tabs: 1 })).toEqual(['browser']);
  });
});

describe('tab names', () => {
  it('shows the name you gave over the page title, and an empty name gives the title back', () => {
    const { state, made } = three();
    const named = updateTab(state, made[0]!, { name: cleanTabName('  Pull   request ') });
    const tab = named.tabs.find((t) => t.id === made[0])!;
    expect(tab.name).toBe('Pull request');
    // The page's new title doesn't replace it.
    expect(tabName(updateTab(named, made[0]!, { title: 'GitHub' }).tabs.find((t) => t.id === made[0])!)).toBe('Pull request');
    expect(cleanTabName('   ')).toBeNull();
    expect(tabName({ name: null, title: 'GitHub' })).toBe('GitHub');
    expect(cleanTabName('x'.repeat(300))).toHaveLength(200);
  });
});

describe('livePages on screen', () => {
  it('keeps the tabs on screen live however long ago they were picked, then the most recent, and only allowed ones', () => {
    let state = NO_TABS;
    const made: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = open(state, i === 0 ? 's1' : BROWSER_OWNER, `https://p${i}.test/`);
      state = r.state;
      made.push(r.id);
    }
    // Limit 3: s1's tab was picked first (the oldest), yet it is on screen.
    expect(livePages(state, 3)).not.toContain(made[0]);
    expect(livePages(state, 3, { keep: [made[0]!] })).toEqual([made[0], made[4], made[3]]);
    expect(livePages(state, 3, { allowed: (t) => t.url !== 'https://p4.test/' })).toEqual([made[3], made[2], made[1]]);
  });
});

describe('zoom', () => {
  it("steps through Chrome's zoom levels and stops at either end", () => {
    expect(nextZoom(1, 1)).toBe(1.1);
    expect(nextZoom(1, -1)).toBe(0.9);
    expect(nextZoom(1.1, -1)).toBe(1);
    expect(nextZoom(5, 1)).toBe(5);
    expect(nextZoom(0.25, -1)).toBe(0.25);
    expect(nextZoom(1.75, 0)).toBe(1);
    // Between two steps, the next one up or down.
    expect(nextZoom(1.05, 1)).toBe(1.1);
    expect(nextZoom(1.05, -1)).toBe(1);
    expect(zoomLabel(1.1)).toBe('110%');
  });
});

describe('favourite tabs', () => {
  it("opens a favourite's own tab, brings it back wherever it browsed, and keeps it out of the list", () => {
    let state = open(NO_TABS, BROWSER_OWNER, 'https://github.com/pulls').state;
    const fav = openTab(state, BROWSER_OWNER, 'https://github.com/pulls', { id: 'f1', now: 1, seq: 1, favoriteId: 'gh' });
    // A plain tab on the same address is not the favourite's: the tile gets a tab of its own.
    expect(fav.id).toBe('f1');
    state = updateTab(fav.state, 'f1', { url: 'https://github.com/estruyf/seshboard' });
    const again = openTab(state, BROWSER_OWNER, 'https://github.com/pulls', { id: 'f2', now: 2, seq: 2, favoriteId: 'gh' });
    expect(again.id).toBe('f1');
    expect(favoriteTab(again.state, 'gh')?.url).toBe('https://github.com/estruyf/seshboard');
    expect(listedTabs(again.state, BROWSER_OWNER).map((t) => t.favoriteId)).toEqual([null]);
    // And opening the address the plain way shows the plain tab, not the favourite's.
    expect(open(again.state, BROWSER_OWNER, 'https://github.com/pulls').id).not.toBe('f1');
  });

  it('links a tab to a favourite (unpinned: the tile keeps it now) and back', () => {
    let state = open(NO_TABS, BROWSER_OWNER, 'https://a.test/').state;
    const id = state.tabs[0]!.id;
    state = pinTab(state, id);
    state = linkFavorite(state, id, 'fa');
    expect(state.tabs[0]).toMatchObject({ favoriteId: 'fa', pinned: false });
    expect(listedTabs(state, BROWSER_OWNER)).toEqual([]);
    state = linkFavorite(state, id, null);
    expect(listedTabs(state, BROWSER_OWNER).map((t) => t.id)).toEqual([id]);
  });
});

describe('closeTabButton', () => {
  const tab = (over: Partial<Parameters<typeof closeTabButton>[0]> = {}) => {
    const r = open(NO_TABS, BROWSER_OWNER, 'https://a.test/');
    return { ...updateTab(r.state, r.id, { title: 'GitHub' }).tabs[0]!, ...over };
  };

  it('names the tab and says Close tab', () => {
    expect(closeTabButton(tab(), { selected: false, asking: false })).toEqual({ label: 'Close GitHub', tooltip: 'Close tab', shortcut: false });
  });

  it('names ⌘W only on the tab in front, which is the one it closes', () => {
    expect(closeTabButton(tab(), { selected: true, asking: false }).shortcut).toBe(true);
    expect(closeTabButton(tab(), { selected: false, asking: false }).shortcut).toBe(false);
  });

  it('says a pinned tab needs a second click after the first', () => {
    expect(closeTabButton(tab({ pinned: true }), { selected: true, asking: true })).toMatchObject({ label: 'Close GitHub (pinned)', tooltip: 'Close pinned tab' });
  });
});
