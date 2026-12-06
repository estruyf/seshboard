import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { RemoteAgentOrigin } from '@seshboard/protocol';

/** How long a message waits for its computer: a day. */
export const OUTBOX_KEEP_MS = 24 * 60 * 60_000;

/** A message for a session on a computer that wasn't connected (#419), as `session.message` takes it. */
export interface OutboxItem {
  id: number;
  computerId: string;
  /** The target's title here, for the note when it can't be delivered. */
  title: string;
  params: { sessionId: string; text: string; agent: RemoteAgentOrigin };
  createdAt: number;
}

/**
 * Agents' messages to sessions on a paired computer that isn't connected (`agent_outbox`), sent in order when it
 * connects (`Orchestrator.flushOutbox`). A message older than `OUTBOX_KEEP_MS` is dropped. Kept across a restart.
 */
export class AgentOutbox {
  private readonly statements: Record<'add' | 'of' | 'remove' | 'expire', StatementSync>;

  constructor(
    db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {
    this.statements = {
      add: db.prepare('INSERT INTO agent_outbox (computer_id, title, params_json, created_at) VALUES (?, ?, ?, ?)'),
      of: db.prepare('SELECT id, computer_id, title, params_json, created_at FROM agent_outbox WHERE computer_id = ? ORDER BY id'),
      remove: db.prepare('DELETE FROM agent_outbox WHERE id = ?'),
      expire: db.prepare('DELETE FROM agent_outbox WHERE created_at < ?'),
    };
  }

  add(computerId: string, title: string, params: OutboxItem['params']): void {
    this.statements.add.run(computerId, title, JSON.stringify(params), this.now());
  }

  /** What waits for `computerId`, oldest first, after dropping what is past a day. */
  pending(computerId: string): OutboxItem[] {
    this.statements.expire.run(this.now() - OUTBOX_KEEP_MS);
    const rows = this.statements.of.all(computerId) as Array<{ id: number; computer_id: string; title: string; params_json: string; created_at: number }>;
    return rows.map((row) => ({ id: row.id, computerId: row.computer_id, title: row.title, params: JSON.parse(row.params_json) as OutboxItem['params'], createdAt: row.created_at }));
  }

  remove(id: number): void {
    this.statements.remove.run(id);
  }
}
