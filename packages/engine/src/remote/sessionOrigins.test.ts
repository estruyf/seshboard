import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openCacheDatabase } from '../db/database.ts';
import { CompanionStore, companionStarterOf } from '../companions/companionStore.ts';
import { DeviceStore } from './devices.ts';
import { agentStarterId, deviceAssignee, deviceStarter, SESSION_ORIGINS_MAX, SessionOrigins } from './sessionOrigins.ts';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-origins-'));
  const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
  cleanups.push(() => {
    cache.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return cache.db;
}

describe('SessionOrigins', () => {
  it('names who started a session by the device’s name now, else the one it had', () => {
    const origins = new SessionOrigins(tempDb());
    origins.add('s1', { id: 'phone', name: 'iPhone' });
    origins.add('s2', { id: 'revoked', name: 'Old laptop' });
    expect(origins.starters(new Map([['phone', 'Dmitriy’s iPhone']]))).toEqual(new Map([['s1', 'Dmitriy’s iPhone'], ['s2', 'Old laptop']]));
  });

  it('names the session whose agent on another computer started it (#419)', () => {
    const db = tempDb();
    const origins = new SessionOrigins(db);
    origins.add('s1', { id: 'pc', name: 'DESKTOP-1' }, { sessionId: 'a1', title: 'Windows login fix' });
    expect(origins.starters(new Map()).get('s1')).toBe('“Windows login fix” on DESKTOP-1');
    expect(deviceStarter(db, () => null)('s1')).toBe('“Windows login fix” on DESKTOP-1');
    // The agent's own session, for the "Started by" bar's Open, and its title and device for messages back (#419).
    expect(agentStarterId(db)('s1')).toBe('a1');
    expect(agentStarterId(db)('s2')).toBeNull();
    expect(origins.agentOf('s1')).toEqual({ deviceId: 'pc', deviceName: 'DESKTOP-1', agentSessionId: 'a1', agentTitle: 'Windows login fix' });
  });

  it('never makes a session a companion on another computer started one of this computer’s companions’ (#424)', () => {
    const db = tempDb();
    const store = new CompanionStore(db);
    store.add('c1', { name: 'Nova', profileId: null, model: null, effort: null, instructions: '', projects: null });
    store.addSession('c1', { sessionId: 'mine', projectRoot: '/work/app', title: 'Own start' });
    // Nova on DESKTOP-1 started s1 here: its origin names that companion's chat there, not one here.
    new SessionOrigins(db).add('s1', { id: 'pc', name: 'DESKTOP-1' }, { sessionId: 'nova-chat-there', title: 'Nova' });
    expect(deviceStarter(db, () => null)('s1')).toBe('“Nova” on DESKTOP-1');
    expect(companionStarterOf(db)('s1')).toBeNull();
    expect(store.sessionsOf('c1').map((s) => s.sessionId)).toEqual(['mine']);
  });

  it('names the last paired device that added a session to its own, without touching who started it', () => {
    const db = tempDb();
    let now = 0;
    const devices = new DeviceStore(db);
    const [macKey, pcKey] = [new Uint8Array(32).fill(1), new Uint8Array(32).fill(2)];
    const mac = devices.add('MacBook', macKey);
    const pc = devices.add('DESKTOP-1', pcKey);
    const origins = new SessionOrigins(db, () => ++now);
    const one = deviceAssignee(db);
    // The host's own rows and the list for other computers name the same device.
    const named = () => {
      expect(origins.assignees().get('s1') ?? null).toBe(one('s1'));
      return one('s1');
    };
    origins.add('s1', pc, { sessionId: 'a1', title: 'Windows login fix' });
    expect(named()).toBeNull();
    origins.setMine('s1', mac.id, true);
    expect(named()).toBe('MacBook');
    expect(origins.agentOf('s1')?.deviceId).toBe(pc.id);
    // Someone else adds it by mistake and takes that back: it is the first one's again.
    origins.setMine('s1', pc.id, true);
    expect(named()).toBe('DESKTOP-1');
    origins.setMine('s1', pc.id, false);
    expect(named()).toBe('MacBook');
    devices.rename(mac.id, 'Senne’s MacBook');
    expect(named()).toBe('Senne’s MacBook');
    // Unpaired, it names nobody; paired again (under a new id) it does, and its Remove works.
    devices.revoke(mac.id);
    expect(named()).toBeNull();
    const again = devices.add('MacBook', macKey);
    expect(again.id).not.toBe(mac.id);
    expect(named()).toBe('MacBook');
    expect(origins.assignedBy(again.id)).toEqual(['s1']);
    origins.setMine('s1', again.id, false);
    expect(named()).toBeNull();
  });

  it('keeps only the most recent', () => {
    let now = 0;
    const origins = new SessionOrigins(tempDb(), () => ++now);
    for (let i = 1; i <= SESSION_ORIGINS_MAX + 3; i++) origins.add(`s${i}`, { id: 'd', name: 'Mac' });
    const kept = origins.starters(new Map());
    expect(kept.size).toBe(SESSION_ORIGINS_MAX);
    expect(kept.has('s3')).toBe(false);
    expect(kept.has('s4')).toBe(true);
  });

  it('says which device started a session here, by its name now, also for the sessions under it', () => {
    const db = tempDb();
    db.prepare('INSERT INTO remote_devices (id, name, public_key, created_at) VALUES (?, ?, ?, ?)').run('mac', 'Senne’s MacBook', 'key', 1);
    const origins = new SessionOrigins(db);
    origins.add('s1', { id: 'mac', name: 'MacBook' });
    origins.add('run-1', { id: 'gone', name: 'Old phone' });
    const parents = new Map([['step', 'run-1']]);
    const starter = deviceStarter(db, (id) => parents.get(id));
    expect(starter('s1')).toBe('Senne’s MacBook');
    expect(starter('step')).toBe('Old phone');
    expect(starter('here')).toBeNull();
  });
});
