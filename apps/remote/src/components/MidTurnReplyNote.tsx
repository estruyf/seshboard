import { createContext, useContext } from 'react';
import { CornerDownRight } from 'lucide-react';
import type { MidTurnReply } from '@seshboard/protocol/remote-client';

/** Claude's answers to messages sent while it worked, in the session on screen (`midTurnReplies.changed`). */
export const MidTurnRepliesContext = createContext<readonly MidTurnReply[]>([]);

/** Claude's short answer under the message it answers, in the conversation or in Up next. Text only, as everything from a session is. */
export function MidTurnReplyNote({ messageUuid, className = '' }: { messageUuid: string; className?: string }) {
  const reply = useContext(MidTurnRepliesContext).find((r) => r.messageUuid === messageUuid);
  if (!reply) return null;
  const waiting = reply.text === null;
  return (
    <div role="status" className={`flex min-w-0 items-start gap-1.5 text-ui text-muted ${className}`} data-remote-mid-turn-reply={messageUuid} data-mid-turn-state={waiting ? 'waiting' : 'answered'}>
      {waiting ? <span aria-hidden className="mt-0.5 size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-accent-ink/25 border-t-accent-ink" /> : <CornerDownRight aria-hidden className="mt-0.5 size-3.5 shrink-0 text-faint" />}
      <span className="min-w-0 break-words whitespace-pre-wrap">
        {waiting ? (
          'Claude is answering…'
        ) : (
          <>
            <span className="sr-only">Claude answered while working: </span>
            {reply.text}
          </>
        )}
      </span>
    </div>
  );
}
