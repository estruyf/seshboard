import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { AgentLinkInfo } from '@seshboard/protocol';
import { remoteSessionKey } from './remoteStart.ts';

/** A row of `agent_links` (#419): a session here and a peer it may message, and that may message it. */
export interface AgentLink extends AgentLinkInfo {
  /** The peer's own id on its computer (`peerSessionId` without the `remote:` key), as its agent messages give it. */
  peerRawId: string;
  /** The peer sends this session a Session update when its turn ends (`report_back` on a start). */
  reportBack: boolean;
  createdAt: number;
}

export type NewAgentLink = Pick<AgentLink, 'sessionId' | 'peerSessionId' | 'peerTitle' | 'kind' | 'createdBy'> & Partial<Pick<AgentLink, 'peerComputerId' | 'peerDeviceId' | 'direction' | 'reportBack'>>;

interface Row {
  id: number;
  session_id: string;
  peer_computer_id: string | null;
  peer_device_id: string | null;
  peer_session_id: string;
  peer_title: string;
  kind: AgentLink['kind'];
  direction: AgentLink['direction'];
  report_back: number;
  paused: number;
  created_by: AgentLink['createdBy'];
  created_at: number;
}

/** The peer as this computer's windows and tools key it: its id here, or `remote:<computer>:<id>`. */
const peerKey = (link: Pick<AgentLink, 'peerComputerId' | 'peerSessionId'>) => (link.peerComputerId ? remoteSessionKey(link.peerComputerId, link.peerSessionId) : link.peerSessionId);

/**
 * Agent links (`agent_links`, #419 phase 3): which sessions may message and wait for each other. A session another one
 * started (`started`, kept so it still reports back after a restart) or two sessions you or an agent linked (`link`).
 * A link on one computer is one row, read from both ends: `direction` is from `sessionId`'s side. Read once, then
 * kept in memory: every message, turn end and window update asks.
 */
export class AgentLinks {
  private readonly statements: Record<'all' | 'add' | 'paused' | 'remove' | 'moveOwn' | 'movePeer', StatementSync>;
  private cache: AgentLink[] | null = null;

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {
    this.statements = {
      all: db.prepare('SELECT * FROM agent_links ORDER BY created_at, id'),
      add: db.prepare('INSERT INTO agent_links (session_id, peer_computer_id, peer_device_id, peer_session_id, peer_title, kind, direction, report_back, paused, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)'),
      paused: db.prepare('UPDATE agent_links SET paused = ? WHERE id = ?'),
      remove: db.prepare('DELETE FROM agent_links WHERE id = ?'),
      moveOwn: db.prepare('UPDATE agent_links SET session_id = ? WHERE session_id = ?'),
      movePeer: db.prepare('UPDATE agent_links SET peer_session_id = ? WHERE peer_session_id = ? AND peer_computer_id IS NULL'),
    };
  }

  /** Every link, oldest first. */
  all(): AgentLink[] {
    this.cache ??= (this.statements.all.all() as unknown as Row[]).map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      peerComputerId: r.peer_computer_id,
      peerDeviceId: r.peer_device_id,
      peerSessionId: peerKey({ peerComputerId: r.peer_computer_id, peerSessionId: r.peer_session_id }),
      peerRawId: r.peer_session_id,
      peerTitle: r.peer_title,
      kind: r.kind,
      direction: r.direction,
      reportBack: r.report_back === 1,
      paused: r.paused === 1,
      createdBy: r.created_by,
      createdAt: r.created_at,
    }));
    return this.cache;
  }

  /** Links `sessionId` to a peer, or returns the link the two already have. `peerSessionId` may be a remote key. */
  add(link: NewAgentLink): AgentLink {
    const existing = this.between(link.sessionId, link.peerSessionId);
    if (existing) return existing.link;
    const remote = link.peerComputerId ?? null;
    const raw = remote ? link.peerSessionId.slice(`remote:${remote}:`.length) : link.peerSessionId;
    this.statements.add.run(link.sessionId, remote, link.peerDeviceId ?? null, raw, link.peerTitle, link.kind, link.direction ?? 'both', link.reportBack ? 1 : 0, link.createdBy, this.now());
    this.cache = null;
    return this.all().at(-1)!;
  }

  /**
   * The link between two sessions, from either end, and whether `from` is its peer end (`reversed`). A peer on another
   * computer matches by its key or by its own id, as an agent message from it names it.
   */
  between(from: string, to: string): { link: AgentLink; reversed: boolean } | null {
    for (const link of this.all()) {
      if (link.sessionId === from && (link.peerSessionId === to || link.peerRawId === to)) return { link, reversed: false };
      if (link.sessionId === to && link.peerSessionId === from) return { link, reversed: true };
    }
    return null;
  }

  /** `from` may message and wait for `to`: they are linked, the link isn't paused, and it works that way. */
  allows(from: string, to: string): { link: AgentLink; reversed: boolean } | { error: string } | null {
    const found = this.between(from, to);
    if (!found) return null;
    const { link, reversed } = found;
    if (link.paused) return { error: 'The link with that session is paused. The user resumes it from the chip in the session’s header.' };
    if (link.direction !== 'both' && link.direction !== (reversed ? 'in' : 'out')) return { error: 'The link with that session works only the other way: it may message you, not you it.' };
    return found;
  }

  /**
   * The link of `sessionId` here with `peerId` on another computer, as that computer calls about it (`deviceId`: the
   * device it is paired as here). A row this computer made itself doesn't know that device, so the ids decide; they are
   * unique.
   */
  fromAfar(sessionId: string, peerId: string, deviceId: string): AgentLink | null {
    return this.all().find((l) => l.sessionId === sessionId && l.peerRawId === peerId && (l.peerComputerId !== null || l.peerDeviceId !== null) && (l.peerDeviceId === null || l.peerDeviceId === deviceId)) ?? null;
  }

  /** The session that started `sessionId`, with its title there. */
  startedBy(sessionId: string): AgentLink | null {
    return this.all().find((l) => l.kind === 'started' && l.peerSessionId === sessionId) ?? null;
  }

  setPaused(id: number, paused: boolean): boolean {
    if (!this.all().some((l) => l.id === id && l.paused !== paused)) return false;
    this.statements.paused.run(paused ? 1 : 0, id);
    this.cache = null;
    return true;
  }

  remove(id: number): boolean {
    if (!this.all().some((l) => l.id === id)) return false;
    this.statements.remove.run(id);
    this.cache = null;
    return true;
  }

  /** A session went on under another id (/clear): its links, and the links to it on this computer, follow. True when one did. */
  moveSession(from: string, to: string): boolean {
    const moved = this.all().some((l) => l.sessionId === from || (l.peerComputerId === null && l.peerRawId === from));
    if (!moved) return false;
    this.db.exec('BEGIN');
    try {
      this.statements.moveOwn.run(to, from);
      this.statements.movePeer.run(to, from);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.cache = null;
    return true;
  }

  /** A session was deleted: its links go, from both ends. True when one did. */
  removeSession(sessionId: string): boolean {
    const gone = this.all().filter((l) => l.sessionId === sessionId || l.peerSessionId === sessionId);
    if (!gone.length) return false;
    this.db.exec('BEGIN');
    try {
      for (const link of gone) this.statements.remove.run(link.id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.cache = null;
    return true;
  }
}
