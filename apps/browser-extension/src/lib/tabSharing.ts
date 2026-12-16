import { RpcError, type CompanionTarget, type TabMode } from '@seshboard/protocol/companion-client';
import type { Connection } from './connection.ts';
import { SessionGroups } from './sessionGroups.ts';
import { getFromPage, SharedDebugger } from './sharedNetwork.ts';
import { openedTabOrigins, scriptPermissions, sharedPage, type PageCommand, type ShareReply, type ShareRequest } from './sharedPage.ts';

interface Share {
  tabId: number;
  documentId?: string;
  id: string;
  origin: string;
  label: string;
  mode: TabMode;
  target: CompanionTarget;
  conn: Connection;
  group: { shareOpened: boolean };
  since?: number;
  lastRead?: number;
}
const shares = new Map<number, Share>();
const debuggers = new Map<Share, SharedDebugger>();
const starting = new WeakMap<Share, Promise<void>>();
const networkErrors = new WeakMap<Share, string>();

function createDebugger(share: Share) {
  const connection = new SharedDebugger(share.tabId, () => {
    if (debuggers.get(share) === connection) debuggers.delete(share);
  });
  debuggers.set(share, connection);
  return connection;
}

/** Start only when Full control becomes live, never on a status poll or after the user cancels. */
async function startInspection(share: Share) {
  if (share.mode !== 'control' || share.target.kind !== 'session' || !browser.runtime.getManifest().permissions?.includes('debugger')) return;
  if (shares.get(share.tabId) !== share || debuggers.has(share)) return;
  networkErrors.delete(share);
  try {
    if (!share.documentId || typeof chrome === 'undefined' || !chrome.debugger) throw new Error('Chromium debugger access is unavailable.');
    const pending = createDebugger(share).start(true);
    starting.set(share, pending);
    await pending;
  } catch (reason) {
    // The rest of the share is still useful when another debugger owns the tab.
    networkErrors.set(share, `Network inspection could not start: ${reason instanceof Error ? reason.message : String(reason)}`);
  } finally {
    starting.delete(share);
  }
}
const groups = new SessionGroups();
// Fallback when a new tab needs separate confirmation.
const openedBy = new Map<number, { source: Share; site: string; until: number }>();
const site = (url: URL) => `${url.protocol}//${url.host.replace(/^www\./, '')}`;

function status(share: Share): ShareReply {
  const { id, label, mode, target, since, lastRead, group } = share;
  return { id, label, mode, target, since, lastRead, shareOpened: group.shareOpened, networkError: networkErrors.get(share) };
}

async function networkCall(share: Share, requestId: string, action: { get?: string; filter?: string }) {
  let text: string;
  let error = false;
  try {
    await starting.get(share);
    const network = debuggers.get(share);
    if (!network?.ready || !share.documentId) throw new Error(networkErrors.get(share) ?? 'Network inspection is unavailable. Check the shared tab in Chrome or Edge.');
    if (action.get) {
      const [frame] = await browser.scripting.executeScript({
        target: { tabId: share.tabId, documentIds: [share.documentId] },
        func: getFromPage,
        args: [share.origin, action.get],
      });
      if (debuggers.get(share) !== network) throw new Error('Inspection stopped.');
      if (typeof frame?.result !== 'string') throw new Error('GET failed, redirected or timed out.');
      text = frame.result;
    } else text = network.list(action.filter);
  } catch (reason) {
    text = reason instanceof Error ? reason.message : String(reason);
    error = true;
  }
  await share.conn.client.call('tabs.result', { requestId, text: text.slice(0, 24000), error });
}

async function execute(share: Share, command: PageCommand) {
  const { tabId, id, origin } = share;
  const [frame] = await browser.scripting.executeScript({
    target: { tabId },
    func: sharedPage as unknown as () => void,
    args: [id, origin, command],
  });
  const result = frame?.result;
  if (!result || typeof result !== 'object' || !('text' in result) || typeof result.text !== 'string' || !('error' in result) || typeof result.error !== 'boolean') {
    throw new Error('The page changed or cannot be read. Share it again.');
  }
  if (command.tool === 'attach') share.documentId = frame.documentId;
  return { text: result.text, error: result.error };
}

async function evaluate(share: Share, requestId: string, script: string) {
  if (!share.documentId) throw new Error('The original document is unavailable.');
  if (browser.runtime.getManifest().permissions?.includes('debugger')) {
    await starting.get(share);
    if (shares.get(share.tabId) !== share || share.mode !== 'control') throw new Error('Full control ended.');
    const existing = debuggers.get(share);
    if (existing && !existing.ready) throw new Error('Another debugger operation is in progress.');
    const connection = existing ?? createDebugger(share);
    try {
      if (!existing) await connection.start(false);
      return await connection.evaluate(share.documentId, share.origin, script);
    } finally {
      if (!existing) await connection.stop();
    }
  }
  if (!await browser.permissions.contains(scriptPermissions(share.origin)) || !browser.userScripts?.execute) {
    throw new Error('Open the Seshboard extension on the shared tab and grant Firefox access for scripts.');
  }
  if (shares.get(share.tabId) !== share || share.mode !== 'control') throw new Error('Full control ended.');
  const [frame] = await browser.userScripts.execute({
    target: { tabId: share.tabId, documentIds: [share.documentId] },
    world: 'USER_SCRIPT', worldId: requestId, js: [{ code: script }],
  });
  if (!frame || frame.documentId !== share.documentId) throw new Error('The shared document changed.');
  if (frame.error != null) throw new Error(String(frame.error));
  return typeof frame.result === 'string' ? frame.result : JSON.stringify(frame.result) ?? 'undefined';
}

async function runScript(share: Share, requestId: string, script: string) {
  let text: string;
  let error = false;
  try {
    text = await evaluate(share, requestId, script);
    if (shares.get(share.tabId) !== share || share.mode !== 'control') throw new Error('Full control ended.');
  } catch (reason) {
    text = reason instanceof Error ? reason.message : String(reason);
    error = true;
  }
  await share.conn.client.call('tabs.result', { requestId, text: text.length > 24000 ? `${text.slice(0, 23980)}… (truncated)` : text, error });
}

async function stop(share: Share, notify = true, closed = false): Promise<void> {
  if (shares.get(share.tabId) !== share) return;
  shares.delete(share.tabId);
  void debuggers.get(share)?.stop().catch(console.error);
  for (const [tabId, hint] of openedBy) if (hint.source === share) openedBy.delete(tabId);
  void groups.remove(share.tabId, closed);
  // @ts-expect-error Both browsers take null to restore the global badge; the polyfill only types strings.
  void browser.action.setBadgeText({ tabId: share.tabId, text: null }).catch(() => {});
  if (notify) await share.conn.client.call('tabs.stop', { id: share.id });
}

/** The background connection outlives the popup. Never accept a grant from a script inside a page. */
export async function sharing(request: ShareRequest, conn: Connection): Promise<ShareReply> {
  const { tabId } = request;
  const current = shares.get(tabId);
  if (!current && request.action === 'status' && request.url) {
    const hint = openedBy.get(tabId);
    if (hint && hint.source.conn === conn && hint.source.target.kind === 'session' && hint.until > Date.now() && hint.site === site(new URL(request.url))) {
      return { label: null, suggested: { sessionId: hint.source.target.sessionId, label: hint.source.label } };
    }
    openedBy.delete(tabId);
  }
  if ('id' in request && request.id !== current?.id) return current ? status(current) : { label: null };
  if (request.action === 'stop') {
    if (current) await stop(current);
    return { label: null };
  }
  if (request.action === 'group' && current?.mode === 'control') {
    current.group.shareOpened = request.enabled && await browser.permissions.contains({ origins: openedTabOrigins });
    return status(current);
  }
  if (request.action === 'level' && current?.target.kind === 'session' && current.mode !== request.mode) {
    const mode = request.mode === 'control' ? 'control' : 'read';
    try {
      // Block actions until both the original document and its engine grant agree.
      current.mode = 'read';
      await debuggers.get(current)?.stop();
      await execute(current, { tool: 'level', mode });
      await current.conn.client.call('tabs.level', { id: current.id, mode });
      if (shares.get(tabId) !== current) return { label: null };
      current.mode = mode;
      await startInspection(current);
      if (shares.get(tabId) !== current) return { label: null };
      await browser.action.setBadgeText({ tabId, text: mode === 'control' ? 'FULL' : 'READ' });
    } catch (error) {
      await stop(current);
      throw error;
    }
  }
  if (current || request.action !== 'share') return current ? status(current) : { label: null };
  const url = new URL(request.url);
  if (!['http:', 'https:'].includes(url.protocol) || conn.state().kind !== 'connected') throw new Error('Open a website and connect to Seshboard first.');
  const mode = request.mode === 'control' ? 'control' : 'read';
  const target = request.target;
  const group = { shareOpened: mode === 'control' && request.shareOpened === true };
  const share: Share = { tabId, id: crypto.randomUUID(), origin: url.origin, label: request.label || (target.kind === 'session' ? target.sessionId : target.cwd), target, mode, conn, group };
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
    openedBy.delete(tabId);
    if (target.kind === 'session') {
      share.since = Date.now();
      void groups.add(tabId, target.sessionId, share.label);
      await startInspection(share);
      if (shares.get(tabId) !== share) return { label: null };
    }
    return status(share);
  } catch (error) {
    await stop(share, false);
    if (error instanceof RpcError && error.code === 'METHOD_NOT_FOUND') {
      throw new Error('The connected app does not support tab sharing. Update and restart Seshboard, or connect the extension to Seshboard Dev.');
    }
    throw error;
  }
}

/** Wait for the first document, leaving time for the grant before the engine's open call expires. */
function loaded(tabId: number): Promise<string | undefined> {
  return new Promise((resolve) => {
    const finish = (url?: string) => {
      clearTimeout(timer);
      browser.tabs.onUpdated.removeListener(updated);
      browser.tabs.onRemoved.removeListener(removed);
      resolve(url);
    };
    const updated = (id: number, change: { status?: string }, tab: { url?: string }) => {
      if (id === tabId && change.status === 'complete' && tab.url !== 'about:blank') finish(tab.url);
    };
    const removed = (id: number) => { if (id === tabId) finish(); };
    const timer = setTimeout(finish, 7000);
    browser.tabs.onUpdated.addListener(updated);
    browser.tabs.onRemoved.addListener(removed);
    void browser.tabs.get(tabId).then((tab) => updated(tabId, tab, tab), () => finish());
  });
}

/** Only the tab returned by this open, never a tab found by scanning a browser group. */
async function inherit(source: Share, tabId: number, address: URL, requestId: string): Promise<string | null> {
  const allowed = () => shares.get(source.tabId) === source && source.mode === 'control' && source.group.shareOpened;
  if (!allowed()) return null;
  if (!await browser.permissions.contains({ origins: openedTabOrigins })) {
    source.group.shareOpened = false;
    return null;
  }
  const url = await loaded(tabId);
  if (!url || !allowed() || shares.has(tabId) || openedBy.get(tabId)?.source !== source) return null;
  const destination = new URL(url);
  if (destination.origin !== address.origin || destination.username || destination.password) return null;
  const child: Share = { ...source, tabId, id: crypto.randomUUID(), origin: address.origin, since: Date.now(), lastRead: undefined };
  shares.set(tabId, child);
  try {
    await execute(child, { tool: 'attach', mode: 'control' });
    if (!allowed() || shares.get(tabId) !== child) throw new Error('Sharing stopped while opening the tab.');
    await browser.action.setBadgeText({ tabId, text: 'FULL' });
    await source.conn.client.call('tabs.inherit', { requestId, id: child.id, origin: child.origin });
    await startInspection(child);
    if (!allowed() || shares.get(tabId) !== child) throw new Error('Sharing stopped while opening the tab.');
    openedBy.delete(tabId);
    return child.id;
  } catch (error) {
    await stop(child, false);
    await source.conn.client.call('tabs.stop', { id: child.id });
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
    share.since = Date.now();
    share.label = sessionId;
    void startInspection(share);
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
      if (find(id) !== share || share.mode !== 'control' || !source.url || new URL(source.url).origin !== share.origin) throw new Error('The original tab is no longer shared.');
      const opened = await browser.tabs.create({ windowId: source.windowId, url: address.href, active: true });
      if (opened.id !== undefined && find(id) === share) {
        openedBy.set(opened.id, { source: share, site: site(address), until: Date.now() + 5 * 60_000 });
        await groups.add(opened.id, share.target.sessionId, share.label);
        try {
          const childId = await inherit(share, opened.id, address, requestId);
          if (childId) return `Opened and shared ${address.origin} with this session in Full control. Use sharedTab "${childId}" to read, snapshot or interact with the new tab.`;
        } catch (error) {
          return `The tab opened but sharing failed: ${error instanceof Error ? error.message : String(error)}. Ask the user to share it manually. Do not open another copy.`;
        }
      }
      return 'Opened a new browser tab. It is not shared yet. To read it, ask the user to open the Seshboard extension on that tab and confirm Share live with this session. Read only is enough. Then call shared_tabs, not open.';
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
        if (find(id) !== share) return;
        if (!result.error && (command.tool === 'read' || command.tool === 'snapshot')) share.lastRead = Date.now();
        await conn.client.call('tabs.result', { requestId, ...result });
      },
      () => stop(share),
    ).catch(console.error);
  };
  conn.client.on('tabs.read', ({ id, requestId, tool, offset }) => {
    if (tool === 'read' || tool === 'snapshot') run(id, requestId, { tool, offset });
  });
  conn.client.on('tabs.act', ({ id, requestId, action }) => {
    const share = find(id);
    if (share?.mode !== 'control' || share.target.kind !== 'session' || !['click', 'type', 'press', 'evaluate', 'shared_network'].includes(action.tool)) {
      void conn.client.call('tabs.result', { requestId, error: true, text: 'Full control is not available for this action.' }).catch(console.error);
      return;
    }
    if (action.tool === 'shared_network') {
      void networkCall(share, requestId, action).catch(console.error);
      return;
    }
    if (action.tool === 'evaluate') {
      void runScript(share, requestId, action.script).catch(console.error);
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
  openedBy.delete(tabId);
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
