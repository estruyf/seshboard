import { useContext } from 'react';
import { ChevronRight } from 'lucide-react';
import { useComputers } from '../../state/computersStore.ts';
import { parseRemoteRowId } from '../../state/remoteSelection.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { DetailedChatContext } from '../detailed/DetailedChatContext.ts';
import { startedSession } from './startedSession.ts';

/**
 * Under a start_session or start_orchestrator call: the session it started as a link that opens it
 * (`Started "Browser history" ›`), on another computer too. A start that waits in the queue or that you did not allow
 * says so, without a link. In a companion's Detailed chat the message that started it has it in its Started list already.
 */
export function StartedSessionLine({ item }: { item: { name: string; input: unknown; result: { text: string; isError: boolean } | null } }) {
  const started = startedSession(item.name, item.input, item.result);
  const id = started?.kind === 'started' ? started.sessionId : null;
  const remote = id ? parseRemoteRowId(id) : null;
  // Its title now, from this computer's list or the paired computer's: the session may have been renamed.
  const local = useSessions((s) => (id && !remote ? s.sessions.get(id)?.title : undefined));
  const there = useComputers((s) => (remote ? s.lists.get(remote.computerId)?.sessions.find((x) => x.id === remote.sessionId)?.title : undefined));
  const computer = useComputers((s) => (remote ? s.status?.computers.find((c) => c.id === remote.computerId)?.name : undefined));
  const inThreads = useContext(DetailedChatContext) !== null;
  if (!started || started.kind === 'failed' || (inThreads && (started.kind === 'started' || started.kind === 'queued'))) return null;
  if (started.kind !== 'started') {
    return (
      <p className="ml-6 flex min-w-0 items-center text-meta text-muted" data-started-session={started.kind}>
        <span className="min-w-0 truncate">{started.kind === 'queued' ? `“${started.title}” waits in the queue` : `Not started: “${started.title}”`}</span>
      </p>
    );
  }
  const title = local ?? there ?? started.title;
  const open = () => (remote ? useComputers.getState().openSession(remote) : useSessions.getState().select(started.sessionId));
  return (
    <p className="ml-6 flex min-w-0 items-center" data-started-session="started">
      <button
        type="button"
        onClick={open}
        data-tooltip={remote ? `Open it on ${computer ?? 'the other computer'}` : 'Open the session'}
        className="flex min-w-0 items-center gap-0.5 rounded text-ui text-link hover:underline"
        data-started-session-open={started.sessionId}
      >
        <span className="min-w-0 truncate">
          Started “{title}”{remote && computer ? ` on ${computer}` : ''}
        </span>
        <ChevronRight size={13} className="shrink-0" aria-hidden />
      </button>
    </p>
  );
}
