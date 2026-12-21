import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemoteCompanion } from '@seshboard/protocol/remote-client';
import { Computers, featuresOf, sessionsNow } from './computers.ts';
import { computerId, type Paired } from './link.ts';

const paired = (n: number): Paired => ({ deviceSecret: new Uint8Array(32).fill(7), enginePublicKey: new Uint8Array(32).fill(n), address: `https://mac${n}.example.com`, deviceId: `d${n}`, name: 'Phone', pairedAt: 1 });
const [mystic, studio] = [paired(1), paired(2)];
const coach = (sessionId: string): RemoteCompanion => ({ id: 'coach', name: 'Coach', sessionId, projects: 'diary', paused: false, state: 'idle', working: 0, needsYou: 0, started: [], chatStyle: 'simple' });

const storage = () => {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
};

/** The app opened: every paired computer still connecting (none ever answers here). */
function opened(): Computers {
  const computers = new Computers({ dial: () => new Promise(() => {}) });
  computers.sync([mystic, studio]);
  return computers;
}
const chats = (computers: Computers, of: Paired) => (sessionsNow(computers.get(computerId(of))!).companions ?? []).map((c) => [c.name, c.sessionId, c.chatStyle]);

describe('Computers: what it knows of the companions', () => {
  beforeEach(() => {
    const page = { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' };
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', page);
    vi.stubGlobal('localStorage', storage());
    vi.stubGlobal('sessionStorage', storage());
  });
  afterEach(() => vi.unstubAllGlobals());

  it('has them when the app opens again, before any list, each on its own computer', () => {
    opened().setSessions(computerId(mystic), { sessions: [], prompts: [], companions: [coach('chat-1')] });
    // iOS threw the page away, with the list of last time.
    vi.stubGlobal('sessionStorage', storage());
    const again = opened();
    expect(chats(again, mystic)).toEqual([['Coach', 'chat-1', 'simple']]);
    expect(chats(again, studio)).toEqual([]);
    // One computer answers, the other doesn't: each says only what is its own.
    again.setSessions(computerId(studio), { sessions: [], prompts: [], companions: [] });
    expect(chats(again, mystic)).toEqual([['Coach', 'chat-1', 'simple']]);
    again.setSessions(computerId(mystic), { sessions: [], prompts: [], companions: [] });
    expect(chats(again, mystic)).toEqual([]);
    expect(chats(opened(), mystic)).toEqual([]);
  });

  it('keeps one this version cannot read, and a list it cannot read at all changes nothing', () => {
    const computers = opened();
    computers.setSessions(computerId(mystic), { sessions: [], prompts: [], companions: [coach('chat-1')] });
    computers.setSessions(computerId(mystic), { sessions: [], prompts: [], companions: [{ ...coach('chat-1'), projects: 7 }] });
    expect(chats(computers, mystic)).toEqual([['Coach', 'chat-1', 'simple']]);
    expect(computers.get(computerId(mystic))!.problem).toContain('1 item');
    computers.setSessions(computerId(mystic), 'nonsense');
    expect(chats(computers, mystic)).toEqual([['Coach', 'chat-1', 'simple']]);
  });

  it('knows what a computer can do while it is away', () => {
    localStorage.setItem(`seshboard-remote:known:${computerId(mystic)}`, JSON.stringify({ companions: [], features: ['companion-simple'] }));
    const computers = opened();
    expect(featuresOf(computers.get(computerId(mystic))!)).toEqual(['companion-simple']);
    expect(featuresOf(computers.get(computerId(studio))!)).toEqual([]);
  });
});
