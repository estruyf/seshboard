/*
 * The service worker of a companion's own app (docs/remote-access.md, A companion as its own app), one registration for
 * each app at /apps/<n>/. It only shows notifications: a push from the computer, already under the app's name, with the
 * app's own icon, and a tap that opens the app, at the message it is about. It caches nothing and never touches the network. The sessions app has
 * its own (public/sw.js).
 */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

/** The app's icon, kept by the page (lib/storage.ts); null when there is none. An iPhone uses the Home Screen's itself. */
function icon() {
  const slot = new URL(self.registration.scope).pathname.split('/')[2];
  return new Promise((resolve) => {
    const request = indexedDB.open(`seshboard-app-${slot}`, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('pairing');
    request.onerror = () => resolve(null);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const read = db.transaction('pairing', 'readonly').objectStore('pairing').get('icon');
        read.onsuccess = () => (db.close(), resolve(typeof read.result === 'string' ? read.result : null));
        read.onerror = () => (db.close(), resolve(null));
      } catch {
        db.close();
        resolve(null);
      }
    };
  });
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // Not one of ours: still show something, as browsers require for every push.
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'New message';
  const body = typeof data.line === 'string' ? data.line : '';
  event.waitUntil(
    icon().then((icon) =>
      self.registration.showNotification(title, {
        body,
        // A newer one of its kind takes its place, but one about a message of its own.
        tag: `${data.kind ?? 'app'}:${data.sessionId ?? ''}${typeof data.card === 'string' ? `:${data.card}` : ''}`,
        data: { sessionId: typeof data.sessionId === 'string' ? data.sessionId : null, card: typeof data.card === 'string' ? data.card : null },
        renotify: true,
        ...(icon ? { icon } : {}),
      }),
    ),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { sessionId, card } = event.notification.data || {};
  const query = sessionId && card ? `?s=${encodeURIComponent(sessionId)}&m=${encodeURIComponent(card)}` : '';
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((client) => client.url.startsWith(self.registration.scope));
      if (open) {
        await open.focus();
        if (query) open.postMessage({ type: 'open-card', sessionId, card });
      } else await self.clients.openWindow(new URL(`./${query}`, self.registration.scope).href);
    })(),
  );
});
