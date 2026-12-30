import { contextBridge } from 'electron';
import { noPasskeys } from './noPasskeys.ts';

// The preload of the browser's pages, before their scripts, where they have no passkeys (`lacksPasskeys`). It gives a
// page nothing: a page is never to be trusted.
contextBridge.executeInMainWorld({ func: noPasskeys });
