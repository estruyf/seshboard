import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
// By path, so the config's bundler takes the source in (the package's own entry is TypeScript for the app's build).
import { APP_ICON_KEYS, appIconManifest, DEFAULT_APP_ICON, remoteManifestUrl, type WebManifest } from '../../packages/protocol/src/appIcons.ts';
import { VISUAL_PAGE_FILE, visualFrameHtml } from '../../packages/protocol/src/visualPage.ts';
import { CANVAS_PAGE_FILE, canvasPageHtml } from './canvasPage.ts';
import { APP_SLOTS, APPS_PATH, slotOf } from './src/lib/appSite.ts';

/*
 * The remote app (docs/remote-access.md): built into the website, which serves it at /remote/ from Seshboard's own
 * site. One fixed HTTPS address, so a phone pairs once whatever tunnel the computer uses.
 */
const here = import.meta.dirname;
/** The page of a companion's own app, which the site serves at `/apps/` and `/apps/<n>/` (`appSitePlugin`). */
const APP_PAGE = 'app.html';
const outDir = resolve(here, '../../website/public/remote');
const appsDir = resolve(here, '../../website/public/apps');

/**
 * GitHub Pages can't send headers, so the CSP is a meta tag: the app's own files only (and its service worker), and
 * sockets to any `wss://` address (the tunnel), or to this computer while developing. `'self'` in `connect-src` is
 * for `version.json` only, on the app's own site.
 */
const csp = ({ madeManifest }: { madeManifest: boolean }) => [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  // A companion's app makes its manifest itself (`appManifest.ts`): this site must not learn its name.
  madeManifest ? "manifest-src data:" : "manifest-src 'self'",
  // The pages Claude's visuals and canvases run in (`visualPlugin`, `canvasPlugin`), and no other site: neither can send its frame elsewhere.
  "frame-src 'self'",
  // The service worker that shows push notifications (public/sw.js).
  "worker-src 'self'",
  "connect-src 'self' wss: ws://127.0.0.1:* ws://localhost:*",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const cspPlugin: Plugin = {
  name: 'remote-csp',
  apply: 'build',
  transformIndexHtml: (_html, page) => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp({ madeManifest: page.path.endsWith(APP_PAGE) }) }, injectTo: 'head-prepend' }],
};

/**
 * This build's version: the commit it was built from (a build of the same commit is the same app), else the time.
 * The app has it in `import.meta.env.VITE_APP_BUILD`, and `version.json` next to it says what the site serves now, so
 * a Home Screen app that iOS kept suspended knows when to offer Reload (`src/lib/update.ts`).
 */
const build = (() => {
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { cwd: here, encoding: 'utf8' }).trim();
  } catch {
    return Date.now().toString(36);
  }
})();

const versionPlugin: Plugin = {
  name: 'remote-version',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build }) });
  },
};

/**
 * A manifest per app icon colourway (Settings › Appearance › App icon on the computer), made from public/manifest.webmanifest
 * with that colourway's icons, in its folder next to them (`remoteManifestUrl`). Served by the dev server too.
 */
const manifests = () => {
  const base = JSON.parse(readFileSync(resolve(here, 'public/manifest.webmanifest'), 'utf8')) as WebManifest;
  return APP_ICON_KEYS.filter((key) => key !== DEFAULT_APP_ICON).map((key) => ({ fileName: remoteManifestUrl(key), source: `${JSON.stringify(appIconManifest(base, key), null, 2)}\n` }));
};

const appIconPlugin: Plugin = {
  name: 'remote-app-icons',
  generateBundle() {
    for (const manifest of manifests()) this.emitFile({ type: 'asset', ...manifest });
  },
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const path = request.url?.split('?')[0]?.replace(/^\/remote\//, '');
      const manifest = manifests().find((m) => m.fileName === path);
      if (!manifest) return next();
      response.setHeader('Content-Type', 'application/manifest+json');
      response.end(manifest.source);
    });
  },
};

/**
 * The page Claude's visuals are drawn in (`PhoneVisual.tsx`), a file of its own: a `srcdoc` or blob page would take this
 * app's CSP, which runs no inline script. It has the desktop app's policy, in a meta tag, and does nothing unless it is
 * in a sandboxed frame. Served by the dev server too.
 */
const visualPlugin: Plugin = {
  name: 'remote-visual-page',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: VISUAL_PAGE_FILE, source: visualFrameHtml({ phone: true }) });
  },
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      if (request.url?.split('?')[0] !== `/remote/${VISUAL_PAGE_FILE}`) return next();
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(visualFrameHtml({ phone: true }));
    });
  },
};

/** The page canvases run in (`canvasPage.ts`), a file of its own for the same reason. Served by the dev server too. */
const canvasPlugin: Plugin = {
  name: 'remote-canvas-page',
  async generateBundle() {
    this.emitFile({ type: 'asset', fileName: CANVAS_PAGE_FILE, source: await canvasPageHtml() });
  },
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      if (request.url?.split('?')[0] !== `/remote/${CANVAS_PAGE_FILE}`) return next();
      void canvasPageHtml().then((html) => {
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        response.end(html);
      }, next);
    });
  },
};

/**
 * The places for companions' own apps (`src/lib/appSite.ts`): the site is static, so every place gets the same page, next
 * to their service worker, whose scope can then be any of them. Their scripts are the ones in /remote/assets/. Served by
 * the dev server too.
 */
const appSitePlugin: Plugin = {
  name: 'remote-app-site',
  writeBundle() {
    rmSync(appsDir, { recursive: true, force: true });
    mkdirSync(appsDir, { recursive: true });
    renameSync(resolve(outDir, APP_PAGE), resolve(appsDir, 'index.html'));
    for (let slot = 1; slot <= APP_SLOTS; slot++) cpSync(resolve(appsDir, 'index.html'), resolve(appsDir, String(slot), 'index.html'));
    cpSync(resolve(here, 'app-site/sw.js'), resolve(appsDir, 'sw.js'));
  },
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const path = request.url?.split('?')[0] ?? '';
      if (path === `${APPS_PATH}sw.js`) {
        response.setHeader('Content-Type', 'text/javascript');
        return void response.end(readFileSync(resolve(here, 'app-site/sw.js'), 'utf8'));
      }
      if (path !== APPS_PATH && slotOf(path) === null) return next();
      void server.transformIndexHtml(`/${APP_PAGE}`, readFileSync(resolve(here, APP_PAGE), 'utf8')).then((html) => {
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        response.end(html);
      }, next);
    });
  },
};

export default defineConfig(({ command }) => ({
  base: '/remote/',
  plugins: [react(), tailwindcss(), cspPlugin, versionPlugin, appIconPlugin, visualPlugin, canvasPlugin, appSitePlugin],
  // Empty while developing: there is no version.json to compare with, so nothing offers Reload.
  define: { 'import.meta.env.VITE_APP_BUILD': JSON.stringify(command === 'build' ? build : '') },
  server: { port: 5199, strictPort: true },
  build: {
    outDir,
    rollupOptions: { input: [resolve(here, 'index.html'), resolve(here, APP_PAGE)] },
    emptyOutDir: true,
    minify: true,
  },
}));
