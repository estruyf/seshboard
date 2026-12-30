import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionRequest } from '@seshboard/protocol/client';

vi.hoisted(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) });
});
const { useHosts } = await import('./hostsStore.ts');
const { usePermissionDrafts } = await import('./permissionDraftsStore.ts');

const drafts = () => usePermissionDrafts.getState();
const request = (requestId: string): PermissionRequest => ({ requestId, sessionId: 'chat', toolName: 'Bash', toolUseId: 'call', input: {}, title: null, description: null, decisionReason: null, blockedPath: null, alwaysLabel: null, agentId: null, createdAt: 5 });
const waiting = (...ids: string[]) => useHosts.setState({ permissions: new Map(ids.map((id) => [id, request(id)])) });

beforeEach(() => {
  waiting('a', 'b');
  usePermissionDrafts.setState({ questions: new Map(), feedback: new Map(), fields: new Map(), answering: new Map(), kept: new Map() });
});

describe('one request with two cards', () => {
  it('takes one answer: a second one, from either card, is not sent', () => {
    expect([drafts().begin('a', false), drafts().begin('a', false), drafts().begin('b', false)]).toEqual([true, false, true]);
  });

  it('can be answered again when the answer was not taken', () => {
    drafts().begin('a', false);
    drafts().failed('a');
    expect(drafts().begin('a', false)).toBe(true);
  });

  it('is over in both when it is answered, here or elsewhere', () => {
    drafts().begin('a', false);
    drafts().setField('a', 'picks', { model: 'x' });
    drafts().setField('a', 'ticks', 1);
    expect(drafts().fields.get('a')).toEqual({ picks: { model: 'x' }, ticks: 1 });
    waiting('b');
    expect([drafts().answering.size, drafts().fields.size]).toEqual([0, 0]);
  });
});

describe('what you typed on a card', () => {
  it('is kept for its chat when the request goes without it', () => {
    drafts().setFeedback('a', ' Use the other branch ');
    drafts().setFeedback('b', 'Not yet');
    waiting('b');
    expect([...drafts().kept]).toEqual([['a', { sessionId: 'chat', text: 'Use the other branch', call: { toolUseId: 'call', subagent: false, createdAt: 5 } }]]);
    expect([...drafts().feedback]).toEqual([['b', 'Not yet']]);
    drafts().dropKept('a');
    expect(drafts().kept.size).toBe(0);
  });

  it('is not kept when your answer carried it, and is when you allowed', () => {
    drafts().setFeedback('a', 'Use the other branch');
    drafts().begin('a', true);
    drafts().setFeedback('b', 'Not yet');
    drafts().begin('b', false);
    waiting();
    expect([...drafts().kept.keys()]).toEqual(['b']);
  });

  it('goes the same way for a card of another kind', () => {
    drafts().setFeedback('q', 'Blue');
    drafts().settle('q', { sessionId: 'chat', call: { createdAt: 1 } });
    expect(drafts().kept.get('q')?.text).toBe('Blue');
  });
});
