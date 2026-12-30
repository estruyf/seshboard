/**
 * The canvases of the made-up computer (`scripts/remote-demo.ts`), run by the real canvas host: the test dashboard
 * (`tests/fixtures/dashboard-canvas`) as Coach's own "This week" and in one session, a canvas nobody trusted yet
 * ("Race plan"; a file `trust-canvases` in the demo's folder trusts it), and one that ends with an error ("Broken").
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TranscriptMessage } from '@seshboard/protocol';
import { CanvasHost, canvasTrustKey, findCanvases } from '../packages/engine/src/canvas/canvasHost.ts';
import type { SharedCanvases } from '../packages/engine/src/remote/remoteHub.ts';

const root = join(import.meta.dirname, '..');
const sdk = join(root, 'packages/canvas/src');

/** `owns`: whose chat has it as its own. `reaches`: the sessions with canvases. */
export function demoCanvases(dir: string, owns: string, reaches: readonly string[], changed: () => void): { shared: SharedCanvases; stop(): Promise<void> } {
  const folder = join(dir, 'training');
  const dashboard = readFileSync(join(root, 'tests/fixtures/dashboard-canvas/canvas.mjs'), 'utf8');
  for (const [id, source] of Object.entries({
    'this-week': dashboard.replaceAll('Training week', 'This week'),
    'race-plan': dashboard.replaceAll('Training week', 'Race plan'),
    broken: "import { canvas, serve } from '@seshboard/canvas';\nserve(canvas({ api: 1, name: 'Broken', description: 'Ends with an error', open() { throw new Error('The rides file is missing'); } }));\n",
  })) {
    mkdirSync(join(folder, '.seshboard/canvases', id), { recursive: true });
    writeFileSync(join(folder, '.seshboard/canvases', id, 'canvas.mjs'), source);
  }
  const host = new CanvasHost({
    runner: () => ({ command: process.execPath, args: [join(sdk, 'runner.ts'), join(sdk, 'index.ts')], env: {} }),
    projectRoot: () => folder,
    isTrusted: (_root, key) => key !== canvasTrustKey('race-plan', findCanvases(folder).find((c) => c.id === 'race-plan')!.hash) || existsSync(join(dir, 'trust-canvases')),
    trust: () => {},
    changed,
    dataRoot: join(dir, 'canvas-data'),
    home: dir,
  });
  return {
    shared: {
      list: (sessionId) => (reaches.includes(sessionId) ? host.list(folder).canvases.map((c) => ({ ...c, cwd: folder, project: 'training diary', own: sessionId === owns && c.id === 'this-week' })) : []),
      open: (cwd, id) => host.open(cwd, id),
      view: (cwd, id, viewer, viewing) => host.view(cwd, id, viewer, viewing),
    },
    stop: () => host.dispose(),
  };
}

/** What an agent says when you ask to be shown the week: it opens the canvas and names it. */
export function showsCanvas(at: number): TranscriptMessage[] {
  const message = (n: number, role: 'user' | 'assistant', block: object): TranscriptMessage => ({ uuid: `canvas-${at}-${n}`, role, timestamp: at, parentToolUseId: null, model: null, blocks: [block as never] });
  return [
    message(1, 'assistant', { type: 'tool_use', id: `canvas-${at}`, name: 'mcp__seshboard__open_canvas', input: { canvas: 'this-week' }, truncated: false }),
    message(2, 'user', { type: 'tool_result', toolUseId: `canvas-${at}`, isError: false, text: 'Opened beside this session.', truncated: false }),
    message(3, 'assistant', { type: 'text', text: 'Your rides are in **This week**: three so far, 135 km.' }),
  ];
}
