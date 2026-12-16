import { describe, expect, it } from 'vitest';
import type { RemoteSession, RemoteSessions } from '@seshboard/protocol';
import { RemoteReadState } from './remoteReadState.ts';

const session = (id: string, status: RemoteSession['status'], extra: Partial<RemoteSession> = {}): RemoteSession =>
  ({ id, title: `Session ${id}`, projectId: '0123456789abcdef', projectName: 'app', branch: null, status, updatedAt: 1, unread: false, pinned: false, model: null, permissionMode: null, profile: null, ...extra }) as RemoteSession;
const list = (sessions: RemoteSession[], companions: RemoteSessions['companions'] = undefined): RemoteSessions => ({ sessions, prompts: [], ...(companions ? { companions } : {}) });
const unreadOf = (out: RemoteSessions, id: string) => {
  const s = out.sessions.find((x) => x.id === id)!;
  return { unread: s.unread, status: s.status };
};
const innie = (started: string[]) => ({ id: 'innie', name: 'Innie', sessionId: 'chat', projects: 'All projects', paused: false, state: 'idle' as const, working: 0, needsYou: 0, started });

describe('RemoteReadState', () => {
  it('turns a companion job unread when its turn ends, though its computer says it is read (from before 1.6.0-beta.31)', () => {
    const state = new RemoteReadState();
    state.apply('c1', list([session('job', 'working', { startedByCompanion: 'innie' })]));
    const out = state.apply('c1', list([session('job', 'idle', { startedByCompanion: 'innie' })]));
    expect(unreadOf(out, 'job')).toEqual({ unread: true, status: 'unread' });
    // It stays unread in the lists after it, until it is read here.
    expect(unreadOf(state.apply('c1', list([session('job', 'idle', { startedByCompanion: 'innie' })])), 'job').unread).toBe(true);
    state.read('c1', 'job');
    expect(unreadOf(state.apply('c1', list([session('job', 'idle', { startedByCompanion: 'innie' })])), 'job')).toEqual({ unread: false, status: 'idle' });
  });

  it('knows a job from an older computer without the flag, by its companion’s started sessions', () => {
    const state = new RemoteReadState();
    state.apply('c1', list([session('job', 'working'), session('other', 'working')], [innie(['job'])]));
    const out = state.apply('c1', list([session('job', 'idle'), session('other', 'idle')], [innie(['job'])]));
    expect(unreadOf(out, 'job').unread).toBe(true);
    // A session nobody here wrote to and no companion started goes by what its computer says.
    expect(unreadOf(out, 'other').unread).toBe(false);
  });

  it('turns a session unread when the turn you sent from here ends, whoever started it', () => {
    const state = new RemoteReadState();
    state.apply('c1', list([session('a', 'idle')]));
    state.sent('c1', 'a', 10);
    state.apply('c1', list([session('a', 'working')]));
    expect(unreadOf(state.apply('c1', list([session('a', 'idle')])), 'a').unread).toBe(true);
  });

  it('counts a turn that ended while the computer was away', () => {
    const state = new RemoteReadState();
    state.sent('c1', 'a', 10);
    state.apply('c1', list([session('a', 'working')]));
    // Away, then back with the turn over: the status before it went away still counts.
    expect(unreadOf(state.apply('c1', list([session('a', 'idle')])), 'a').unread).toBe(true);
  });

  it('turns a companion’s chat unread when it puts a card in it, though its computer read it at once', () => {
    const state = new RemoteReadState();
    const nova = (newsAt: number | null | undefined) => [{ ...innie([]), ...(newsAt === undefined ? {} : { newsAt }) }, { ...innie([]), id: 'other', sessionId: 'other-chat', newsAt: 1 }];
    const chat = (extra: Partial<RemoteSession> = {}) => [session('chat', 'idle', extra), session('other-chat', 'idle')];
    // The first list says what was there already: read or not goes by that computer (also after a restart here).
    expect(unreadOf(state.apply('c1', list(chat(), nova(5))), 'chat').unread).toBe(false);
    expect(unreadOf(new RemoteReadState().apply('c1', list(chat({ unread: true, status: 'unread' }), nova(5))), 'chat').unread).toBe(true);
    const out = state.apply('c1', list(chat(), nova(9)));
    expect(unreadOf(out, 'chat')).toEqual({ unread: true, status: 'unread' });
    expect(unreadOf(out, 'other-chat').unread).toBe(false);
    // A turn there doesn't read the card, and reading another companion doesn't either.
    expect(unreadOf(state.apply('c1', list([session('chat', 'working'), session('other-chat', 'idle')], nova(9))), 'chat')).toEqual({ unread: true, status: 'working' });
    state.read('c1', 'other-chat');
    expect(unreadOf(state.apply('c1', list(chat(), nova(9))), 'chat').unread).toBe(true);
    state.read('c1', 'chat');
    expect(unreadOf(state.apply('c1', list(chat(), nova(9))), 'chat').unread).toBe(false);
    // Putting the card away there (an older one is the newest now) is no news.
    expect(unreadOf(state.apply('c1', list(chat(), nova(5))), 'chat').unread).toBe(false);
  });

  it('marks nothing for the cards of a computer from before, which doesn’t say', () => {
    const state = new RemoteReadState();
    state.apply('c1', list([session('chat', 'idle')], [innie([])]));
    expect(unreadOf(state.apply('c1', list([session('chat', 'idle')], [innie([])])), 'chat').unread).toBe(false);
    // Updated and connected again: its first list with the time is where it starts.
    expect(unreadOf(state.apply('c1', list([session('chat', 'idle')], [{ ...innie([]), newsAt: 4 }])), 'chat').unread).toBe(false);
  });

  it('leaves a turn alone that nobody sent from here, and one that failed', () => {
    const state = new RemoteReadState();
    state.apply('c1', list([session('a', 'working'), session('b', 'working', { startedByCompanion: 'innie' })]));
    const out = state.apply('c1', list([session('a', 'idle'), session('b', 'error', { startedByCompanion: 'innie' })]));
    expect(out.sessions.map((s) => [s.id, s.unread, s.status])).toEqual([
      ['a', false, 'idle'],
      ['b', false, 'error'],
    ]);
  });

  it('keeps your turn unread when that computer reads it a moment later, until you read it here or a new turn starts', () => {
    const state = new RemoteReadState();
    state.sent('c1', 'a', 10);
    state.apply('c1', list([session('a', 'working')]));
    state.apply('c1', list([session('a', 'unread', { unread: true })]));
    // Read there (its window in front, a phone with it open): still unread here.
    expect(unreadOf(state.apply('c1', list([session('a', 'idle')])), 'a').unread).toBe(true);
    state.read('c1', 'a');
    expect(unreadOf(state.apply('c1', list([session('a', 'idle')])), 'a').unread).toBe(false);
    state.markUnread('c1', 'a');
    expect(unreadOf(state.apply('c1', list([session('a', 'idle')])), 'a').unread).toBe(true);
    expect(unreadOf(state.apply('c1', list([session('a', 'working')])), 'a').unread).toBe(false);
  });

  it('returns the same list when nothing is unread here', () => {
    const state = new RemoteReadState();
    const first = list([session('a', 'idle')]);
    expect(state.apply('c1', first)).toBe(first);
  });
});
