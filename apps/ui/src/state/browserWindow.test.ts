import { expect, it, vi } from 'vitest';
import type { BrowserMessageItem } from '@seshboard/protocol/client';
import { useBrowserPopoutsSync } from './browserWindow.ts';
import { useDrafts } from './draftsStore.ts';

// The stores read the window as they load.
vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {}, location: { search: '' } }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useEffect: (run: () => void) => run() }));

it('gives the box what the main window sends, which takes the focus only when it comes to the front', () => {
  let send: (sessionId: string, item: BrowserMessageItem) => void = () => {};
  const off = () => () => {};
  vi.stubGlobal('window', { seshboard: { onBrowserPopoutsChanged: off, onBrowserReturned: off, onBrowserMessage: (listener: typeof send) => ((send = listener), () => {}) } });
  useBrowserPopoutsSync();
  const item = { kind: 'text' as const, text: '', items: [{ kind: 'text' as const, source: 'selection' as const, label: 'Post', text: 'Hello' }], soft: true };
  send('s1', { ...item, front: false });
  expect([useDrafts.getState().drafts.s1?.context?.length, useDrafts.getState().focus]).toEqual([1, null]);
  send('s1', item);
  expect(useDrafts.getState().focus?.key).toBe('s1');
});
