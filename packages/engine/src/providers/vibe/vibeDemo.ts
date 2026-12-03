import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { VibeAppServer, VibeAppServerOptions } from './vibeAppServer.ts';
import type { VibeBinary } from './vibeBinary.ts';
import { vibeJournalDir, vibeSessionsDir } from './vibeFiles.ts';
import type { VibeLatestVersion } from './vibeUpdate.ts';
import type { HistoryItem, Methods, VibeSessionItem } from './vibeProtocol.ts';

/**
 * A made-up Mistral Vibe for the demo home (the smoke test and the screenshots), in the process: installed, signed in
 * with the system's keyring, and an app-server that answers from the demo's journal files and the conversations
 * below. Starting or continuing a session refuses (`VIBE_DEMO_REFUSAL`), as Vibe is read-only here. Nothing is
 * spawned, nothing ships as a file, and nothing ever reaches a real Vibe.
 */

/** One made-up session: its id (its journal folder's name), what it is called, and its conversation. */
export interface DemoVibeSession {
  id: string;
  title: string | null;
  preview: string;
  model: string;
  /** How long it took, so `createdAt` is this much before the journal file's time. */
  minutes: number;
  history(cwd: string): HistoryItem[];
}

const message = (id: string, turnId: string, at: number, role: 'user' | 'assistant', text: string): HistoryItem => ({ id, turnId, createdAt: at * 1000, type: 'message', role, content: [{ type: 'text', text }] });

const effect = (id: string, turnId: string, at: number, toolName: string, input: unknown, status: string, outputText: string): HistoryItem => ({ id, turnId, createdAt: at * 1000, type: 'effect', detail: { toolName, input }, state: { status, outputText } });

/** The demo's Vibe sessions, on acme-store. */
export const VIBE_DEMO_SESSIONS: readonly DemoVibeSession[] = [
  {
    id: '5f1d2c3a-7b8e-4a90-9c1d-2e3f4a5b6c01',
    title: 'Split the checkout total into lines',
    preview: 'Break the checkout total down into a line per item',
    model: 'mistral-large-latest',
    minutes: 8,
    history: (cwd) => [
      message('h1', 't1', 1, 'user', 'Break the checkout total down into a line per item'),
      message('h2', 't1', 2, 'assistant', "I'll look at how the total is computed first."),
      effect('h3', 't1', 3, 'read_file', { path: join(cwd, 'src', 'checkout', 'total.ts') }, 'completed', 'export function total(items) {\n  return items.reduce((sum, i) => sum + i.price, 0);\n}\n'),
      effect('h4', 't1', 5, 'edit', { path: join(cwd, 'src', 'checkout', 'total.ts'), old_string: 'return items.reduce((sum, i) => sum + i.price, 0);', new_string: 'return items.map((i) => ({ label: i.name, amount: i.price }));' }, 'completed', `Updated ${join(cwd, 'src', 'checkout', 'total.ts')}`),
      message('h5', 't1', 7, 'assistant', 'The total now comes back as one line per item, with its label and amount.'),
    ],
  },
  {
    id: '5f1d2c3a-7b8e-4a90-9c1d-2e3f4a5b6c02',
    title: null,
    preview: 'Why does the cart test time out?',
    model: 'mistral-small-latest',
    minutes: 4,
    history: (cwd) => [
      message('h1', 't1', 1, 'user', 'Why does the cart test time out?'),
      effect('h2', 't1', 2, 'bash', { command: 'npx vitest run src/cart' }, 'completed', 'FAIL src/cart/cart.test.ts > keeps the cart\nTest timed out in 5000ms.\n'),
      message('h3', 't1', 4, 'assistant', 'The test waits on a cart update that only fires after the debounce; fake the timers and it passes at once.'),
    ],
  },
];

/** A journal file's first line, as Vibe writes it (the demo app-server reads the folder from it). */
export function vibeDemoJournalLine(sessionItem: Pick<DemoVibeSession, 'id' | 'model'>, cwd: string, time: Date): string {
  return `${JSON.stringify({ kind: 'session', id: sessionItem.id, cwd, model: sessionItem.model, createdAt: time.toISOString() })}\n`;
}

const list = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/** The demo's journal files under `logs/session/unified/<id>/journal/`, by session id: what the app-server lists. */
function journals(vibeHomeDir: string): Map<string, string> {
  const found = new Map<string, string>();
  const dir = vibeSessionsDir(vibeHomeDir);
  for (const id of list(dir)) {
    const files = list(vibeJournalDir(dir, id)).filter((name) => name.endsWith('.jsonl'));
    const file = files.at(-1);
    if (file) found.set(id, join(vibeJournalDir(dir, id), file));
  }
  return found;
}

/** A demo session as `session/list` gives it, from its journal file (moved to the Trash: gone). */
function sessionOf(demo: DemoVibeSession, file: string): VibeSessionItem | undefined {
  try {
    const head = JSON.parse(readFileSync(file, 'utf8').split('\n')[0]!) as { cwd?: string; model?: string };
    const updatedAt = Math.floor(statSync(file).mtimeMs);
    return {
      id: demo.id,
      title: demo.title,
      preview: demo.preview,
      cwd: head.cwd ?? '',
      createdAt: updatedAt - demo.minutes * 60_000,
      updatedAt,
      model: head.model ?? demo.model,
      parentSessionId: null,
      rootSessionId: demo.id,
      archivedAt: null,
      tokenUsage: null,
    };
  } catch {
    return undefined;
  }
}

/** What the demo's Vibe says when asked to start or continue a session. */
export const VIBE_DEMO_REFUSAL = 'The demo has no Vibe to run sessions';

/** The in-process app-server: answers the read methods for the demo sessions that have a journal file in `VIBE_HOME`. */
function demoAppServer(options: VibeAppServerOptions): VibeAppServer {
  const sessions = async (): Promise<VibeSessionItem[]> => {
    const home = (await options.env()).VIBE_HOME;
    if (!home) return [];
    const files = journals(home);
    return VIBE_DEMO_SESSIONS.flatMap((demo) => {
      const file = files.get(demo.id);
      const item = file ? sessionOf(demo, file) : undefined;
      return item ? [item] : [];
    }).sort((a, b) => b.updatedAt - a.updatedAt);
  };
  const find = async (sessionId: string) => {
    const item = (await sessions()).find((s) => s.id === sessionId);
    if (!item) throw new Error(`no journal found for session id ${sessionId}`);
    return item;
  };
  const answer = async (method: keyof Methods, params: Record<string, unknown>): Promise<unknown> => {
    switch (method as string) {
      case 'setup/status':
        return { hasApiKey: true, activeCredentialSource: 'os_keyring', activeModel: 'mistral-large-latest' };
      case 'session/list':
        return { items: await sessions(), nextCursor: null };
      // The model catalogue New session shows: two models, the large one with thinking levels.
      case 'config/read':
        return {
          config: {
            models: [
              { name: 'Mistral Large', alias: 'mistral-large-latest', displayName: 'Mistral Large', thinkingLevels: ['off', 'low', 'medium', 'high'] },
              { name: 'Mistral Small', alias: 'mistral-small-latest', displayName: 'Mistral Small', thinkingLevels: ['off'] },
            ],
            activeModel: null,
          },
        };
      case 'session/history/list': {
        const item = await find(String(params.sessionId));
        const demo = VIBE_DEMO_SESSIONS.find((d) => d.id === item.id)!;
        return { items: demo.history(item.cwd ?? ''), nextCursor: null };
      }
      default:
        // Starting or continuing a session refuses: Vibe is read-only here, and a smoke run never reaches a real Vibe.
        throw new Error(VIBE_DEMO_REFUSAL);
    }
  };
  return {
    request: (method, params) => answer(method, params as Record<string, unknown>) as never,
    onNotification: () => () => {},
    handleRequests: () => {},
    onExit: () => () => {},
    hold: () => () => {},
    pid: () => null,
    dispose: async () => {},
  };
}

/** The demo's Vibe CLI version. */
const DEMO_VERSION = '3.2.0';

/** The made-up Vibe, as `ProviderOptions['vibe']`. */
export function demoVibe(): { binary: () => Promise<VibeBinary>; createAppServer: (options: VibeAppServerOptions) => VibeAppServer; latestVersion: VibeLatestVersion } {
  return { binary: async () => ({ path: '/demo/bin/vibe', version: DEMO_VERSION, appServer: '/demo/bin/vibe-app-server' }), createAppServer: demoAppServer, latestVersion: async () => DEMO_VERSION };
}
