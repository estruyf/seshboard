import { appIconBackground, type RemoteLinkApp } from '@seshboard/protocol/remote-client';
import { APPS_PATH } from './appSite.ts';

/**
 * A companion app's web manifest, made in the browser: the site is static and must never learn an app's name or its
 * companion's look, so the manifest is a `data:` address. Pure; `appHead.ts` draws the icons and puts it on the page.
 */

export interface AppIcons {
  /** PNGs as `data:` addresses. */
  icon192: string;
  icon512: string;
  /** With room around the face, for the shapes Android cuts icons in. */
  maskable512: string;
}

export interface AppManifest {
  id: string;
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: 'standalone';
  background_color: string;
  theme_color: string;
  icons: { src: string; sizes: string; type: string; purpose: 'any' | 'maskable' }[];
}

/**
 * The manifest. Its addresses are whole, as a relative one in a `data:` manifest has nothing to start from. `fragment`
 * is the pairing link, only for an iPhone: the app on its Home Screen shares nothing with Safari, so its first start
 * brings the link along. Elsewhere it must be null: Chrome on Android sends the manifest to Google to build the app.
 */
export function appManifest({ app, slot, origin, icons, fragment }: { app: RemoteLinkApp; slot: number; origin: string; icons: AppIcons; fragment: string | null }): AppManifest {
  const scope = new URL(`${APPS_PATH}${slot}/`, origin).href;
  return {
    // The app's own id, so another app that gets this place later isn't taken for this one.
    id: `${scope}?a=${app.id}`,
    name: app.name,
    short_name: app.name,
    start_url: fragment ? `${scope}#${fragment}` : scope,
    scope,
    display: 'standalone',
    background_color: appIconBackground(app),
    theme_color: appIconBackground(app),
    icons: [
      { src: icons.icon192, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: icons.icon512, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: icons.maskable512, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

export const manifestUrl = (manifest: AppManifest): string => `data:application/manifest+json,${encodeURIComponent(JSON.stringify(manifest))}`;
