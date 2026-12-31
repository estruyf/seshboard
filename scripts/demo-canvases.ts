/**
 * The canvases of the made-up computer (`scripts/remote-demo.ts`), run by the real canvas host: the test dashboard
 * (`tests/fixtures/dashboard-canvas`) as Coach's own "This week" and in one session, a canvas nobody trusted yet
 * ("Training log" sends Coach what you save there, `host.send`, with the real question and its answer)
 * ("Race plan"; a file `trust-canvases` in the demo's folder trusts it), and one that ends with an error ("Broken").
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { CompanionSession, TranscriptMessage } from '@seshboard/protocol';
import { CanvasHost, canvasTrustKey, findCanvases } from '../packages/engine/src/canvas/canvasHost.ts';
import { CanvasCalls, type CanvasCallsDeps } from '../packages/engine/src/canvas/canvasCalls.ts';
import { CanvasSender } from '../packages/engine/src/canvas/canvasSend.ts';
import { CanvasSendAllows } from '../packages/engine/src/canvas/canvasSendAllows.ts';
import type { SharedCanvases } from '../packages/engine/src/remote/remoteHub.ts';

const root = join(import.meta.dirname, '..');
const sdk = join(root, 'packages/canvas/src');

/** `owns`: whose chat has it as its own. `reaches`: the sessions with canvases. `coach`: whom Training log writes to, and how a message gets there. */
export function demoCanvases(dir: string, owns: string, reaches: readonly string[], changed: () => void, coach: { id: string; name: string; db: DatabaseSync; deliver(message: string): void }): { shared: SharedCanvases; stop(): Promise<void> } {
  const folder = join(dir, 'training');
  const dashboard = readFileSync(join(root, 'tests/fixtures/dashboard-canvas/canvas.mjs'), 'utf8');
  for (const [id, source] of Object.entries({
    'this-week': dashboard.replaceAll('Training week', 'This week'),
    'race-plan': dashboard.replaceAll('Training week', 'Race plan'),
    'training-log': readFileSync(join(root, 'tests/fixtures/send-canvas/canvas.mjs'), 'utf8'),
    broken: "import { canvas, serve } from '@seshboard/canvas';\nserve(canvas({ api: 1, name: 'Broken', description: 'Ends with an error', open() { throw new Error('The rides file is missing'); } }));\n",
  })) {
    mkdirSync(join(folder, '.seshboard/canvases', id), { recursive: true });
    writeFileSync(join(folder, '.seshboard/canvases', id, 'canvas.mjs'), source);
  }
  const companion = { id: coach.id, name: coach.name, paused: false, projects: [folder] };
  const chat = { id: owns, title: coach.name, projectRoot: folder } as CompanionSession;
  const sender = new CanvasSender({
    companions: () => [{ ...companion, sessionId: owns }],
    sessions: () => [chat],
    projectName: () => 'training diary',
    allows: new CanvasSendAllows(coach.db),
    allowed: changed,
    log: () => {},
    now: Date.now,
    deliver: async (_target, message) => (coach.deliver(message), { sessionId: owns, queued: false }),
  });
  // Only what Training log calls; anything else fails as a call of an older Seshboard would.
  const calls = { companions: () => [companion], companionOf: (id: string) => (id === owns ? coach.id : null), sessions: () => [chat], projectRoot: () => folder, send: (caller, params) => sender.send(caller, params), showSession: () => {}, now: Date.now } satisfies Partial<CanvasCallsDeps> as unknown as CanvasCallsDeps;
  const host = new CanvasHost({
    calls: new CanvasCalls(calls),
    projectCompanions: () => [coach.id],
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
      touched: (origin, actor) => void host.touched(origin, actor),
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
