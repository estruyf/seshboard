import { RpcError, type CompanionTarget, type TabMode } from '@seshboard/protocol/companion-client';
import type { Connection } from './connection.ts';
import { SessionGroups } from './sessionGroups.ts';
import { sharedPage, type PageCommand, type ShareReply, type ShareRequest } from './sharedPage.ts';

interface Share {
  tabId: number;
  id: string;
  origin: string;
  label: string;
  mode: TabMode;
  target: CompanionTarget;
  conn: Connection;
}
const shares = new Map<number, Share>();
const groups = new SessionGroups();

async function execute({ tabId, id, origin }: Share, command: PageCommand) {
  const [frame] = await browser.scripting.executeScript({
    target: { tabId },
    func: sharedPage as unknown as () => void,
    args: [id, origin, command],
  });
  const result = frame?.result;
  if (!result || typeof result !== 'object' || !('text' in result) || typeof result.text !== 'string' || !('error' in result) || typeof result.error !== 'boolean') {
    throw new Error('The page changed or cannot be read. Share it again.');
  }
  return { text: result.text, error: result.error };
}

async function stop(share: Share, notify = true, closed = false): Promise<void> {
  if (shares.get(share.tabId) !== share) return;
  shares.delete(share.tabId);
  void groups.remove(share.tabId, closed);
  // @ts-expect-error Both browsers take null to restore the global badge; the polyfill only types strings.
  void browser.action.setBadgeText({ tabId: share.tabId, text: null }).catch(() => {});
  if (notify) await share.conn.client.call('tabs.stop', { id: share.id });
}

/** The background connection outlives the popup. Never accept a grant from a script inside a page. */
export async function sharing(request: ShareRequest, conn: Connection): Promise<ShareReply> {
  const { tabId } = request;
  const current = shares.get(tabId);
  if (request.action === 'stop') {
    if (current) await stop(current);
    return { label: null };
  }
  if (current || request.action !== 'share') return current ? { label: current.label, mode: current.mode, target: current.target } : { label: null };
  const url = new URL(request.url);
  if (!['http:', 'https:'].includes(url.protocol) || conn.state().kind !== 'connected') throw new Error('Open a website and connect to Seshboard first.');
  const mode = request.mode === 'control' ? 'control' : 'read';
  const target = request.target;
  const share: Share = { tabId, id: crypto.randomUUID(), origin: url.origin, label: request.label || (target.kind === 'session' ? target.sessionId : target.cwd), target, mode, conn };
  shares.set(tabId, share);
  try {
    const tab = await browser.tabs.get(tabId);
    if (!tab.active || tab.url !== request.url) throw new Error('Reopen the extension on the page you want to share.');
    await execute(share, { tool: 'attach', mode });
    if (shares.get(tabId) !== share) throw new Error('Tab sharing stopped.');
    await browser.action.setBadgeText({ tabId, text: target.kind === 'new' ? 'WAIT' : mode === 'control' ? 'FULL' : 'READ' });
    if (shares.get(tabId) !== share) throw new Error('Tab sharing stopped.');
    const grant = { id: share.id, origin: share.origin, mode: share.mode };
    const reply = target.kind === 'new'
      ? await conn.client.call('tabs.prepare', { ...grant, cwd: target.cwd })
      : await conn.client.call('tabs.share', { ...grant, sessionId: target.sessionId });
    if (mode === 'control' && reply.mode !== mode) {
      await stop(share);
      throw new Error('Update Seshboard to use Full control.');
    }
    if (shares.get(tabId) !== share) return { label: null };
    if (target.kind === 'session') void groups.add(tabId, target.sessionId, share.label);
    return { label: share.label, mode, target: share.target };
  } catch (error) {
    await stop(share, false);
    if (error instanceof RpcError && error.code === 'METHOD_NOT_FOUND') {
      throw new Error('The connected app does not support tab sharing. Update and restart Seshboard, or connect the extension to Seshboard Dev.');
    }
    throw error;
  }
}

/** Route each request back to its original document, even when another tab is in front. */
export function watchShares(conn: Connection): void {
  const find = (id: string) => [...shares.values()].find((share) => share.conn === conn && share.id === id);
  conn.onState((state) => {
    if (state.kind !== 'connected') for (const share of shares.values()) if (share.conn === conn) void stop(share, false);
  });
  conn.client.on('tabs.stopped', ({ id }) => {
    const share = find(id);
    if (share) void stop(share, false);
  });
  conn.client.on('tabs.linked', ({ id, sessionId }) => {
    const share = find(id);
    if (!share || share.target.kind !== 'new') return;
    share.target = { kind: 'session', sessionId };
    share.label = sessionId;
    void groups.add(share.tabId, sessionId, share.label);
    void browser.action.setBadgeText({ tabId: share.tabId, text: share.mode === 'control' ? 'FULL' : 'READ' }).catch(console.error);
  });
  conn.client.on('tabs.open', ({ id, requestId, url }) => {
    const share = find(id);
    const open = async () => {
      if (!share || share.mode !== 'control' || share.target.kind !== 'session') throw new Error('Choose a tab shared with Full control.');
      const address = new URL(url);
      if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password) throw new Error('Use an HTTP or HTTPS address without credentials.');
      const source = await browser.tabs.get(share.tabId);
      if (find(id) !== share || !source.url || new URL(source.url).origin !== share.origin) throw new Error('The original tab is no longer shared.');
      const opened = await browser.tabs.create({ windowId: source.windowId, url: address.href, active: true });
      if (opened.id !== undefined && find(id) === share) await groups.add(opened.id, share.target.sessionId, share.label);
      return 'Opened a new browser tab. Ask the user to choose Share this tab in the Seshboard extension for this session, then call shared_tabs. Do not open another copy.';
    };
    void open().then(
      (text) => conn.client.call('tabs.result', { requestId, text, error: false }),
      (error: unknown) => conn.client.call('tabs.result', { requestId, text: error instanceof Error ? error.message : String(error), error: true }),
    ).catch(console.error);
  });
  const run = (id: string, requestId: string, command: Exclude<PageCommand, { tool: 'attach' }>) => {
    const share = find(id);
    if (!share || share.target.kind !== 'session') return;
    void execute(share, command).then(
      async (result) => {
        if (find(id) === share) await conn.client.call('tabs.result', { requestId, ...result });
      },
      () => stop(share),
    ).catch(console.error);
  };
  conn.client.on('tabs.read', ({ id, requestId, tool, offset }) => {
    if (tool === 'read' || tool === 'snapshot') run(id, requestId, { tool, offset });
  });
  conn.client.on('tabs.act', ({ id, requestId, action }) => {
    if (find(id)?.mode !== 'control' || !['click', 'type', 'press'].includes(action.tool)) {
      void conn.client.call('tabs.result', { requestId, error: true, text: 'Full control is not available for this action.' }).catch(console.error);
      return;
    }
    run(id, requestId, action);
  });
}

function forget(tabId: number, closed = false): void {
  const share = shares.get(tabId);
  if (share) void stop(share, true, closed).catch(console.error);
}
browser.tabs.onRemoved.addListener((tabId) => {
  if (shares.has(tabId)) forget(tabId, true);
  else void groups.remove(tabId, true);
});
browser.tabs.onAttached.addListener((tabId) => {
  const share = shares.get(tabId);
  void groups.remove(tabId, true);
  if (share?.target.kind === 'session') void groups.add(tabId, share.target.sessionId, share.label);
});
browser.tabs.onUpdated.addListener((tabId, change) => {
  if (change.groupId !== undefined) groups.changed(tabId, change.groupId);
  if (change.status === 'loading' || change.url) forget(tabId);
});
