import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CompanionRelay } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useSecondClock } from '../../lib/secondClock.ts';
import { holdRead } from '../../state/heldRead.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import type { RowStatus } from '../../state/sidebarRows.ts';
import { PROVIDER_ICONS } from '../providers/ProviderMark.tsx';
import { agentNameOf } from '../sidebar/rowLabel.ts';
import { formatDuration } from '../transcript/ActivityGroup.tsx';
import { buildDisplayItems, groupActivity, type RenderItem } from '../transcript/displayItems.ts';
import { FileLinksProvider } from '../transcript/FileLink.tsx';
import { TranscriptItem } from '../transcript/TranscriptItem.tsx';
import { useMarkRead } from '../transcript/useMarkRead.ts';
import { useTranscript } from '../transcript/useTranscript.ts';
import { Button } from '../ui/Button.tsx';
import { compactThread, finalMessageKey, fromThread, liveRow, THREAD_TURNS, threadReadSummary } from './jobThread.ts';
import { CornerUpLeft } from 'lucide-react';

/*
 * A job's thread shows its session (#424, board 16): the session's own transcript, live, with the transcript's own
 * items in a compact form. The last turn or two, "Show earlier" above them, the steps folded into one line each, a "now"
 * row while it works, and the end followed while you are at the bottom. No tools rail, diffs or terminal: ⤢ Open full
 * has them.
 */

/** Within this many px of the bottom counts as at the end: the thread follows, and reading it can count. */
const AT_END_PX = 24;

export function JobSessionThread({ job, status, relays, onReply }: { job: string; status: RowStatus | undefined; relays: readonly CompanionRelay[]; /** Reply on its final message: quotes it into the thread's box, to the session. */ onReply?(text: string): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const summary = useSessions((s) => s.sessions.get(job) ?? null);
  const cwd = summary?.cwd ?? summary?.projectRoot ?? null;
  const { status: loadStatus, messages } = useTranscript(job);
  const display = useMemo(() => buildDisplayItems(messages), [messages]);
  const grouped = useMemo<RenderItem[]>(() => groupActivity(display), [display]);
  const [turns, setTurns] = useState(THREAD_TURNS);
  const shown = useMemo(() => compactThread(grouped, turns), [grouped, turns]);
  // What it does now, in the same words as its card (`liveLine`): the call its host says it is in.
  const step = useHosts((s) => s.hosts.get(job)?.step);
  const live = liveRow({ status, items: display, step });
  const now = useSecondClock(live !== null);

  // Follow the end while you are at the bottom, as the transcript does.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [atEnd, setAtEnd] = useState(true);
  const following = useRef(true);
  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const end = el.scrollHeight - el.scrollTop - el.clientHeight <= AT_END_PX;
    following.current = end;
    setAtEnd(end);
  }, []);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [shown.items, live?.text]);

  // Reading it in the thread counts as reading the session, through the session view's own rule (Settings › Sessions):
  // only once the session's last turn shows (it always does) and you are at its end. Held in To review until you leave.
  const loaded = loadStatus === 'ready';
  useMarkRead(client, job, threadReadSummary({ loaded, atEnd, summary }), () => {
    holdRead(job);
    // Read here at once, as Done and Review later do, so the job's state follows before the engine's summary comes.
    useSessions.getState().patchSummary(job, { unread: false, viewedAt: Date.now() });
  });

  // Its final message, while its turn is over: Reply quotes it into the box, to the session.
  const finalKey = live ? null : finalMessageKey(shown.items);
  const agent = agentNameOf(summary);
  const AgentIcon = PROVIDER_ICONS[summary?.provider ?? 'claude'];
  return (
    <FileLinksProvider cwd={cwd}>
      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-3 pb-2" data-companion-thread-body data-job-thread-session={job} data-job-thread-at-end={atEnd || undefined}>
        <p className="pt-2 text-meta text-muted" data-job-thread-label>
          The session's own conversation · live
        </p>
        {shown.earlier > 0 && (
          <div className="flex justify-center pt-2">
            <Button
              variant="quiet"
              size="sm"
              onClick={() => {
                following.current = false;
                setTurns((n) => n + THREAD_TURNS);
              }}
              data-job-thread-earlier={shown.earlier}
            >
              Show earlier
            </Button>
          </div>
        )}
        {loadStatus === 'loading' && !shown.items.length && <p className="pt-3 text-ui text-muted">Loading the session…</p>}
        {loadStatus === 'error' && <p className="pt-3 text-ui text-error">Couldn't read this session.</p>}
        {shown.items.map((item, index) => {
          const prev = shown.items[index - 1];
          // The agent's head on the first of its messages after yours.
          const head = item.kind === 'text' && !item.subagent && (!prev || prev.kind === 'user' || prev.kind === 'command');
          const yours = fromThread(item, relays, job);
          return (
            <div key={item.key} className="pt-3" data-job-thread-item={item.key} data-job-thread-kind={item.kind}>
              {head && (
                <p className="mb-1 flex items-center gap-1.5 text-meta font-semibold text-text" data-job-thread-agent>
                  <AgentIcon size={14} aria-hidden />
                  {agent}
                </p>
              )}
              {yours && (
                <p className="mb-1 text-right text-meta text-muted" data-job-thread-from-thread>
                  You, from this thread
                </p>
              )}
              <TranscriptItem item={item} cwd={cwd} sessionId={job} />
              {onReply && item.kind === 'text' && item.key === finalKey && (
                <div className="mt-1 flex">
                  <Button variant="quiet" size="sm" icon={<CornerUpLeft size={13} aria-hidden />} onClick={() => onReply(item.text)} data-tooltip="Quote it in the box, to the session" data-job-thread-reply={item.key}>
                    Reply
                  </Button>
                </div>
              )}
            </div>
          );
        })}
        {live && (
          // What it does now, in the warning tint, and for how long.
          <div className="mt-3 flex min-w-0 items-center gap-2 rounded-lg bg-warn/10 px-2.5 py-1.5 text-ui" role="status" data-job-thread-now>
            <span aria-hidden className="size-1.5 shrink-0 animate-pulse rounded-full bg-warn" />
            <span className="min-w-0 flex-1 truncate text-text">{live.text}</span>
            {live.since !== null && <span className="shrink-0 text-meta text-muted tabular-nums">{formatDuration(now - live.since)}</span>}
          </div>
        )}
      </div>
    </FileLinksProvider>
  );
}
