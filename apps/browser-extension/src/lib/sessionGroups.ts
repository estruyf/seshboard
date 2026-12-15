import { shortTitle } from './payload.ts';

interface Membership {
  sessionId: string;
  windowId: number;
  groupId: number;
}

/** Browser groups are presentation only. A tab opened by the agent is grouped but not shared. */
export class SessionGroups {
  private members = new Map<number, Membership>();
  private pending = Promise.resolve();

  // Two tabs can finish sharing together. Let the first group creation finish before looking it up.
  private enqueue(work: () => Promise<void>): Promise<void> {
    this.pending = this.pending.then(work).catch((error) => console.warn('Could not update the Seshboard tab group', error));
    return this.pending;
  }

  add(tabId: number, sessionId: string, label: string): Promise<void> {
    return this.enqueue(async () => {
      if (!browser.tabs.group || !browser.tabGroups?.update) return;
      const tab = await browser.tabs.get(tabId);
      if (tab.windowId === undefined || tab.pinned) return;
      const previous = this.members.get(tabId);
      if (tab.groupId !== undefined && tab.groupId !== -1) {
        if (previous?.groupId !== tab.groupId || previous.sessionId === sessionId) return;
      }
      const windowId = tab.windowId;
      const existing = [...this.members.values()].find((member) => member.sessionId === sessionId && member.windowId === windowId);
      const groupId = await browser.tabs.group(existing
        ? { tabIds: tabId, groupId: existing.groupId }
        : { tabIds: tabId, createProperties: { windowId } });
      this.members.set(tabId, { sessionId, windowId, groupId });
      if (!existing) {
        const name = label === sessionId ? sessionId.slice(0, 8) : shortTitle(label, 32);
        await browser.tabGroups.update(groupId, { title: `Seshboard: ${name}`, color: 'blue' });
      }
    });
  }

  /** Respect manual regrouping. Never ungroup a tab from a group the user chose. */
  changed(tabId: number, groupId: number): void {
    if (this.members.get(tabId)?.groupId !== groupId) this.members.delete(tabId);
  }

  remove(tabId: number, closed = false): Promise<void> {
    return this.enqueue(async () => {
      const member = this.members.get(tabId);
      this.members.delete(tabId);
      if (!member || closed) return;
      const tab = await browser.tabs.get(tabId);
      if (tab.groupId === member.groupId) await browser.tabs.ungroup(tabId);
    });
  }
}
