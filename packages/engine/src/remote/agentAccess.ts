import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { AGENT_LEVELS, AGENT_MODE_CAPS, DEFAULT_AGENT_POLICY, type AgentPolicy } from '@seshboard/protocol';

/** `in`: agents on a paired device here (by its device id). `out`: agents here on a paired computer (by its id). */
export type AgentDirection = 'in' | 'out';

/**
 * What agents may do across paired computers (#419), per computer and direction (`agent_access`). A computer without
 * a row gets `DEFAULT_AGENT_POLICY`, which is what agents could do before: start sessions.
 */
export class AgentAccess {
  private readonly statements: Record<'get' | 'set' | 'remove', StatementSync>;

  constructor(db: DatabaseSync) {
    this.statements = {
      get: db.prepare('SELECT level, projects_json, mode_cap, companion_work, relay_approvals FROM agent_access WHERE direction = ? AND peer_id = ?'),
      set: db.prepare('INSERT OR REPLACE INTO agent_access (direction, peer_id, level, projects_json, mode_cap, companion_work, relay_approvals) VALUES (?, ?, ?, ?, ?, ?, ?)'),
      remove: db.prepare('DELETE FROM agent_access WHERE direction = ? AND peer_id = ?'),
    };
  }

  get(direction: AgentDirection, peerId: string): AgentPolicy {
    const row = this.statements.get.get(direction, peerId) as { level: string; projects_json: string; mode_cap: string; companion_work: number; relay_approvals: number } | undefined;
    if (!row) return DEFAULT_AGENT_POLICY;
    return { level: oneOf(AGENT_LEVELS, row.level, DEFAULT_AGENT_POLICY.level), projects: readProjects(row.projects_json), modeCap: oneOf(AGENT_MODE_CAPS, row.mode_cap, DEFAULT_AGENT_POLICY.modeCap), companionWork: row.companion_work === 1, relayApprovals: row.relay_approvals === 1 };
  }

  set(direction: AgentDirection, peerId: string, policy: AgentPolicy): void {
    this.statements.set.run(direction, peerId, policy.level, JSON.stringify(policy.projects), policy.modeCap, policy.companionWork === true ? 1 : 0, policy.relayApprovals === true ? 1 : 0);
  }

  /** The computer was forgotten or the device removed: its row goes, so a new pairing starts from the default. */
  remove(direction: AgentDirection, peerId: string): void {
    this.statements.remove.run(direction, peerId);
  }
}

const oneOf = <T extends string>(values: readonly T[], value: string, fallback: T): T => ((values as readonly string[]).includes(value) ? (value as T) : fallback);

/** A row a newer Seshboard wrote, or one that broke, falls back to no projects rather than to all of them. */
function readProjects(json: string): AgentPolicy['projects'] {
  try {
    const value: unknown = JSON.parse(json);
    if (value === 'all') return 'all';
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
