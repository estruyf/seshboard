import type { CompanionStatus, RemoteSession, RemoteSessions } from '@seshboard/protocol';

/** A turn is going on: working, or waiting on you in the middle of it. */
const BUSY: ReadonlySet<CompanionStatus> = new Set(['working', 'needs-you']);

/**
 * Whether a session on another computer is unread, as this computer decides it on top of what that computer says
 * (docs/remote-access.md, Other computers). That computer keeps one read state for every device: whatever shows the
 * session there reads it (its own window in front, a phone with it open), often the moment its turn ends, and a version
 * from before 1.6.0-beta.31 never marks a job unread. So a turn turns unread here when it ends and:
 *
 * - you sent the message it answers from this computer (`sent`), whoever started the session; or
 * - a companion there started the session (a job: `startedByCompanion`, or its companion's `started` from an older version).
 *
 * It stays unread here, whatever that computer says, until you open it or mark it read here, or a new turn starts.
 * Kept in memory: the engine's lists start again after a restart. Pure, so it is tested without a connection.
 */
export class RemoteReadState {
  /** Sessions you sent a message to from here, by `computer:session`, until their turn ends. */
  private readonly sentHere = new Map<string, number>();
  /** Sessions unread here that their computer says are read, by `computer:session`. */
  private readonly unreadHere = new Set<string>();
  /** Each session's status in the last list, kept while its computer is away so a turn that ended then still counts. */
  private readonly status = new Map<string, CompanionStatus>();

  /** A message (or a new session, an answer) went to the session from here: its turn's end is yours to read. */
  sent(computerId: string, sessionId: string, at: number): void {
    this.sentHere.set(key(computerId, sessionId), at);
  }

  /** Opened or marked read from here. */
  read(computerId: string, sessionId: string): void {
    this.unreadHere.delete(key(computerId, sessionId));
  }

  /** Marked unread from here: it stays so even on a computer that can't keep it unread (a job on an older version). */
  markUnread(computerId: string, sessionId: string): void {
    this.unreadHere.add(key(computerId, sessionId));
  }

  /** A computer was forgotten. */
  forget(computerId: string): void {
    const prefix = `${computerId}:`;
    for (const map of [this.sentHere, this.status]) for (const k of map.keys()) if (k.startsWith(prefix)) map.delete(k);
    for (const k of this.unreadHere) if (k.startsWith(prefix)) this.unreadHere.delete(k);
  }

  /** A computer's list, now: notes the turns that ended and returns the list with the sessions unread here marked so. */
  apply(computerId: string, list: RemoteSessions): RemoteSessions {
    const jobs = new Set((list.companions ?? []).flatMap((c) => c.started));
    let changed = false;
    const sessions = list.sessions.map((session) => {
      const k = key(computerId, session.id);
      const before = this.status.get(k);
      this.status.set(k, session.status);
      if (BUSY.has(session.status)) {
        // A new turn: what it ends with is decided when it ends.
        this.unreadHere.delete(k);
        return session;
      }
      const ended = before !== undefined && BUSY.has(before) && session.status !== 'error';
      if (ended) {
        const yours = this.sentHere.delete(k);
        const job = session.startedByCompanion != null || jobs.has(session.id);
        // Even when that computer says unread now: something there may read it a moment later.
        if (yours || job) this.unreadHere.add(k);
      }
      if (!this.unreadHere.has(k) || session.unread) return session;
      changed = true;
      return unreadSession(session);
    });
    return changed ? { ...list, sessions } : list;
  }
}

const key = (computerId: string, sessionId: string) => `${computerId}:${sessionId}`;

function unreadSession(session: RemoteSession): RemoteSession {
  return { ...session, unread: true, status: session.status === 'idle' ? 'unread' : session.status };
}
