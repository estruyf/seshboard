/**
 * The addresses of companions' own apps (docs/remote-access.md, A companion as its own app). The site is static, so it
 * has a fixed row of places, `/apps/1/`, `/apps/2/`…, all the same page. The phone gives each app a place, and that
 * place's address is the app's scope: the browser then keeps two of them, and the sessions app at `/remote/`, apart. The
 * server only ever sees the number. Pure, so vite.config.ts and the tests read it too.
 */

/** The places the site has; `vite.config.ts` writes a page for each. */
export const APP_SLOTS = 24;
/** The same as `REMOTE_APPS_PATH` in the protocol, which the links the computer makes start with. */
export const APPS_PATH = '/apps/';

/** The place a page is in, or null: the sessions app, or `/apps/` itself. */
export function slotOf(pathname: string): number | null {
  const match = /^\/apps\/([1-9]\d?)\/(?:index\.html)?$/.exec(pathname);
  const slot = match ? Number(match[1]) : null;
  return slot !== null && slot <= APP_SLOTS ? slot : null;
}

/** Which app has which place in this browser, in localStorage: `{ "1": "<app id>" }`. */
export type Places = Record<string, string>;

export function parsePlaces(raw: string | null): Places {
  try {
    const value = JSON.parse(raw ?? 'null') as unknown;
    if (!value || typeof value !== 'object') return {};
    return Object.fromEntries(Object.entries(value).filter(([slot, id]) => slotOf(`${APPS_PATH}${slot}/`) !== null && typeof id === 'string'));
  } catch {
    return {};
  }
}

/** The place for an app: the one it has, else the first free one; null when all are taken. */
export function placeFor(places: Places, appId: string): number | null {
  const own = Object.entries(places).find(([, id]) => id === appId);
  if (own) return Number(own[0]);
  for (let slot = 1; slot <= APP_SLOTS; slot++) if (!places[slot]) return slot;
  return null;
}

/** What differs between the sessions app and a companion's app: its scope, its service worker, and where it keeps things. */
export interface Site {
  base: string;
  worker: string;
  /** The name of its database, and the start of its keys in localStorage. */
  store: string;
}

export function siteOf(pathname: string, remoteBase: string): Site {
  const slot = slotOf(pathname);
  return slot === null ? { base: remoteBase, worker: `${remoteBase}sw.js`, store: 'switchboard-remote' } : { base: `${APPS_PATH}${slot}/`, worker: `${APPS_PATH}sw.js`, store: `seshboard-app-${slot}` };
}

/** This page's. */
export const SITE: Site = siteOf(typeof location === 'undefined' ? '' : location.pathname, import.meta.env?.BASE_URL ?? '/remote/');
