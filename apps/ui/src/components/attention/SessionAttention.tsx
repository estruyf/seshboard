import { useEffect, useRef, useState } from 'react';
import { waitedText } from '@seshboard/protocol/client';
import { openRow } from '../../state/useRemoteRows.ts';
import { AttentionChip, STATE_PHRASE, StateSquare } from './AttentionLook.tsx';
import { useNextWaiting, useSessionWait, useShowWaiting, useStateColour } from './useAttention.ts';

/** The session header's chip: "Question · waited 31m", while the session waits and its state shows in colour (Settings › Attention). */
export function SessionAttentionChip({ sessionId }: { sessionId: string }) {
  const wait = useSessionWait(sessionId);
  const showWaiting = useShowWaiting();
  const colour = useStateColour(wait?.state ?? null);
  if (!wait || !colour) return null;
  return <AttentionChip state={wait.state} waitedMs={showWaiting ? wait.ms : null} className="@max-[560px]:hidden" />;
}

/**
 * After you answer a question or an OK here: a quiet line that names the session that waited longest, and opens it on
 * a click ("Next: Release notes needs your OK, waiting 22m"). Gone once this session asks again, or nothing else waits.
 */
export function NextWaitingLine({ sessionId, asking }: { sessionId: string; asking: boolean }) {
  const [answered, setAnswered] = useState(false);
  const before = useRef({ sessionId, asking });
  useEffect(() => {
    const was = before.current;
    if (was.sessionId !== sessionId) setAnswered(false);
    else if (was.asking && !asking) setAnswered(true);
    else if (asking) setAnswered(false);
    before.current = { sessionId, asking };
  }, [sessionId, asking]);
  const next = useNextWaiting(sessionId);
  const showWaiting = useShowWaiting();
  const colour = useStateColour(next?.wait.state ?? null);
  if (!answered || !next) return null;
  const waited = showWaiting ? `, waiting ${waitedText(next.wait.ms)}` : '';
  return (
    <button
      type="button"
      onClick={() => openRow(next.row.id)}
      className="flex w-full items-center gap-2.5 rounded-lg bg-text/6 px-3 py-2 text-left text-ui text-muted hover:text-text"
      data-next-waiting={next.row.id}
    >
      {colour && <StateSquare state={next.wait.state} size={16} />}
      <span className="min-w-0 flex-1 truncate">
        Next: <span className="font-semibold text-text">{next.row.title || 'Untitled session'}</span> {STATE_PHRASE[next.wait.state]}
        {waited}.
      </span>
    </button>
  );
}
