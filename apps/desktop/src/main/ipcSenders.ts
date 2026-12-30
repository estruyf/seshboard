import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent } from 'electron';

/**
 * Keeps the browser's pages out of every `ipcMain` handler, whatever it checks itself. A page's scripts can't send to
 * main, but Electron gives the process of every page's main frame a way to, with or without a preload, and a page that
 * broke out of its renderer could use it. It covers `ipcMain` only: Electron's own channels, which also hand that
 * process main's environment, don't pass here. Call before the first `ipcMain.handle`.
 */
export function refusePages(ipc: Pick<IpcMain, 'emit' | 'handle'>, isPage: (sender: Electron.WebContents) => boolean): void {
  const emit = ipc.emit.bind(ipc);
  // Electron hands every message over with `emit`.
  ipc.emit = (channel, event: IpcMainEvent, ...args) => !isPage(event.sender) && emit(channel, event, ...args);
  const handle = ipc.handle.bind(ipc);
  ipc.handle = (channel, listener) =>
    handle(channel, (event: IpcMainInvokeEvent, ...args) => {
      if (isPage(event.sender)) throw new Error('Not from a window.');
      return listener(event, ...args);
    });
}
