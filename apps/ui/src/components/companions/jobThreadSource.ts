import type { Computer, RemoteSession } from '@seshboard/protocol/client';
import { elsewhereLine, type Elsewhere } from '../computers/sessionElsewhere.ts';
import { parseRemoteRowId } from '../../state/remoteSelection.ts';

/*
 * Where a job's thread reads its session from (#424, board 16). A job the companion started here is a session here,
 * read from this computer's transcripts. One it started on a paired computer is `remote:<computer>:<session>`: its
 * conversation comes from that computer over the paired channel, as a remote session's page reads it
 * (`RemoteSessionView`), with that computer's Settings › Remote deciding what this one may read. Pure, so tests import it.
 */

export type ThreadSource =
  /** A session on this computer. */
  | { kind: 'local'; sessionId: string }
  /** A session on a paired computer that is connected: read it there. */
  | { kind: 'remote'; computerId: string; computerName: string; sessionId: string }
  /** A session on a paired computer that can't be read now, and the line the thread shows in its place. */
  | { kind: 'blocked'; computerId: string; computerName: string | null; sessionId: string; line: string };

/** The paired computers' page in Settings, where each line below points. */
const SETTINGS = 'Settings › Remote';

export function threadSource(job: string, computers: ReadonlyArray<Pick<Computer, 'id' | 'name' | 'state'>> | null | undefined): ThreadSource {
  const remote = parseRemoteRowId(job);
  if (!remote) return { kind: 'local', sessionId: job };
  const { computerId, sessionId } = remote;
  const computer = computers?.find((c) => c.id === computerId) ?? null;
  if (!computer) return { kind: 'blocked', computerId, computerName: null, sessionId, line: `This session is on a computer that isn’t paired with this one · ${SETTINGS}` };
  const base = { computerId, computerName: computer.name, sessionId };
  switch (computer.state) {
    case 'connected':
      return { kind: 'remote', ...base };
    case 'connecting':
      return { kind: 'blocked', ...base, line: `Connecting to ${computer.name}…` };
    case 'unpaired':
      return { kind: 'blocked', ...base, line: `${computer.name} is no longer paired with this computer · ${SETTINGS}` };
    default:
      return { kind: 'blocked', ...base, line: `${computer.name} is offline` };
  }
}

/**
 * The line in place of a remote job's conversation when its computer refused to give it. That computer answers "No such
 * session" (NOT_FOUND) for one outside what it shares with this one, for a deleted one and, before
 * `REMOTE_FEATURE_READ_DONE`, for one in Done: `elsewhere` says which. FORBIDDEN is its Settings › Remote, which keeps
 * it from this computer. Anything else is its own message. Null: not known yet.
 */
export function remoteReadRefusal(computerName: string, error: { code?: unknown; message?: unknown }, elsewhere: Elsewhere | null = null): string | null {
  if (error.code === 'NOT_FOUND') {
    if (elsewhere?.kind === 'asking') return null;
    if (elsewhere && elsewhere.kind !== 'hidden' && elsewhere.kind !== 'done') return elsewhereLine(computerName, elsewhere);
  }
  if (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN') return `Reading this session on ${computerName} is off · ${SETTINGS} on ${computerName}`;
  if (error.code === 'UNAVAILABLE') return `${computerName} is offline`;
  const message = typeof error.message === 'string' && error.message.trim() ? error.message.trim() : 'it gave no reason';
  return `Couldn’t read this session on ${computerName}: ${message}`;
}

/** A remote job's session as its computer lists it, or null: not listed yet, not shared with this computer, or in Done (`useSessionElsewhere`). */
export function remoteSessionOf(source: ThreadSource, lists: ReadonlyMap<string, { sessions: readonly RemoteSession[] }>): RemoteSession | null {
  if (source.kind === 'local') return null;
  return lists.get(source.computerId)?.sessions.find((s) => s.id === source.sessionId) ?? null;
}
