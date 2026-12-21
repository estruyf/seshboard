import { describe, expect, it } from 'vitest';
import type { RemoteCompanion, RemoteSessions } from '@seshboard/protocol/remote-client';
import { movedOn, NOTHING_KNOWN, parseKnown, placeNow, remember, unreadCompanions, withKnown, type Known } from './companionMemory.ts';

const companion = (id: string, sessionId: string | null, over: Partial<RemoteCompanion> = {}): RemoteCompanion => ({ id, name: id, sessionId, projects: 'diary', paused: false, state: 'working', working: 1, needsYou: 0, started: ['job'], chatStyle: 'simple', ...over });
const list = (...companions: RemoteCompanion[]): RemoteSessions => ({ sessions: [], prompts: [], companions });
const EMPTY: RemoteSessions = { sessions: [], prompts: [] };
const knows = (...lists: RemoteSessions[]): Known => lists.reduce((known, l) => remember(known, l), NOTHING_KNOWN);
/** Whose chat a session is, by a list and what is known. */
const chatOf = (sessions: RemoteSessions, known: Known, place: Parameters<typeof placeNow>[0]) => placeNow(place, sessions.companions ?? [], known);

describe('a list that comes late', () => {
  const known = knows(list(companion('coach', 'chat-1')));

  it('has the companions known from before, in their own style, doing nothing', () => {
    const now = withKnown(EMPTY, known, { fresh: false });
    expect(now.companions).toEqual([{ id: 'coach', name: 'coach', sessionId: 'chat-1', projects: 'diary', chatStyle: 'simple', paused: false, state: 'idle', working: 0, needsYou: 0, started: [] }]);
    expect(chatOf(now, known, { sessionId: 'chat-1' })).toEqual({ sessionId: 'chat-1', companion: 'coach' });
  });

  it('makes a companion’s chat of no other session', () => {
    expect(chatOf(withKnown(EMPTY, known, { fresh: false }), known, { sessionId: 'job' })).toEqual({ sessionId: 'job', companion: null });
  });

  it('counts nothing once the computer says otherwise', () => {
    // Deleted, or a Seshboard without companions: what it sent is what there is.
    expect(withKnown(list(), known, { fresh: true })).toEqual(list());
    expect(withKnown(EMPTY, known, { fresh: true })).toBe(EMPTY);
    expect(knows(list(companion('coach', 'chat-1')), EMPTY).companions).toEqual([]);
  });
});

describe('an old list', () => {
  it('keeps its own word on what it has, and gets what it lacks', () => {
    const known = knows(list(companion('coach', 'chat-1'), companion('nova', 'chat-9')));
    const old = list(companion('nova', 'chat-9', { state: 'needs-you' }));
    expect(withKnown(old, known, { fresh: false }).companions!.map((c) => [c.id, c.state])).toEqual([['nova', 'needs-you'], ['coach', 'idle']]);
  });
});

describe('a companion this version cannot read', () => {
  const sent = { sessions: [], prompts: [], companions: [companion('nova', 'chat-9'), { id: 'coach', name: 7 }, null, { name: 'no id' }] };
  const read = list(companion('nova', 'chat-9'));

  it('is still there as last known', () => {
    const known = knows(list(companion('coach', 'chat-1')));
    const unread = unreadCompanions(sent, read);
    expect(unread).toEqual(['coach']);
    expect(withKnown(read, known, { fresh: true, unread }).companions!.map((c) => c.id)).toEqual(['nova', 'coach']);
    expect(remember(known, read, unread).companions.map((c) => c.id)).toEqual(['nova', 'coach']);
  });
});

describe('a chat that went on in another session', () => {
  const now = list(companion('coach', 'chat-3'));
  const known = knows(list(companion('coach', 'chat-1')), list(companion('coach', 'chat-2')), now);

  it('is where every older one leads', () => {
    for (const sessionId of ['chat-1', 'chat-2', 'chat-3']) expect(chatOf(now, known, { sessionId })).toEqual({ sessionId: 'chat-3', companion: 'coach' });
    // A history entry says whose chat it was, also when this phone forgot the session.
    expect(chatOf(now, NOTHING_KNOWN, { sessionId: 'chat-0', companion: 'coach' })).toEqual({ sessionId: 'chat-3', companion: 'coach' });
  });

  it('leaves the old one to read when you pick it from a list of sessions', () => {
    expect(chatOf(now, known, { sessionId: 'chat-1', asIs: true })).toEqual({ sessionId: 'chat-1', companion: null });
  });

  it('shows the session itself while there is no chat now, or no companion', () => {
    const fresh = list(companion('coach', null));
    expect(chatOf(fresh, remember(known, fresh), { sessionId: 'chat-3', companion: 'coach' })).toEqual({ sessionId: 'chat-3', companion: null });
    expect(chatOf(list(), known, { sessionId: 'chat-3', companion: 'coach' })).toEqual({ sessionId: 'chat-3', companion: null });
  });

  it('moves with /clear before the next list, and its row with it', () => {
    const row = { id: 'chat-3', title: 'Coach' } as RemoteSessions['sessions'][number];
    const moved = movedOn({ ...now, sessions: [row] }, 'chat-3', 'chat-4');
    expect(moved.companions![0]!.sessionId).toBe('chat-4');
    expect(moved.sessions).toEqual([row, { ...row, id: 'chat-4' }]);
    expect(chatOf(moved, remember(known, moved), { sessionId: 'chat-3', companion: 'coach' })).toEqual({ sessionId: 'chat-4', companion: 'coach' });
  });
});

describe('what is kept', () => {
  it('reads back, and anything else counts as nothing', () => {
    const known = { ...knows(list(companion('coach', 'chat-1'))), features: ['companion-simple'] };
    expect(parseKnown(JSON.stringify(known))).toEqual(known);
    for (const text of [null, '', '[]', '{"companions":7,"features":[]}', 'null']) expect(parseKnown(text)).toEqual(NOTHING_KNOWN);
    expect(parseKnown('{"companions":[{"id":"x"},null],"features":[1,"a"]}')).toEqual({ companions: [], features: ['a'] });
  });

  it('keeps the last thirty chats of one', () => {
    const known = knows(...Array.from({ length: 40 }, (_, i) => list(companion('coach', `chat-${i}`))));
    expect(known.companions[0]!.chats).toHaveLength(30);
    expect(known.companions[0]!.chats.at(-1)).toBe('chat-39');
  });
});
