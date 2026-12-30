import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CompanionStore } from '../companions/companionStore.ts';
import { openCacheDatabase } from '../db/database.ts';
import { OrchestratorStore } from '../orchestrator/orchestratorStore.ts';
import { ContinuedSessions, moveSessionRows } from './sessionIdMove.ts';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

function open() {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-idmove-'));
  const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
  cleanups.push(() => (cache.close(), rmSync(dir, { recursive: true, force: true })));
  return cache.db;
}

describe('moveSessionRows', () => {
  it('moves an orchestrator, its workers, a companion chat and what hangs on the session to the new id', () => {
    const db = open();
    const orchestrators = new OrchestratorStore(db);
    orchestrators.add('old', '/p');
    orchestrators.addWorker('old', { sessionId: 'w', itemId: null, title: 'Worker' });
    // A worker of another orchestrator whose own session was cleared.
    orchestrators.add('boss', '/p');
    orchestrators.addWorker('boss', { sessionId: 'old', itemId: null, title: 'Old' });
    const companions = new CompanionStore(db);
    companions.add('c1', { name: 'Nova', projects: null, profileId: null, model: null, effort: null, instructions: '' });
    companions.setSession('c1', 'old');
    companions.addSession('c1', { sessionId: 'old', projectRoot: '/p', title: 'Chat', kind: 'own' });
    db.prepare("INSERT INTO trigger_sessions (session_id, trigger_id, event_id, trigger_name, kind, ref, url, at) VALUES ('old', 't', 'e', 'T', 'issue', '#1', 'u', 1)").run();
    db.prepare("INSERT INTO session_github (session_id, type, repo, number, read_only, cwd, created_at) VALUES ('old', 'pr', 'a/b', 1, 0, '/p', 1)").run();
    db.prepare("INSERT INTO session_prs (session_id, repo, number, url, state, source, seen_at, checked_at) VALUES ('old', 'a/b', 1, 'u', 'open', 's', 1, 1)").run();
    db.prepare("INSERT INTO remote_started_sessions (computer_id, session_id, started_at) VALUES ('c', 'old', 1)").run();
    db.prepare("INSERT INTO remote_session_origins (session_id, device_id, device_name, started_at) VALUES ('old', 'd', 'Phone', 1)").run();
    db.prepare("INSERT INTO remote_session_assignees (session_id, device_key, added_at) VALUES ('old', 'k', 1)").run();
    db.prepare("INSERT INTO browser_tabs (id, owner, url, title, position, pinned_at) VALUES ('tab', 'old', 'https://a.test/', 'A', 0, 1), ('shared', 'browser', 'https://b.test/', 'B', 0, 1)").run();

    db.prepare("INSERT INTO limit_resumes (session_id, profile_id, at, attempts) VALUES ('old', 'p', 5, 0)").run();
    db.prepare("INSERT INTO access_folders (scope, owner, path, added_at) VALUES ('session', 'old', '/docs', 1), ('project', '/p', '/docs', 1)").run();
    db.prepare("INSERT INTO agent_outbox (computer_id, title, params_json, created_at) VALUES ('c', 'T', ?, 1)").run(JSON.stringify({ sessionId: 'there', text: 'hi', agent: { sessionId: 'old', title: 'Old' } }));

    expect(moveSessionRows(db, 'old', 'new')).toEqual([]);
    orchestrators.refresh();
    companions.refresh();

    expect(orchestrators.get('new')).toMatchObject({ projectRoot: '/p' });
    expect(orchestrators.get('old')).toBeNull();
    expect(orchestrators.orchestratorOf('w')).toBe('new');
    expect(orchestrators.orchestratorOf('new')).toBe('boss');
    expect(orchestrators.workersOf('new').map((w) => w.sessionId)).toEqual(['w']);
    expect(companions.get('c1')?.sessionId).toBe('new');
    expect(companions.ownerOf('new')).toBe('c1');
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    for (const table of ['trigger_sessions', 'session_github', 'session_prs', 'remote_started_sessions', 'remote_session_origins', 'remote_session_assignees']) {
      expect(count(`SELECT COUNT(*) AS n FROM ${table} WHERE session_id = 'new'`), table).toBe(1);
      expect(count(`SELECT COUNT(*) AS n FROM ${table} WHERE session_id = 'old'`), table).toBe(0);
    }
    expect(db.prepare('SELECT owner FROM access_folders ORDER BY owner').all()).toEqual([{ owner: '/p' }, { owner: 'new' }]);
    expect(db.prepare('SELECT session_id FROM limit_resumes').all()).toEqual([{ session_id: 'new' }]);
    expect(JSON.parse((db.prepare('SELECT params_json FROM agent_outbox').get() as { params_json: string }).params_json)).toMatchObject({ sessionId: 'there', agent: { sessionId: 'new' } });
    expect(db.prepare('SELECT id, owner FROM browser_tabs ORDER BY id').all()).toEqual([{ id: 'shared', owner: 'browser' }, { id: 'tab', owner: 'new' }]);
  });

  it('does nothing for the same id, and leaves what the new id already has alone', () => {
    const db = open();
    db.prepare("INSERT INTO trigger_sessions (session_id, trigger_id, event_id, trigger_name, kind, ref, url, at) VALUES ('a', 't', 'e', 'T', 'issue', '#1', 'u', 1), ('b', 't', 'e2', 'T', 'issue', '#2', 'u', 1)").run();
    expect(moveSessionRows(db, 'a', 'a')).toEqual([]);
    expect(moveSessionRows(db, 'a', 'b')).toEqual(['trigger_sessions.session_id']);
    expect(db.prepare('SELECT session_id, ref FROM trigger_sessions ORDER BY ref').all()).toEqual([{ session_id: 'a', ref: '#1' }, { session_id: 'b', ref: '#2' }]);
  });
});

describe('ContinuedSessions', () => {
  it('follows a chain of /clear to its last session, and never loops', () => {
    const continued = new ContinuedSessions();
    expect(continued.resolve('a')).toBe('a');
    continued.set('a', 'b');
    continued.set('b', 'c');
    expect(continued.resolve('a')).toBe('c');
    expect(continued.resolve('b')).toBe('c');
    expect(continued.resolve('c')).toBe('c');
    expect(continued.before('c')).toEqual(['a', 'b']);
    expect(continued.before('a')).toEqual([]);
    continued.set('c', 'a');
    continued.set('x', 'x');
    expect(continued.resolve('a')).toBe('c');
    expect(continued.resolve('x')).toBe('x');
  });
});
