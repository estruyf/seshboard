import { appIconSvg, type RemoteLinkApp } from '@seshboard/protocol/remote-client';
import { appManifest, manifestUrl, type AppIcons } from './appManifest.ts';

/** Puts a companion app's name, icon and manifest on the page, for the tab and for Add to Home Screen. */

const svgUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

async function png(svg: string, size: number): Promise<string> {
  const image = new Image();
  image.src = svgUrl(svg);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  canvas.getContext('2d')!.drawImage(image, 0, 0, size, size);
  return canvas.toDataURL('image/png');
}

function head<K extends 'link' | 'meta'>(tag: K, by: string, name: string): HTMLElementTagNameMap[K] {
  const found = document.head.querySelector<HTMLElementTagNameMap[K]>(`${tag}[${by}="${name}"]`);
  if (found) return found;
  const made = document.createElement(tag);
  made.setAttribute(by, name);
  return made;
}

export const appIconUrl = (app: RemoteLinkApp): string => svgUrl(appIconSvg(app));

export interface AppHead {
  icon192: string;
}

/**
 * `fragment`: the pairing link, for an iPhone's Safari only (`appManifest`). An iPhone reads a page's manifest once, so
 * the tag goes in whole, after its icons are drawn.
 */
export async function showAppHead(app: RemoteLinkApp, slot: number, fragment: string | null): Promise<AppHead> {
  document.title = app.name;
  const title = head('meta', 'name', 'apple-mobile-web-app-title');
  title.content = app.name;
  document.head.append(title);
  const svg = appIconSvg(app);
  const icon = head('link', 'rel', 'icon');
  icon.type = 'image/svg+xml';
  icon.href = svgUrl(svg);
  document.head.append(icon);
  const [touch, icon192, icon512, maskable512] = await Promise.all([png(svg, 180), png(svg, 192), png(svg, 512), png(appIconSvg(app, 0.68), 512)]);
  const icons: AppIcons = { icon192: icon192!, icon512: icon512!, maskable512: maskable512! };
  const apple = head('link', 'rel', 'apple-touch-icon');
  apple.href = touch!;
  document.head.append(apple);
  const manifest = head('link', 'rel', 'manifest');
  manifest.href = manifestUrl(appManifest({ app, slot, origin: location.origin, icons, fragment }));
  document.head.append(manifest);
  return { icon192: icons.icon192 };
}
