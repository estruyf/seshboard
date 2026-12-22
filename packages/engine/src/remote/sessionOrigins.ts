import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { agentStarter } from '@seshboard/protocol';

/** How many sessions' starters it keeps: the most recent, well past what a phone's list shows. */
export const SESSION_ORIGINS_MAX = 2_000;

/**
 * Which paired device started a session, or a pipeline run, from afar (`session.create`, `pipelines.run`), for
 * `RemoteSession.startedBy`: a computer sharing this one names the other people's sessions with it. A session started
 * on this computer itself has none. An agent's start on another computer (#419) also keeps the session that asked.
 */
export class SessionOrigins {
  private readonly statements: Record<'all' | 'one' | 'add' | 'trim' | 'assignees' | 'assign' | 'unassign', StatementSync>;

  constructor(
    db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {
    this.statements = {
      all: db.prepare('SELECT session_id, device_id, device_name, agent_title FROM remote_session_origins'),
      one: db.prepare('SELECT device_id, device_name, agent_session_id, agent_title FROM remote_session_origins WHERE session_id = ?'),
      add: db.prepare('INSERT OR REPLACE INTO remote_session_origins (session_id, device_id, device_name, started_at, agent_session_id, agent_title) VALUES (?, ?, ?, ?, ?, ?)'),
      trim: db.prepare('DELETE FROM remote_session_origins WHERE rowid NOT IN (SELECT rowid FROM remote_session_origins ORDER BY started_at DESC, rowid DESC LIMIT ?)'),
      assignees: db.prepare('SELECT session_id, device_id, device_name FROM remote_session_assignees'),
      assign: db.prepare('INSERT OR REPLACE INTO remote_session_assignees (session_id, device_id, device_name) VALUES (?, ?, ?)'),
      unassign: db.prepare('DELETE FROM remote_session_assignees WHERE session_id = ? AND device_id = ?'),
    };
  }

  /** A device started this session or run; `agent`: for one of its sessions. */
  add(sessionId: string, device: { id: string; name: string }, agent?: { sessionId: string; title: string }): void {
    this.statements.add.run(sessionId, device.id, device.name, this.now(), agent?.sessionId ?? null, agent?.title ?? null);
    this.statements.trim.run(SESSION_ORIGINS_MAX);
  }

  /** The device that started a session from afar, and the session whose agent there asked for it (null: a person). */
  agentOf(sessionId: string): { deviceId: string; deviceName: string; agentSessionId: string | null; agentTitle: string | null } | null {
    const row = this.statements.one.get(sessionId) as { device_id: string; device_name: string; agent_session_id: string | null; agent_title: string | null } | undefined;
    return row ? { deviceId: row.device_id, deviceName: row.device_name, agentSessionId: row.agent_session_id, agentTitle: row.agent_title } : null;
  }

  /**
   * Who started each session, by session id: the device's name now (`names`, the paired devices by id), else the name
   * it had then (it was revoked since); with the asking session when an agent there started it.
   */
  starters(names: ReadonlyMap<string, string>): Map<string, string> {
    const rows = this.statements.all.all() as unknown as Array<{ session_id: string; device_id: string; device_name: string; agent_title: string | null }>;
    return new Map(rows.map((row) => [row.session_id, agentStarter(names.get(row.device_id) ?? row.device_name, row.agent_title)]));
  }

  /** A device added this session or run to its own (the last one to do so is named), or took it out: only its own name goes. */
  setMine(sessionId: string, device: { id: string; name: string }, mine: boolean): void {
    if (mine) this.statements.assign.run(sessionId, device.id, device.name);
    else this.statements.unassign.run(sessionId, device.id);
  }

  /** The device that added each session to its own, by session id, named as `starters` does. */
  assignees(names: ReadonlyMap<string, string>): Map<string, string> {
    const rows = this.statements.assignees.all() as unknown as Array<{ session_id: string; device_id: string; device_name: string }>;
    return new Map(rows.map((row) => [row.session_id, names.get(row.device_id) ?? row.device_name]));
  }
}

/** How far up a session's parents the device is looked for: a pipeline's step under its run, a sub-session's sub-session. */
const PARENT_DEPTH = 6;

/**
 * The paired device that started a session on this computer from afar, by its name now (else the one it had then), for
 * `SessionSummary.startedBy`: its own, else the nearest one of the sessions (or run) it sits under. Null: started here.
 */
/** The session on another computer whose agent started a session here (#419), by its id there; null for any other. */
export function agentStarterId(db: DatabaseSync): (sessionId: string) => string | null {
  const one = db.prepare('SELECT agent_session_id AS id FROM remote_session_origins WHERE session_id = ?');
  return (sessionId) => (one.get(sessionId) as { id: string | null } | undefined)?.id ?? null;
}

export function deviceStarter(db: DatabaseSync, parentOf: (id: string) => string | null | undefined): (sessionId: string) => string | null {
  const one = db.prepare('SELECT COALESCE(d.name, o.device_name) AS name, o.agent_title AS agentTitle FROM remote_session_origins o LEFT JOIN remote_devices d ON d.id = o.device_id WHERE o.session_id = ?');
  return nearestDevice(one, parentOf);
}

/** The paired device that added a session here to its own, for `SessionSummary.assignedTo`: looked up as `deviceStarter` does. */
export function deviceAssignee(db: DatabaseSync, parentOf: (id: string) => string | null | undefined): (sessionId: string) => string | null {
  const one = db.prepare('SELECT COALESCE(d.name, a.device_name) AS name, NULL AS agentTitle FROM remote_session_assignees a LEFT JOIN remote_devices d ON d.id = a.device_id WHERE a.session_id = ?');
  return nearestDevice(one, parentOf);
}

function nearestDevice(one: StatementSync, parentOf: (id: string) => string | null | undefined): (sessionId: string) => string | null {
  return (sessionId) => {
    let id: string | null | undefined = sessionId;
    for (let depth = 0; id && depth <= PARENT_DEPTH; depth++) {
      const row = one.get(id) as { name: string; agentTitle: string | null } | undefined;
      if (row) return agentStarter(row.name, row.agentTitle);
      id = parentOf(id);
    }
    return null;
  };
}
