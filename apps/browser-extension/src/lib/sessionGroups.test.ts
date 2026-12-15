import { afterEach, expect, it, vi } from 'vitest';
import { SessionGroups } from './sessionGroups.ts';

afterEach(() => vi.unstubAllGlobals());

function fixture() {
  const tabs = [
    { windowId: 1, groupId: -1, pinned: false },
    { windowId: 1, groupId: -1, pinned: false },
    { windowId: 2, groupId: -1, pinned: false },
    { windowId: 1, groupId: -1, pinned: false },
  ];
  let next = 10;
  const update = vi.fn();
  vi.stubGlobal('browser', {
    tabs: {
      get: async (id: number) => tabs[id],
      group: async ({ tabIds, groupId }: { tabIds: number; groupId?: number }) => {
        tabs[tabIds].groupId = groupId ?? next++;
        return tabs[tabIds].groupId;
      },
      ungroup: async (id: number) => { tabs[id].groupId = -1; },
    },
    tabGroups: { update },
  });
  return { tabs, update, groups: new SessionGroups() };
}

it('groups concurrent shares by session and window, not title', async () => {
  const { groups, tabs, update } = fixture();
  await Promise.all(['one', 'one', 'one', 'two'].map((id, i) => groups.add(i, id, 'Review')));
  expect(tabs.map((tab) => tab.groupId)).toEqual([10, 10, 11, 12]);
  expect(update).toHaveBeenCalledTimes(3);
  await groups.remove(0);
  expect(tabs.map((tab) => tab.groupId)).toEqual([-1, 10, 11, 12]);
});

it('leaves pinned tabs, existing groups and manual moves alone', async () => {
  const { groups, tabs } = fixture();
  tabs[0].pinned = true;
  tabs[1].groupId = 42;
  await Promise.all([0, 1, 3].map((i) => groups.add(i, 'one', 'Review')));
  tabs[3].groupId = 42;
  await Promise.all([0, 1, 3].map((i) => groups.remove(i)));
  expect(tabs.map((tab) => tab.groupId)).toEqual([-1, 42, -1, 42]);
});

it('keeps a newly opened tab with its source until shared with a different session', async () => {
  const { groups, tabs } = fixture();
  await groups.add(0, 'one', 'Review');
  await groups.add(1, 'one', 'Review');
  expect(tabs[1].groupId).toBe(tabs[0].groupId);
  await groups.add(1, 'two', 'Write');
  expect(tabs[1].groupId).not.toBe(tabs[0].groupId);
});

it('does not reuse a group after its last shared tab was dragged out', async () => {
  const { groups, tabs } = fixture();
  await groups.add(0, 'one', 'Review');
  tabs[0].groupId = -1;
  groups.changed(0, -1);
  await groups.add(1, 'one', 'Review');
  expect(tabs[1].groupId).toBe(11);
});
