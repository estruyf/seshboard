/**
 * Vega, a companion of the made-up computer (`scripts/remote-demo.ts`) that works on another computer: one request that
 * started a session on a computer this one is paired with, and one on a computer it is no longer paired with. There
 * only while a smoke step asks for it (`elsewhere` in the demo's folder).
 */
import type { NamedCompanion, TranscriptMessage } from '@seshboard/protocol';

export const VEGA = 'demo-vega';
export const VEGA_CHAT = 'a0000000-0000-4000-8000-0000000000e0';
/** The demo's own working session, which the other made-up computer has too. */
export const VEGA_JOB = 'a0000000-0000-4000-8000-000000000004';
export const VEGA_ROOT = 'vega-request';
const GONE = 'remote:not-paired:a0000000-0000-4000-8000-000000000001';

export const vegaSession = { id: VEGA_CHAT, title: 'Vega', root: '/demo/.seshboard/companions/vega', branch: 'main', minutesAgo: 3, state: 'idle' as const };

/** `computerId`: the paired computer's id here, for the session's key. */
export const vega = (base: object, now: number, computerId: string): NamedCompanion => {
  const startedFrom = { key: VEGA_ROOT, excerpt: 'Move the login form on the other computers.' };
  return {
    ...base,
    id: VEGA,
    name: 'Vega',
    projects: null,
    sessionId: VEGA_CHAT,
    folder: vegaSession.root,
    started: [
      { sessionId: `remote:${computerId}:${VEGA_JOB}`, title: 'Move the login form there', projectRoot: '/demo/tideline', startedAt: now - 9 * 60_000, kind: 'worker', lane: 0, startedFrom },
      { sessionId: GONE, title: 'Try it on the old Mac', projectRoot: '/demo/tideline', startedAt: now - 8 * 60_000, kind: 'worker', lane: 1, startedFrom },
    ],
    rules: [],
    agent: 'Claude Code',
    lookAvailable: true,
    look: { kind: 'off' },
    lastLookAt: null,
    nextLookAt: null,
    looking: false,
    looks: [],
    suggestions: [],
    questions: [],
    appearance: 'face',
    body: 'blob',
    color: 'orange',
    voice: 'calm',
    persona: '',
  } as unknown as NamedCompanion;
};

export function vegaTranscript(now: number, computerId: string): TranscriptMessage[] {
  let n = 0;
  const message = (role: 'user' | 'assistant', minutesAgo: number, block: object, uuid = `vega-${++n}`): TranscriptMessage => ({ uuid, role, timestamp: now - minutesAgo * 60_000, parentToolUseId: null, model: null, blocks: [block as never] });
  const start = (title: string, key: string, minutesAgo: number) => {
    const id = `vega-t${++n}`;
    return [
      message('assistant', minutesAgo, { type: 'tool_use', id, name: 'mcp__seshboard__start_session', input: { title, prompt: '…' }, truncated: false }),
      message('user', minutesAgo, { type: 'tool_result', toolUseId: id, isError: false, text: `The user allowed it. Started "${title}" as session ${key}.`, truncated: false }),
    ];
  };
  return [
    message('user', 10, { type: 'text', text: 'Move the login form on the other computers.' }, VEGA_ROOT),
    ...start('Move the login form there', `remote:${computerId}:${VEGA_JOB}`, 9),
    ...start('Try it on the old Mac', GONE, 8),
    message('assistant', 7, { type: 'text', text: 'Both are on their way.' }),
  ];
}
