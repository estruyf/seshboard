import { COMPANION_COLORS, facePaint, faceSvgContent, isCompanionBody, isCompanionColor } from './companionFaces.ts';

/**
 * The icon of a companion's own app on a phone (docs/remote-access.md, A companion as its own app), drawn by the phone,
 * which makes PNGs of it, and by the desktop's dialog as a preview. Plain TypeScript, for both.
 */
export interface AppIconLook {
  name: string;
  body: string;
  color: string;
  /** Drawn as its first letter. */
  initial?: boolean;
}

const hexColor = (color: string) => COMPANION_COLORS[isCompanionColor(color) ? color : 'violet'].light;

/** The colour behind it: a light tint of the companion's own, or that colour itself behind a letter. */
export function appIconBackground(look: Pick<AppIconLook, 'color' | 'body' | 'initial'>): string {
  const color = hexColor(look.color);
  if (look.initial || !isCompanionBody(look.body)) return color;
  const channel = (at: number) => Math.round(Number.parseInt(color.slice(at, at + 2), 16) * 0.22 + 255 * 0.78).toString(16).padStart(2, '0');
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

const xml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** To the edges, as phones round it themselves. `room`: the part of the side the face takes. */
export function appIconSvg(look: AppIconLook, room = 0.9): string {
  const side = 120 * room;
  const inset = (120 - side) / 2;
  const color = isCompanionColor(look.color) ? look.color : 'violet';
  const inside =
    !look.initial && isCompanionBody(look.body)
      ? `<svg x="${inset}" y="${inset}" width="${side}" height="${side}" viewBox="0 0 120 120">${faceSvgContent(look.body, 'default', 96, facePaint(color, false))}</svg>`
      : `<text x="60" y="60" dy=".35em" text-anchor="middle" font-family="-apple-system,system-ui,sans-serif" font-weight="600" font-size="${side * 0.75}" fill="#fff">${xml([...look.name][0]?.toUpperCase() ?? '')}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="512" height="512"><rect width="120" height="120" fill="${appIconBackground(look)}"/>${inside}</svg>`;
}
