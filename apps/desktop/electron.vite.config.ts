import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

const here = import.meta.dirname;
// Workspace packages ship TypeScript source, so they must be bundled rather than required at runtime.
const workspacePackages = ['@seshboard/engine', '@seshboard/protocol', '@seshboard/canvas'];

/** The commit being built, for Settings → About and the About panel. Empty when git isn't there. */
function shortCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: here, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return process.env.GITHUB_SHA?.slice(0, 7) ?? '';
  }
}

/** Strict CSP for production builds (dev needs inline scripts for React Fast Refresh). */
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  // Claude's visuals, each in a sandboxed frame from main (VISUAL_SCHEME in packages/protocol/src/visuals.ts).
  "frame-src 'self' seshboard-visual:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const cspPlugin: Plugin = {
  name: 'seshboard-csp',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' },
  ],
};

/**
 * A build for the smoke test (`npm run smoke`, `smoke:demo`) counts renders (`apps/ui/src/lib/renderCounts.ts`) and lets the
 * smoke driver reach the stores; every other build (dev, dist) compiles both out. The smoke scripts build through
 * `node --run build`, which leaves npm's `npm_lifecycle_event` (`smoke`, `smoke:demo`) as it is.
 */
const smokeBuild = /^smoke/.test(process.env.npm_lifecycle_event ?? '');

export default defineConfig({
  main: {
    define: { __SESHBOARD_COMMIT__: JSON.stringify(shortCommit()) },
    build: {
      externalizeDeps: { exclude: workspacePackages },
      rollupOptions: {
        input: {
          index: resolve(here, 'src/main/index.ts'),
          // Runs in an Electron utilityProcess, off the main thread.
          engine: resolve(here, 'src/engine/index.ts'),
          // The engine's thread that notices when the engine is stuck.
          'stall-watcher': resolve(here, 'src/engine/stallWatcher.ts'),
          // The visualize MCP server agents start (Seshboard's binary run as Node, over stdio).
          visualize: resolve(here, 'src/visualize/index.ts'),
          // The browser MCP server agents start: its calls go to the engine over a local socket.
          'browser-mcp': resolve(here, 'src/browserMcp/index.ts'),
          // The orchestrator MCP server an orchestrator's agent starts: its calls go to the engine the same way.
          'orchestrator-mcp': resolve(here, 'src/orchestratorMcp/index.ts'),
          // What starts a project's canvas, and the SDK it imports as `@seshboard/canvas` (docs/canvases.md).
          'canvas-runner': resolve(here, '../../packages/canvas/src/runner.ts'),
          'canvas-sdk': resolve(here, '../../packages/canvas/src/index.ts'),
          // The browser extension's native messaging host: copied out of the app when installed, so it takes no shared chunks.
          'browser-host': resolve(here, 'src/browserHost/index.ts'),
        },
      },
    },
  },
  preload: {
    build: {
      externalizeDeps: { exclude: workspacePackages },
      rollupOptions: {
        input: {
          index: resolve(here, 'src/preload/index.ts'),
          // The browser's pages (`guardPartition`), not the app's windows.
          page: resolve(here, 'src/preload/page.ts'),
        },
        // Sandboxed preloads must be CommonJS, and can't load a chunk of their own: the two share no code.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(here, '../ui'),
    plugins: [react(), tailwindcss(), cspPlugin],
    define: { __RENDER_COUNTS__: JSON.stringify(smokeBuild) },
    build: {
      outDir: resolve(here, 'out/renderer'),
      // Smaller bundle parses faster at startup; main and engine stay readable for stack traces.
      minify: true,
      rollupOptions: { input: resolve(here, '../ui/index.html') },
    },
  },
});
