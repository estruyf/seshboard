import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent } from 'electron';

/**
 * Keeps the browser's pages out of every handler of main's, whatever it checks itself. Pages have no way to send to
 * main, but their preload gives each frame's process one (Electron binds it with `nodeIntegrationInSubFrames`), and a
 * page that broke out of its renderer could use it. Call before the first `ipcMain.handle`.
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
