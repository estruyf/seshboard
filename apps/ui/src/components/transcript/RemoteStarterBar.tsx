import { CornerDownRight } from 'lucide-react';
import { useComputers } from '../../state/computersStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';

/**
 * Under the header of a session an agent on another computer started (#419, start_session with computer): "Started by
 * “<its session>” on <computer>". Open when one of the paired computers' lists has that session, so it can open here.
 */
export function RemoteStarterBar({ sessionId }: { sessionId: string }) {
  const startedBy = useSessions((s) => s.sessions.get(sessionId)?.startedBy ?? null);
  const agentId = useSessions((s) => s.sessions.get(sessionId)?.startedByAgent ?? null);
  const where = useComputers((s) => {
    if (!agentId) return null;
    for (const [computerId, list] of s.lists) if (list.sessions.some((x) => x.id === agentId)) return computerId;
    return null;
  });
  if (!startedBy || !agentId) return null;
  return (
    <div className="flex min-h-8 shrink-0 items-center gap-x-1.5 border-b border-border px-6 py-1 text-meta text-muted" data-remote-starter={agentId}>
      <CornerDownRight size={12} className="shrink-0 text-remote" aria-hidden />
      <span className="shrink-0">Started by</span>
      <span className="min-w-0 truncate font-semibold text-text">{startedBy}</span>
      {where && (
        <>
          <span aria-hidden>·</span>
          <button type="button" className="shrink-0 text-link hover:underline" onClick={() => useComputers.getState().openSession({ computerId: where, sessionId: agentId })} data-remote-starter-open>
            Open
          </button>
        </>
      )}
    </div>
  );
}
