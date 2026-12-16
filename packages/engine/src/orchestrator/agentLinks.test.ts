import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openCacheDatabase } from '../db/database.ts';
import { AgentLinks } from './agentLinks.ts';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-links-'));
  const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
  cleanups.push(() => {
    cache.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return cache.db;
}

describe('AgentLinks', () => {
  it('keeps links across a new store, read from both ends, one per pair', () => {
    const db = tempDb();
    const links = new AgentLinks(db, () => 5);
    const link = links.add({ sessionId: 'a', peerSessionId: 'b', peerTitle: 'B', kind: 'link', createdBy: 'you' });
    expect(links.add({ sessionId: 'b', peerSessionId: 'a', peerTitle: 'A', kind: 'link', createdBy: 'agent' }).id).toBe(link.id);
    const again = new AgentLinks(db);
    expect(again.all()).toEqual([{ id: link.id, sessionId: 'a', peerComputerId: null, peerDeviceId: null, peerSessionId: 'b', peerRawId: 'b', peerTitle: 'B', kind: 'link', direction: 'both', reportBack: false, paused: false, createdBy: 'you', createdAt: 5 }]);
    expect(again.between('b', 'a')).toMatchObject({ reversed: true });
    expect(again.between('a', 'c')).toBeNull();
  });

  it('moves a session’s links, and the links to it on this computer, when it goes on under another id', () => {
    const links = new AgentLinks(tempDb());
    links.add({ sessionId: 'a', peerSessionId: 'b', peerTitle: 'B', kind: 'link', createdBy: 'you' });
    links.add({ sessionId: 'c', peerSessionId: 'a', peerTitle: 'A', kind: 'link', createdBy: 'you' });
    links.add({ sessionId: 'a', peerSessionId: 'remote:c1:a', peerComputerId: 'c1', peerTitle: 'There', kind: 'link', createdBy: 'you' });
    expect(links.moveSession('x', 'y')).toBe(false);
    expect(links.moveSession('a', 'a2')).toBe(true);
    expect(links.between('a2', 'b')).not.toBeNull();
    expect(links.between('c', 'a2')).not.toBeNull();
    expect(links.between('a', 'b')).toBeNull();
    // A peer on another computer that happens to share the id is not this session.
    expect(links.all().find((l) => l.peerComputerId === 'c1')).toMatchObject({ sessionId: 'a2', peerRawId: 'a' });
  });

  it('keeps a session on another computer by its key, and finds who started it', () => {
    const links = new AgentLinks(tempDb());
    links.add({ sessionId: 'a', peerSessionId: 'remote:c1:r1', peerComputerId: 'c1', peerTitle: 'There', kind: 'started', createdBy: 'agent', reportBack: true });
    expect(links.startedBy('remote:c1:r1')).toMatchObject({ sessionId: 'a', peerComputerId: 'c1', reportBack: true });
    expect(links.startedBy('a')).toBeNull();
  });

  it('allows only the way the link works, and nothing while paused', () => {
    const links = new AgentLinks(tempDb());
    const out = links.add({ sessionId: 'a', peerSessionId: 'b', peerTitle: 'B', kind: 'link', createdBy: 'you', direction: 'out' });
    expect(links.allows('a', 'b')).toMatchObject({ reversed: false });
    expect(links.allows('b', 'a')).toEqual({ error: expect.stringContaining('only the other way') });
    expect(links.allows('a', 'c')).toBeNull();
    expect(links.setPaused(out.id, true)).toBe(true);
    expect(links.setPaused(out.id, true)).toBe(false);
    expect(links.allows('a', 'b')).toEqual({ error: expect.stringContaining('paused') });
  });

  it('removes a link, and every link of a deleted session', () => {
    const links = new AgentLinks(tempDb());
    const ab = links.add({ sessionId: 'a', peerSessionId: 'b', peerTitle: 'B', kind: 'link', createdBy: 'you' });
    links.add({ sessionId: 'c', peerSessionId: 'a', peerTitle: 'A', kind: 'started', createdBy: 'agent' });
    links.add({ sessionId: 'c', peerSessionId: 'd', peerTitle: 'D', kind: 'started', createdBy: 'agent' });
    expect(links.remove(ab.id)).toBe(true);
    expect(links.remove(ab.id)).toBe(false);
    expect(links.removeSession('a')).toBe(true);
    expect(links.all().map((l) => l.peerSessionId)).toEqual(['d']);
  });
});
