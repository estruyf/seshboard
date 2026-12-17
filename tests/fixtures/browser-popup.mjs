// Electron supplies the native host in the demo. Stand in only for the browser APIs, not the popup or its grants.
import { connect } from '../../apps/browser-extension/src/lib/connection.ts';

const page = { id: 1, active: true, title: 'Popup smoke page', url: 'http://127.0.0.1:4329/cart' };
const event = { addListener() {}, removeListener() {} };
window.chrome ??= {};
window.chrome.debugger = { attach: async () => {}, detach: async () => {}, sendCommand: async () => {}, onEvent: event, onDetach: event };
window.outgoing = [];
// Keep the same background grant while the smoke step continues after revealing the session.
window.close = () => {};
window.browser = {
  permissions: { contains: async () => true, request: async () => true },
  runtime: {
    getManifest: () => ({ permissions: ['debugger'] }),
    connectNative() {
      let receive;
      return {
        onMessage: { addListener(fn) { receive = fn; queueMicrotask(() => fn({ type: 'status', state: 'connected' })); } },
        onDisconnect: event,
        postMessage(message) { window.outgoing.push({ message, receive }); },
        disconnect() {},
      };
    },
    sendMessage: (request) => tabs.sharing(request, background),
  },
  tabs: { query: async () => [page], get: async () => page, sendMessage: async () => [], onRemoved: event, onAttached: event, onUpdated: event },
  action: { setBadgeText: async () => {} },
  scripting: { executeScript: async ({ args }) => [{ documentId: 'demo', result: args ? { text: '', error: false } : '' }] },
};
const background = connect();
let tabs;
async function start() {
  tabs = await import('../../apps/browser-extension/src/lib/tabSharing.ts');
  tabs.watchShares(background);
  await import('../../apps/browser-extension/src/popup/index.tsx');
}
void start();
