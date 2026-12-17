import { describe, expect, it, vi } from 'vitest';
import { fakeVibeServer, session } from './vibeFakes.ts';
import { vibeSessionSource } from './vibeSource.ts';
import type { HistoryItem } from './vibeProtocol.ts';

const A = 'vibe-session-a';
const B = 'vibe-session-b';
const C = 'vibe-session-c';

const page = (items: ReturnType<typeof session>[], nextCursor: string | null) => ({ items, nextCursor });

const historyItem = (id: string, turnId: string, text: string): HistoryItem => ({ id, turnId, createdAt: 1_762_400_000_000, type: 'message', role: 'user', content: [{ type: 'text', text }] });

describe('vibeSessionSource', () => {
  it('lists every page, leaves out subagents and archived sessions (a fork has a parent too and stays), and names an unnamed session by its first prompt', async () => {
    const pages: Record<string, ReturnType<typeof page>> = {
      first: page([session(A, { title: 'Parser fix' }), session(B, { parentSessionId: A })], 'c2'),
      c2: page([session(C, { archivedAt: 1, title: 'Old one' }), session('vibe-session-d', { title: null, preview: '  ' }), session('vibe-session-e', { cwd: '' })], null),
    };
    const server = fakeVibeServer({ 'session/list': ({ cursor }) => pages[cursor ?? 'first']! });
    const listed = await vibeSessionSource(server, { subagent: (id) => id === B }).list();
    expect(listed.map((s) => s.sessionId)).toEqual([A, 'vibe-session-e']);
    expect(listed[0]).toEqual({
      sessionId: A,
      provider: 'vibe',
      summary: 'Parser fix',
      customTitle: 'Parser fix',
      firstPrompt: `Prompt of ${A.slice(0, 4)}`,
      lastModified: 1_762_400_100_000,
      createdAt: 1_762_400_000_000,
      cwd: '/work/app',
      origin: 'cli',
    });
    // No title: the preview is the name, and an empty folder is no folder.
    expect(listed[1]).toMatchObject({ summary: `Prompt of ${'vibe-session-e'.slice(0, 4)}` });
    expect(listed[1]).not.toHaveProperty('customTitle');
    expect(listed[1]).not.toHaveProperty('cwd');
    expect(server.calls.map((c) => (c.params as { cursor: string | null }).cursor)).toEqual([null, 'c2']);
    for (const { params } of server.calls) expect(params).toMatchObject({ includeArchived: false, limit: 500 });
  });

  it('stops at a cursor that repeats', async () => {
    const server = fakeVibeServer({ 'session/list': () => page([session(A)], 'same') });
    expect((await vibeSessionSource(server).list()).map((s) => s.sessionId)).toEqual([A]);
    expect(server.calls).toHaveLength(2);
  });

  it('keeps the last list when Vibe fails, and logs once until it works again', async () => {
    const log = vi.fn();
    let fail = true;
    const server = fakeVibeServer({
      'session/list': () => {
        if (fail) throw new Error('vibe is not installed');
        return page([session(A)], null);
      },
    });
    const source = vibeSessionSource(server, { log });
    expect(await source.list()).toEqual([]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(await source.list()).toEqual([]);
    expect(log).toHaveBeenCalledTimes(1);
    fail = false;
    expect((await source.list()).map((s) => s.sessionId)).toEqual([A]);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('answers from the last list while no journal file changed, and asks again when one did', async () => {
    let files = 'one';
    let now = 1_000;
    const server = fakeVibeServer({ 'session/list': () => page([session(A)], null) });
    const source = vibeSessionSource(server, { changes: () => files, now: () => now });
    await source.list();
    expect(server.calls).toHaveLength(1);
    await source.list();
    expect(server.calls).toHaveLength(1);
    files = 'two';
    await source.list();
    expect(server.calls).toHaveLength(2);
    // Old, even when nothing changed.
    now += 11 * 60_000;
    await source.list();
    expect(server.calls).toHaveLength(3);
  });

  it('lists a fork (a parent, no spawn key) and not a subagent (a spawn key), by what the session says about itself', async () => {
    const server = fakeVibeServer({ 'session/list': () => page([session(A), session(B, { parentSessionId: A }), session(C, { parentSessionId: A })], null) });
    // B is a fork, C a subagent; a session that can't be told stays listed.
    const source = vibeSessionSource(server, { subagent: (id) => id === C });
    expect((await source.list()).map((s) => s.sessionId)).toEqual([A, B]);
    expect(await source.info(B)).toMatchObject({ sessionId: B });
    expect(await source.info(C)).toBeUndefined();
    const unknown = vibeSessionSource(fakeVibeServer({ 'session/list': () => page([session(A), session(B, { parentSessionId: A })], null) }));
    expect((await unknown.list()).map((s) => s.sessionId)).toEqual([A, B]);
  });

  it('reads one session, and none that is a subagent or archived', async () => {
    const server = fakeVibeServer({
      'session/list': ({ cursor }) => (cursor ? page([], null) : page([session(A), session(B, { parentSessionId: A }), session(C, { archivedAt: 1 })], null)),
    });
    const source = vibeSessionSource(server, { subagent: (id) => id === B });
    expect(await source.info(A)).toMatchObject({ sessionId: A, provider: 'vibe' });
    expect(await source.info(B)).toBeUndefined();
    expect(await source.info(C)).toBeUndefined();
    expect(await source.info('unknown')).toBeUndefined();
  });

  it('reads every page of a transcript, with the session model on the replies', async () => {
    const pages: Record<string, { items: HistoryItem[]; nextCursor: string | null }> = {
      first: { items: [historyItem('a1', 't1', 'Hello')], nextCursor: 'n' },
      n: { items: [{ id: 'a2', turnId: 't2', createdAt: 1, type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Hi' }] }], nextCursor: null },
    };
    const server = fakeVibeServer({
      'session/list': () => page([session(A, { model: 'mistral-large-latest' })], null),
      'session/history/list': ({ page: p }) => pages[p?.cursor ?? 'first']!,
    });
    const out = await vibeSessionSource(server).messages(A);
    expect(out.map((m) => m.uuid)).toEqual(['t1~a1', 't2~a2']);
    expect(out[1]!.message).toMatchObject({ model: 'mistral-large-latest' });
    expect(server.calls.map((c) => c.params)).toEqual([
      { cursor: null, includeArchived: false, limit: 500 },
      { sessionId: A, page: { cursor: null, limit: 500, direction: 'forward' } },
      { sessionId: A, page: { cursor: 'n', limit: 500, direction: 'forward' } },
    ]);
  });

  it('says so rather than show nothing when a transcript cannot be read', async () => {
    const server = fakeVibeServer({
      'session/list': () => page([session(A)], null),
      'session/history/list': () => {
        throw new Error('the journal is gone');
      },
    });
    await expect(vibeSessionSource(server).messages(A)).rejects.toThrow("Couldn't read this Vibe session: the journal is gone");
  });

  it('renames in Vibe, and the name shows at once even though no journal file changed', async () => {
    let title = 'Parser fix';
    const server = fakeVibeServer({
      'session/list': () => page([session(A, { title })], null),
      'session/rename': ({ title: next }) => {
        title = next;
        return { title: next, updatedAt: '2025-12-01T10:00:00Z', lastEventId: 9 };
      },
    });
    const source = vibeSessionSource(server, { changes: () => 'same' });
    expect((await source.list())[0]).toMatchObject({ summary: 'Parser fix', customTitle: 'Parser fix' });
    await source.rename!(A, 'A better name');
    const listed = await source.list();
    expect(listed[0]).toMatchObject({ summary: 'A better name', customTitle: 'A better name' });
    // A journal that never changed would otherwise answer from the last list: the rename asked again.
    expect(server.calls.filter((c) => c.method === 'session/list')).toHaveLength(2);
    expect(server.calls.find((c) => c.method === 'session/rename')?.params).toEqual({ sessionId: A, title: 'A better name' });
    await expect(source.info(A)).resolves.toMatchObject({ customTitle: 'A better name' });
  });

  it('forks at the message the person picked, keeping its whole turn, and Edit and resend just before the prompt', async () => {
    const all: HistoryItem[] = [
      historyItem('p1', 't1', 'prompt one'),
      { id: 'r1', turnId: 't1', createdAt: 2, type: 'message', role: 'assistant', content: [{ type: 'text', text: 'reply one' }] },
      historyItem('p2', 't2', 'prompt two'),
    ];
    const forks: Array<Record<string, unknown>> = [];
    const server = fakeVibeServer({
      'session/list': () => page([session(A)], null),
      'session/history/list': () => ({ items: all, nextCursor: null }),
      'session/fork': (params) => {
        forks.push(params);
        return { sourceSessionId: params.sourceSessionId, state: { session: session('vibe-session-fork'), history: [], turns: [] } };
      },
    });
    const source = vibeSessionSource(server);
    // Fork from the first reply: its whole turn (the prompt of t1) is kept.
    await expect(source.fork!(A, 't1~r1')).resolves.toBe('vibe-session-fork');
    expect(forks[0]).toEqual({ sourceSessionId: A, entryId: 'p1', attach: false });
    // Edit and resend the second prompt: the fork ends just before it.
    await expect(source.fork!(A, 't1~p1', { editing: 't2~p2' })).resolves.toBe('vibe-session-fork');
    expect(forks[1]).toEqual({ sourceSessionId: A, entryId: 'p1', attach: false });
    // Nothing of Vibe's own messages: refused with what it says.
    await expect(source.fork!(A, 'other~none')).rejects.toThrow('Vibe can only fork at one of its own messages');
  });
});
