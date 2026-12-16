import { describe, expect, it } from 'vitest';
import { elsewhereLabel, waitingElsewhere, type ElsewhereRow } from './companionElsewhere.ts';
import type { RowStatus } from './sidebarRows.ts';

const now = 100 * 60_000;
const nova = { id: 'nova', name: 'Nova', sessionId: 'nova-chat', folder: '/home/.seshboard/companions/nova', started: [{ sessionId: 'docs', title: 'Docs', projectRoot: '/p/docs', startedAt: 1, kind: 'worker' as const, lane: 0 }] };
const juno = { id: 'juno', name: 'Juno', sessionId: 'juno-chat', folder: '/home/.seshboard/companions/juno', started: [{ sessionId: 'build', title: 'Windows build check', projectRoot: '/p/app', startedAt: 2, kind: 'worker' as const, lane: 0 }] };
const row = (id: string, patch: Partial<ElsewhereRow> = {}): ElsewhereRow => ({ id, title: id, projectRoot: `/p/${id}`, updatedAt: now - 60_000, archivedAt: null, ...patch });
const name = (root: string) => root.split('/').pop()!;

describe('waitingElsewhere', () => {
  const status: Record<string, RowStatus> = { pr: 'unread', login: 'needs-you', docs: 'needs-you', 'nova-chat': 'unread', quiet: 'idle', running: 'running', 'juno-chat': 'unread', build: 'idle', old: 'unread', 'gone-chat': 'unread' };
  const rows = [row('pr', { updatedAt: now - 2 * 60_000 }), row('login'), row('docs'), row('nova-chat', { projectRoot: nova.folder }), row('quiet'), row('running'), row('juno-chat', { projectRoot: juno.folder, updatedAt: now - 30_000 }), row('build'), row('old', { archivedAt: 1 }), row('far', { remote: {} }), row('gone-chat', { projectRoot: '/home/.seshboard/companions/gone' })];
  const items = waitingElsewhere('nova', [nova, juno], rows, (id) => status[id] ?? (id === 'far' ? 'needs-you' : undefined), [{ requestId: 'r1', sessionId: 'login', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which redirect?' }] }, createdAt: now - 12 * 60_000 }], name, now);

  it('counts reviews, questions and other companions that finished, newest first', () => {
    expect(items.map((i) => [i.title, i.state])).toEqual([
      ['Juno', 'done'],
      ['pr', 'review'],
      ['login', 'question'],
    ]);
    expect(items[2]!.line).toBe('login · asked 12 min ago');
    expect(items[0]!.line).toBe('finished Windows build check');
  });

  it("never counts the companion's own world, done or other computers' sessions, a deleted companion's chat, or what needs nothing", () => {
    const ids = items.map((i) => i.sessionId);
    for (const id of ['nova-chat', 'docs', 'old', 'far', 'quiet', 'running', 'build', 'gone-chat']) expect(ids).not.toContain(id);
  });

  it('shows another companion that asks something as a question, opening the session that asks', () => {
    const asking = waitingElsewhere('nova', [nova, juno], [], (id) => (id === 'build' ? 'needs-you' : undefined), [{ requestId: 'r2', sessionId: 'build', toolName: 'Bash', title: 'Can I run the build?', input: {}, createdAt: now }], name, now);
    expect(asking).toEqual([expect.objectContaining({ kind: 'companion', companionId: 'juno', sessionId: 'build', state: 'question', line: 'Can I run the build?' })]);
  });

  it('is empty when nothing waits, so the chip hides', () => {
    expect(waitingElsewhere('nova', [nova], [row('quiet')], () => 'idle', [], name, now)).toEqual([]);
  });

  it('says how many wait', () => {
    expect(elsewhereLabel(3)).toBe('3 waiting elsewhere');
  });
});
