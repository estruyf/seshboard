import { EventEmitter } from 'node:events';
import { expect, it } from 'vitest';
import { refusePages } from './ipcSenders.ts';

it('hands main what a window sends, and nothing from a page of the browser', async () => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const ipc = Object.assign(new EventEmitter(), { handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => void handlers.set(channel, listener) });
  const page = {};
  const seen: unknown[] = [];
  // Listeners from before and after are both covered.
  ipc.on('set', (_event, value) => seen.push(value));
  refusePages(ipc as unknown as Electron.IpcMain, (sender) => (sender as unknown) === page);
  ipc.on('set', (_event, value) => seen.push(value));
  ipc.handle('get', (_event, value) => value);

  ipc.emit('set', { sender: page }, 'page');
  ipc.emit('set', { sender: {} }, 'window');
  expect(seen).toEqual(['window', 'window']);
  expect(handlers.get('get')!({ sender: {} }, 1)).toBe(1);
  expect(() => handlers.get('get')!({ sender: page }, 1)).toThrow('Not from a window.');
});
