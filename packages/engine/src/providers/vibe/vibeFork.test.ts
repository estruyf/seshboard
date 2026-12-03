import { vibeMessages } from './vibeEvents.ts';
import { describe, expect, it } from 'vitest';
import { vibeEditAnchor, vibeForkAnchor } from './vibeFork.ts';
import type { HistoryItem } from './vibeProtocol.ts';

const S = 'vibe-session-a';
const message = (id: string, turnId: string, role: 'user' | 'assistant', text: string): HistoryItem => ({ id, turnId, createdAt: 1, type: 'message', role, content: [{ type: 'text', text }] });
const effect = (id: string, turnId: string): HistoryItem => ({ id, turnId, createdAt: 2, type: 'effect', detail: { toolName: 'bash', input: { command: 'ls' } } });

/** A turn of Vibe's: the prompt, a tool call and the reply. */
const turn = (n: number, turnId: string): HistoryItem[] => [message(`p${n}`, turnId, 'user', `prompt ${n}`), effect(`t${n}`, turnId), message(`r${n}`, turnId, 'assistant', `reply ${n}`)];

const uuid = (item: HistoryItem) => `${item.turnId}~${item.id}`;

const items = (n = 3): HistoryItem[] => Array.from({ length: n }, (_, i) => turn(i + 1, `turn-${i + 1}`)).flat();

describe('vibeForkAnchor', () => {
  it('anchors at the user message of the picked message\'s turn, so the fork keeps the whole turn', () => {
    const all = items();
    expect(vibeForkAnchor(all, uuid(all[2]!)).id).toBe('p1');
    // Forking at a prompt anchors there.
    expect(vibeForkAnchor(all, uuid(all[0]!)).id).toBe('p1');
    expect(vibeForkAnchor(all, uuid(all[6]!)).id).toBe('p3');
  });

  it('refuses a message of no entry here', () => {
    expect(() => vibeForkAnchor(items(), 'other~none')).toThrow('Vibe can only fork at one of its own messages');
  });
});

describe('vibeEditAnchor', () => {
  it('anchors at the user message before the prompt\'s own, so the prompt\'s turn is left out', () => {
    const all = items();
    expect(vibeEditAnchor(all, uuid(all[3]!)).id).toBe('p1');
    expect(vibeEditAnchor(all, uuid(all[6]!)).id).toBe('p2');
  });

  it('refuses the first prompt: there is nothing before it to keep', () => {
    const first = message('p1', 'turn-1', 'user', 'first');
    expect(() => vibeEditAnchor([first], uuid(first))).toThrow('There is nothing before the first message to keep');
  });

  it('refuses a prompt that was sent into a running turn (steered)', () => {
    const all = items(1);
    const steered = message('p1b', 'turn-1', 'user', 'one more thing');
    expect(() => vibeEditAnchor([...all, steered], uuid(steered))).toThrow('sent while Vibe was working');
  });

  it('refuses what is not a prompt of this session', () => {
    expect(() => vibeEditAnchor(items(), 'other~none')).toThrow('Vibe can only fork at one of its own messages');
  });
});

describe('a session that is itself a fork (copied entries without turn ids)', () => {
  const copied = (n: number): HistoryItem[] => [
    { id: `p${n}`, turnId: null, createdAt: 1, type: 'message', role: 'user', content: [{ type: 'text', text: `prompt ${n}` }] } as never,
    { id: `r${n}`, turnId: null, createdAt: 2, type: 'message', role: 'assistant', content: [{ type: 'text', text: `reply ${n}` }] } as never,
  ];
  const forked = [...copied(1), ...copied(2), ...copied(3)];
  // The id the transcript gives each entry, which is what Fork and Edit send back.
  const id = (item: HistoryItem) => vibeMessages([item])[0]!.uuid;

  it('anchors a fork at the prompt before the picked reply', () => {
    expect(vibeForkAnchor(forked, id(forked[3]!)).id).toBe('p2');
  });

  it('edits a copied prompt: the fork ends just before it', () => {
    expect(vibeEditAnchor(forked, id(forked[4]!)).id).toBe('p2');
  });
});
