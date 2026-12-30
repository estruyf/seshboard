import { contextBridge } from 'electron';
import { noPasskeys } from './noPasskeys.ts';

// The preload of the browser's pages, before their scripts, in every frame. It gives a page nothing: a page is never
// to be trusted. On Windows the system has its own passkey windows, so passkeys are left alone there.
if (process.platform !== 'win32') contextBridge.executeInMainWorld({ func: noPasskeys });
