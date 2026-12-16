/*
 * A canvas's icon (docs/canvases.md, #384): a lucide icon by name, from the set below, or `icon.svg` in the canvas's
 * folder, checked and cleaned here before anything draws it. Plain TypeScript, no zod: the engine checks, the window
 * draws (as a CSS mask in the text colour, so it follows light and dark and the selected state like the rail's icons).
 */

/** The lucide icons a canvas can name (`icon: 'newspaper'`): the ones the app ships for canvases. */
export const CANVAS_ICONS = [
  'layout-dashboard',
  'app-window',
  'file-text',
  'newspaper',
  'notebook-pen',
  'pen-line',
  'book-open',
  'image',
  'images',
  'camera',
  'video',
  'music',
  'git-pull-request',
  'git-branch',
  'bug',
  'kanban',
  'list-checks',
  'calendar',
  'clock',
  'chart-bar',
  'chart-line',
  'database',
  'server',
  'terminal',
  'code',
  'globe',
  'mail',
  'message-square',
  'users',
  'bell',
  'star',
  'heart',
  'rocket',
  'package',
  'shopping-cart',
  'wallet',
  'map',
  'compass',
  'palette',
  'sparkles',
  'flask-conical',
  'folder',
  'shield',
  'settings',
] as const;
export type CanvasIconName = (typeof CANVAS_ICONS)[number];

/** How a canvas's icon is drawn: a named lucide icon, a checked SVG, or (null) its letter tile. */
export type CanvasIconInfo = { kind: 'lucide'; name: CanvasIconName } | { kind: 'svg'; svg: string };

/** The file a canvas's own icon is in, next to its `canvas.mjs`. */
export const CANVAS_ICON_FILE = 'icon.svg';
/** The largest `icon.svg` drawn. */
export const CANVAS_ICON_MAX = 8 * 1024;

export const isCanvasIconName = (value: unknown): value is CanvasIconName => typeof value === 'string' && (CANVAS_ICONS as readonly string[]).includes(value);

/** Elements an icon has no use for: they run script, embed content, reach outside, or draw what a line icon doesn't. */
const BANNED = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'audio', 'video', 'image', 'use', 'animate', 'animateMotion', 'animateTransform', 'set', 'text', 'textPath', 'tspan', 'style', 'linearGradient', 'radialGradient', 'pattern', 'filter', 'mask', 'clipPath', 'handler', 'listener'];

/**
 * Checks an `icon.svg` against the guidelines Seshboard can enforce and cleans it: an SVG of at most 8 KB with
 * `viewBox="0 0 24 24"`, without scripts, embedded or outside content, event handlers, text, gradients, filters or
 * stylesheets. Colours are allowed but drawn in the text colour. Returns the cleaned SVG, or why it can't be used.
 */
export function checkCanvasIcon(source: string): { svg: string } | { problem: string } {
  if (new TextEncoder().encode(source).length > CANVAS_ICON_MAX) return { problem: `icon.svg is over ${CANVAS_ICON_MAX / 1024} KB.` };
  let svg = source.trim().replace(/<\?xml[\s\S]*?\?>/i, '').replace(/<!--[\s\S]*?-->/g, '').trim();
  if (/<!DOCTYPE|<!ENTITY|<\?/i.test(svg)) return { problem: 'icon.svg has a DOCTYPE, an entity or a processing instruction.' };
  if (!/^<svg[\s>]/i.test(svg) || !/<\/svg\s*>\s*$/i.test(svg)) return { problem: 'icon.svg is not an SVG.' };
  const open = /^<svg\b[^>]*>/i.exec(svg)?.[0] ?? '';
  if (!/\sviewBox\s*=\s*["']\s*0[\s,]+0[\s,]+24[\s,]+24\s*["']/i.test(open)) return { problem: 'icon.svg needs viewBox="0 0 24 24".' };
  const banned = BANNED.find((name) => new RegExp(`<${name}[\\s/>]`, 'i').test(svg));
  if (banned) return { problem: `icon.svg has a <${banned}> element, which an icon can't use.` };
  if (/\son[a-z-]+\s*=/i.test(svg)) return { problem: 'icon.svg has an event handler.' };
  if (/\s(?:xlink:)?href\s*=\s*["']?(?!#)/i.test(svg)) return { problem: 'icon.svg links outside the picture.' };
  if (/url\(\s*["']?(?!#)/i.test(svg) || /javascript:/i.test(svg) || /@import/i.test(svg)) return { problem: 'icon.svg refers to something outside the picture.' };
  // What is left is drawn as a mask: the shapes' coverage, in the text colour. Dimensions go, so it scales to its box.
  svg = svg.replace(/^<svg\b[^>]*>/i, (tag) => tag.replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, ''));
  if (!/\sxmlns\s*=/.test(svg.slice(0, svg.indexOf('>')))) svg = svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return { svg };
}

/** The data URL an icon is drawn from (a CSS mask). */
export const canvasIconUrl = (svg: string): string => `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
