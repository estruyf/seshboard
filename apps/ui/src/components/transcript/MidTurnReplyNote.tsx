import { CornerDownRight } from 'lucide-react';
import { useMidTurnReply } from '../../state/midTurnReplies.ts';

/**
 * Claude's answer to a message you sent while it worked, quiet under that message: first that it is answering, then the
 * answer. Nothing for a message without one. Text only: it is one to three sentences. `row`: under a row of Up next.
 */
export function MidTurnReplyNote({ messageUuid, row = false }: { messageUuid: string; row?: boolean }) {
  const reply = useMidTurnReply(messageUuid);
  if (!reply) return null;
  const waiting = reply.text === null;
  return (
    <div role="status" className={`flex min-w-0 items-start gap-1.5 text-muted ${row ? 'pr-2 pb-1 pl-3 text-meta' : 'mt-1.5 max-w-[80%] px-1 text-ui'}`} data-mid-turn-reply={messageUuid} data-mid-turn-state={waiting ? 'waiting' : 'answered'}>
      {waiting ? (
        <span className="mt-0.5 size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-accent-ink/25 border-t-accent-ink" aria-hidden />
      ) : (
        <CornerDownRight size={12} className="mt-0.5 shrink-0 text-faint" aria-hidden />
      )}
      <span className="min-w-0 whitespace-pre-wrap select-text [overflow-wrap:anywhere]">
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
