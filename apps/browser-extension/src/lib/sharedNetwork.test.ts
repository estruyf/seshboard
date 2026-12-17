import { afterEach, expect, it, vi } from 'vitest';
import { SharedDebugger, getFromPage } from './sharedNetwork.ts';

afterEach(() => vi.unstubAllGlobals());

it('never runs a script if the original document is gone, and does not enable network capture for scripts', async () => {
  const onEvent = { addListener: vi.fn(), removeListener: vi.fn() };
  const onDetach = { addListener: vi.fn(), removeListener: vi.fn() };
  const sendCommand = vi.fn(async (target, method, params) => {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } };
    if (method === 'Page.createIsolatedWorld') {
      onEvent.addListener.mock.calls[0]![0](target, 'Runtime.executionContextCreated', { context: { name: params.worldName, uniqueId: 'world' } });
    }
  });
  const detach = vi.fn();
  vi.stubGlobal('chrome', { debugger: { attach: vi.fn(), sendCommand, onEvent, onDetach, detach } });
  vi.stubGlobal('browser', { scripting: { executeScript: async () => [{ documentId: 'replacement', frameId: 0, result: 'https://example.org' }] } });
  const connection = new SharedDebugger(1, vi.fn());
  await connection.start(false);
  await expect(connection.evaluate('original', 'https://example.org', 'document.title')).rejects.toThrow('document changed');
  await connection.stop();
  expect(sendCommand.mock.calls.map(([, method]) => method)).not.toContain('Runtime.evaluate');
  expect(sendCommand.mock.calls.map(([, method]) => method)).not.toContain('Network.enable');
  expect(detach).toHaveBeenCalledOnce();
});

it('limits the network log to the selected tab and forgets it when the browser detaches', async () => {
  const onEvent = { addListener: vi.fn(), removeListener: vi.fn() };
  const onDetach = { addListener: vi.fn(), removeListener: vi.fn() };
  const ended = vi.fn();
  vi.stubGlobal('chrome', { debugger: { attach: vi.fn(), sendCommand: vi.fn(), onEvent, onDetach } });
  const network = new SharedDebugger(1, ended);
  await network.start(true);
  const emit = onEvent.addListener.mock.calls[0]![0];
  for (const tabId of [1, 2]) {
    emit({ tabId }, 'Network.requestWillBeSent', { requestId: String(tabId), type: 'Fetch', request: { method: 'GET', url: `https://example.org/api/${tabId}?query=private`, headers: { example: 'private' } } });
    emit({ tabId }, 'Network.responseReceived', { requestId: String(tabId), response: { status: 200 } });
  }
  expect(network.list('API')).toBe('GET 200 Fetch https://example.org/api/1');
  onDetach.addListener.mock.calls[0]![0]({ tabId: 1 });
  expect(ended).toHaveBeenCalledOnce();
  expect(network.list()).not.toContain('/api');
  expect(network.ready).toBe(false);
});

it('only fetches from the shared origin and limits the returned text', async () => {
  const origin = 'https://example.org';
  vi.stubGlobal('location', { origin });
  const fetch = vi.fn(async () => new Response('x'.repeat(20000)));
  vi.stubGlobal('fetch', fetch);
  await expect(getFromPage(origin, 'https://other.example/')).rejects.toThrow('shared site');
  const text = await getFromPage(origin, `${origin}/health`);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith(new URL(`${origin}/health`), expect.objectContaining({ credentials: 'omit', redirect: 'error', mode: 'same-origin' }));
  expect(text).toContain('limit reached');
  expect(text.length).toBeLessThan(17000);
});
