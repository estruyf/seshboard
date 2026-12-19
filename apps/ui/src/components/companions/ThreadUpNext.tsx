import { useMemo } from 'react';
import type { CompanionRelay, ImageAttachment } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useStableHandlers } from '../../lib/useStableCallback.ts';
import { passFocusGate } from '../../state/focusGate.ts';
import { isActiveHost, useHosts } from '../../state/hostsStore.ts';
import { useLimits } from '../../state/limitsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { useMidTurnRepliesSync } from '../../state/midTurnReplies.ts';
import { useUpNext } from '../../state/upNextStore.ts';
import { UpNext, type UpNextActions } from '../composer/UpNext.tsx';
import { sessionUpNext } from '../composer/upNext.ts';
import { queuedFromThread } from './jobThread.ts';

/**
 * A job's Up next in its thread, above the thread's message box: the session's whole queue (what you queued here, in the
 * session view or from the phone), drawn by the session view's own list in its compact form, with the same actions.
 * What you queued here says "from this thread". "Ask <companion> instead" never queues on the session, so it isn't here.
 */
export function ThreadUpNext({
  job,
  relays,
  onEdit,
  onError,
}: {
  job: string;
  relays: readonly CompanionRelay[];
  /** Edit: the message, taken out of the queue, back in the thread's box (to the session). */
  onEdit(text: string, attachments: ImageAttachment[]): void;
  onError(message: string): void;
}) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const host = useHosts((s) => s.hosts.get(job));
  const activeHost = isActiveHost(host) ? host : null;
  const kept = useUpNext((s) => s.queues.get(job));
  useMidTurnRepliesSync(job);
  const { queue, hold } = sessionUpNext(activeHost, kept);
  const profileId = activeHost?.profileId ?? null;
  const limited = useLimits((s) => profileId !== null && s.state.limits.some((l) => l.profileId === profileId));
  const fromThread = useMemo(() => queuedFromThread(queue, relays, job), [queue, relays, job]);
  const busy = activeHost?.state === 'running' || activeHost?.state === 'needs-you';
  // Sending from Up next brings a session that isn't running back, which the focus limit has a say in.
  const allowed = async () => Boolean(activeHost) || (await passFocusGate({ target: job })) === 'start';
  // The same object on every render, each action reading this render's state: Up next is memoised.
  const actions = useStableHandlers<UpNextActions>({
    edit: (message) =>
      void client
        ?.call('session.queue.remove', { sessionId: job, id: message.id })
        .then(({ message: taken }) => taken && onEdit(taken.text, taken.attachments))
        .catch((e: Error) => onError(`Could not take the message back: ${e.message}`)),
    remove: (message) =>
      void client
        ?.call('session.queue.remove', { sessionId: job, id: message.id })
        .then(({ message: removed }) => {
          if (!removed) return;
          const at = queue.findIndex((m) => m.id === message.id);
          toast('Removed from Up next', {
            undo: () => {
              // Still working: back in its place. Otherwise it would go at once, so it returns to the box instead.
              if (!busy) return onEdit(removed.text, removed.attachments);
              void client
                .call('session.send', { sessionId: job, text: removed.text, attachments: removed.attachments, fork: false, mode: 'queue' })
                .then((r) => (r.queued && at > 0 ? client.call('session.queue.move', { sessionId: job, id: r.messageUuid, toIndex: at }) : undefined))
                .catch(() => {});
            },
          });
        })
        .catch((e: Error) => onError(`Could not remove the message: ${e.message}`)),
    sendNow: (message) =>
      void allowed()
        .then((go) => (go ? client?.call('session.queue.sendNow', { sessionId: job, id: message.id }) : undefined))
        .catch((e: Error) => onError(`Could not send the message: ${e.message}`)),
    move: (id, toIndex) => void client?.call('session.queue.move', { sessionId: job, id, toIndex }).catch(() => {}),
    resume: () =>
      void allowed()
        .then((go) => (go ? client?.call('session.queue.resume', { sessionId: job }) : undefined))
        .catch((e: Error) => onError(`Could not send the next message: ${e.message}`)),
  });
  if (queue.length === 0) return null;
  return (
    <div className="pb-1" data-job-thread-up-next={job}>
      <UpNext queue={queue} hold={hold} limited={limited} actions={actions} compact fromThread={fromThread} />
    </div>
  );
}

/** How many messages wait in a job's Up next (its host's, else what the engine kept), for its card's meta line. */
export function useQueuedCount(job: string): number {
  const live = useHosts((s) => {
    const host = s.hosts.get(job);
    return isActiveHost(host) ? host.queue.length : null;
  });
  const kept = useUpNext((s) => s.queues.get(job)?.length ?? 0);
  return live ?? kept;
}
