import type { CompanionStatus } from '@seshboard/protocol';

/** How a session's turn on another computer ended, for a Session update. */
export interface RemoteTurnEnd {
  sessionId: string;
  ended: 'clean' | 'error' | 'waiting';
}

/**
 * The turns that end on a paired computer (#419), from its session list as it changes (`sessions.changed`), as the
 * windows' notifications read it (`RemoteAttention`): a session that was working and now isn't. A turn you stopped
 * there says nothing, as here. The first list of a computer only sets what was already so. Pure, so it is tested
 * without a connection.
 */
export class RemoteTurns {
  private readonly seen = new Map<string, Map<string, CompanionStatus>>();

  /** A session's status in its computer's last list; undefined before one came. */
  status(computerId: string, sessionId: string): CompanionStatus | undefined {
    return this.seen.get(computerId)?.get(sessionId);
  }

  /** A computer's list, now: the turns of `watched` sessions that ended since the last list. */
  onList(computerId: string, sessions: ReadonlyArray<{ id: string; status: CompanionStatus }>, watched: (sessionId: string) => boolean): RemoteTurnEnd[] {
    const before = this.seen.get(computerId);
    this.seen.set(computerId, new Map(sessions.map((s) => [s.id, s.status])));
    if (!before) return [];
    const ends: RemoteTurnEnd[] = [];
    for (const session of sessions) {
      if (before.get(session.id) !== 'working' || !watched(session.id)) continue;
      const ended = session.status === 'error' ? 'error' : session.status === 'needs-you' ? 'waiting' : session.status === 'idle' || session.status === 'unread' ? 'clean' : null;
      if (ended) ends.push({ sessionId: session.id, ended });
    }
    return ends;
  }
}
