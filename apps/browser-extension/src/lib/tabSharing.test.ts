import { afterEach, expect, it, vi } from 'vitest';
import type { BrowserHostMessage } from '@seshboard/protocol/companion-client';
import { connect } from './connection.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('keeps inspection tied to live Chromium Full control shares', async () => {
  const event = { addListener() {}, removeListener() {} };
  const attach = vi.fn(async () => {});
  const detach = vi.fn(async () => {});
  const sendCommand = vi.fn(async () => {});
  vi.stubGlobal('chrome', { debugger: { attach, detach, sendCommand, onEvent: event, onDetach: event } });
  const url = 'https://example.org/';
  let receive!: (message: BrowserHostMessage) => void;
  vi.stubGlobal('browser', {
    runtime: {
      getManifest: () => ({ permissions: ['debugger'] }),
      connectNative: () => ({
        onMessage: { addListener(fn: typeof receive) { receive = fn; } },
        onDisconnect: event,
        postMessage(frame: BrowserHostMessage) {
          if (frame.type === 'wire' && frame.message.kind === 'request') {
            receive({ type: 'wire', message: { kind: 'response', id: frame.message.id, ok: true, result: { mode: 'control' } } });
          }
        },
      }),
    },
    tabs: { get: async () => ({ active: true, url }), onRemoved: event, onUpdated: event, onAttached: event },
    scripting: { executeScript: async () => [{ documentId: 'doc', result: { text: '', error: false } }] },
    action: { setBadgeText: async () => {} },
  });
  const { sharing, watchShares } = await import('./tabSharing.ts');
  const conn = connect();
  receive({ type: 'status', state: 'connected', appVersion: '1' });
  watchShares(conn);
  const base = { type: 'tabSharing' as const, tabId: 1 };
  const grant = { ...base, action: 'share' as const, mode: 'control' as const, label: 'Demo', url };
  const live = await sharing({ ...grant, target: { kind: 'session', sessionId: 'one' } }, conn);
  expect(sendCommand).toHaveBeenCalledWith({ tabId: 1 }, 'Network.enable');
  const current = { ...base, id: live.id! };
  expect(detach).not.toHaveBeenCalled();
  await sharing({ ...current, action: 'level', mode: 'read' }, conn);
  expect(detach).toHaveBeenCalledTimes(1);
  expect(attach).toHaveBeenCalledTimes(1);
  await sharing({ ...current, action: 'level', mode: 'control' }, conn);
  expect(sendCommand).toHaveBeenCalledTimes(2);
  await sharing({ ...current, action: 'stop' }, conn);
  expect(detach).toHaveBeenCalledTimes(2);
  const draft = await sharing({ ...grant, target: { kind: 'new', cwd: '/demo' } }, conn);
  expect(attach).toHaveBeenCalledTimes(2);
  receive({ type: 'wire', message: { kind: 'event', name: 'tabs.linked', payload: { id: draft.id, sessionId: 'two' } } });
  await vi.waitFor(() => expect(sendCommand).toHaveBeenCalledTimes(3));
});

it('shares only agent-created tabs when opted in, with a fresh ID and the parent session', async () => {
  const event = { addListener() {}, removeListener() {} };
  const source = 'http://localhost:4329/';
  const url = 'https://example.org/blog';
  let destination = url;
  let next = 1;
  const messages: string[] = [];
  let receive!: (message: BrowserHostMessage) => void;
  const inherits: unknown[] = [];
  const execute = vi.fn(async () => [{ documentId: 'child-document', result: 3 }]);
  let siteAccess = true;
  vi.stubGlobal('browser', {
    runtime: {
      getManifest: () => ({ optional_permissions: ['userScripts'] }),
      connectNative: () => ({
        onMessage: { addListener(fn: typeof receive) { receive = fn; } },
        onDisconnect: event,
        postMessage(frame: BrowserHostMessage) {
          if (frame.type !== 'wire' || frame.message.kind !== 'request') return;
          const { method, params, id } = frame.message;
          if (method === 'tabs.inherit') inherits.push(params);
          if (method === 'tabs.result' && params && typeof params === 'object' && 'text' in params) messages.push(String(params.text));
          receive({ type: 'wire', message: { kind: 'response', id, ok: true, result: { mode: 'control' } } });
        },
      }),
    },
    permissions: { contains: async () => siteAccess },
    tabs: {
      get: async (id: number) => ({ active: true, windowId: 1, url: id === 1 ? source : destination, status: 'complete' }),
      create: async () => ({ id: ++next }),
      onRemoved: event, onUpdated: event, onAttached: event,
    },
    scripting: { executeScript: async () => [{ documentId: 'child-document', result: { text: '', error: false } }] },
    userScripts: { execute },
    action: { setBadgeText: async () => {} },
  });
  const { sharing, watchShares } = await import('./tabSharing.ts');
  const conn = connect();
  receive({ type: 'status', state: 'connected', appVersion: '1' });
  watchShares(conn);
  const target = { kind: 'session' as const, sessionId: 'one' };
  const parent = await sharing({ type: 'tabSharing', tabId: 1, action: 'share', mode: 'control', label: 'Test', target, url: source }, conn);
  const open = async (requestId: string) => {
    const count = messages.length;
    receive({ type: 'wire', message: { kind: 'event', name: 'tabs.open', payload: { id: parent.id, url, requestId } } });
    await vi.waitFor(() => expect(messages).toHaveLength(count + 1));
    return sharing({ type: 'tabSharing', tabId: next, action: 'status', url }, conn);
  };
  expect((await open('manual')).target).toBeUndefined();
  await sharing({ type: 'tabSharing', tabId: 1, action: 'group', id: parent.id!, enabled: true }, conn);
  const child = await open('approved');
  expect(child).toMatchObject({ target, mode: 'control', shareOpened: true });
  expect(child.id).not.toBe(parent.id);
  expect(messages[1]).toContain(child.id);
  destination = 'https://unrelated.example/';
  expect((await open('redirected')).target).toBeUndefined();
  expect(inherits).toEqual([{ requestId: 'approved', id: child.id, origin: 'https://example.org' }]);

  const script = 'document.querySelectorAll("article").length';
  const propose = (requestId: string) => receive({ type: 'wire', message: { kind: 'event', name: 'tabs.act', payload: { id: child.id, requestId, action: { tool: 'evaluate', script } } } });
  propose('run');
  await vi.waitFor(() => expect(messages.at(-1)).toBe('3'));
  expect(execute).toHaveBeenCalledWith({ target: { tabId: 3, documentIds: ['child-document'] }, js: [{ code: script }], world: 'USER_SCRIPT', worldId: 'run' });
  propose('again');
  await vi.waitFor(() => expect(messages.slice(-2)).toEqual(['3', '3']));
  siteAccess = false;
  propose('disabled');
  await vi.waitFor(() => expect(messages.at(-1)).toContain('grant Firefox access'));
  siteAccess = true;
  await sharing({ type: 'tabSharing', action: 'level', tabId: 3, id: child.id!, mode: 'read' }, conn);
  propose('read-only');
  await vi.waitFor(() => expect(messages.at(-1)).toContain('Full control is not available'));
  expect(execute).toHaveBeenCalledTimes(2);
});
