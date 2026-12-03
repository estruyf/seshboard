import { useEffect, useMemo, useState } from 'react';
import type { TranscriptMessage } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { buildDisplayItems } from './displayItems.ts';
import { replyImageGalleries, ReplyImagesContext } from './replyImages.ts';
import { TranscriptItem } from './TranscriptItem.tsx';

/**
 * The subagent's own conversation, loaded from its transcript file when the
 * Task card is opened. Refreshes every 2 s while the subagent is still running.
 * `fill`: no height limit, for a panel that scrolls as a whole. `agentId`: a workflow's agent, which has no tool call of its own.
 */
export function SubagentRun({ sessionId, toolUseId, agentId, running, cwd, fill = false }: { sessionId: string; toolUseId: string; agentId?: string; running: boolean; cwd: string | null; fill?: boolean }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [messages, setMessages] = useState<TranscriptMessage[] | null>(null);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    const load = () =>
      client
        .call('transcript.subagent', { sessionId, toolUseId, ...(agentId ? { agentId } : {}) })
        .then((r) => !cancelled && setMessages(r.messages))
        .catch(() => !cancelled && setMessages([]));
    void load();
    const timer = running ? setInterval(load, 2_000) : undefined;
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [client, sessionId, toolUseId, agentId, running]);

  const items = useMemo(() => buildDisplayItems(messages ?? []), [messages]);
  const galleries = useMemo(() => replyImageGalleries(items), [items]);
  if (messages === null) return <p className="py-1 text-ui text-muted">Loading the subagent’s work…</p>;
  if (items.length === 0) return <p className="py-1 text-ui text-muted">{running ? 'The subagent is starting…' : 'No transcript was saved for this subagent.'}</p>;
  return (
    <div className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 border-l-2 border-accent-ink/30 py-1 pl-3 ${fill ? '' : 'max-h-[420px] overflow-y-auto'}`} data-subagent-run>
      <ReplyImagesContext.Provider value={galleries}>
        {items.map((item) => (
          <TranscriptItem key={item.key} item={item} cwd={cwd} sessionId={sessionId} />
        ))}
      </ReplyImagesContext.Provider>
    </div>
  );
}
