import { join } from 'node:path';
import { build } from 'esbuild';
import { VISUAL_CDNS, VISUAL_FONT_HOSTS } from '../../packages/protocol/src/visuals.ts';
import { INVALID, inScript } from './src/canvasFrame/rewrite.ts';

/** The page canvases run in on a phone, next to the app (`src/canvasFrame/`, docs/canvases.md, On a phone). */
export const CANVAS_PAGE_FILE = 'canvas.html';

/**
 * What a canvas may do there, for this page and the canvas's frame inside it, which has no policy of its own and so
 * takes this one. It runs what is put into it, and scripts, styles and fonts from the same CDNs as Claude's visuals. It
 * connects to nothing: everything else a canvas asks for goes to its own computer, through the app. The base address
 * can only be one that doesn't exist, so no address in a canvas means a page of this site.
 */
export function canvasPageCsp(): string {
  const cdns = VISUAL_CDNS.join(' ');
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' blob: ${cdns}`,
    `style-src 'unsafe-inline' blob: ${cdns} ${VISUAL_FONT_HOSTS.styles}`,
    `font-src data: blob: ${cdns} ${VISUAL_FONT_HOSTS.files}`,
    'img-src data: blob:',
    'media-src data: blob:',
    'connect-src data: blob:',
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    `base-uri ${INVALID}`,
    "form-action 'none'",
  ].join('; ');
}

const folder = join(import.meta.dirname, 'src/canvasFrame');
const bundle = async (file: string, define: Record<string, string> = {}, globalName?: string): Promise<string> => {
  const { outputFiles } = await build({ entryPoints: [join(folder, file)], bundle: true, write: false, format: 'iife', platform: 'browser', target: 'safari16.4', minify: true, legalComments: 'none', define, ...(globalName ? { globalName } : {}) });
  return outputFiles[0]!.text.trim();
};

/** The whole page: one file, since its own policy lets it load nothing from the site. */
export async function canvasPageHtml(): Promise<string> {
  const inner = `((boot)=>{${await bundle('inner.ts', {}, '__sb')}
__sb.inner(boot)})`;
  const outer = await bundle('outer.ts', { __CANVAS_INNER__: JSON.stringify(inner) });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${canvasPageCsp()}">
<meta name="referrer" content="no-referrer">
<title>Canvas</title>
<style>html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; } iframe { display: block; width: 100%; height: 100%; border: 0; }</style>
</head>
<body>
<script>${inScript(outer)}</script>
</body>
</html>
`;
}
