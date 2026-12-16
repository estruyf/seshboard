import { MessagesSquare } from 'lucide-react';
import { approvalNote, type AgentMessageView } from '@seshboard/protocol/client';
import { useSessions } from '../../state/sessionsStore.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { CompanionReplyBox } from '../companions/CompanionReplies.tsx';

/**
 * A message another session's agent sent this one (#419, message_session): a dashed row with who sent it, not a prompt
 * card, since you didn't write it. The sender opens on a click when it runs on this computer. A companion's own session
 * sends it in the companion's message box instead, with its face and colours (#424).
 */
export function AgentMessageNote({ message, at = null }: { message: AgentMessageView; at?: number | null }) {
  const companion = useCompanions((s) => (message.computer ? null : (s.companions.find((c) => c.sessionId === message.sessionId) ?? null)));
  // A relayed approval (`on_behalf_of_user`) says so in its sender: "Nova, approved by you" (on <computer>, from another).
  const approved = message.approval ? { 'data-agent-message-approved': message.approval } : ({} as Record<`data-${string}`, string>);
  if (companion) return <CompanionReplyBox companionId={companion.id} name={companion.name} note={message.approval ? approvalNote(message.approval) : null} face="done" at={at} text={message.text} line={null} data={{ 'data-agent-message': message.sessionId, 'data-companion-message': companion.name, ...approved }} />;
  return (
    <div className="flex min-w-0 items-start gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-meta text-muted" data-agent-message={message.sessionId} {...approved}>
      <MessagesSquare size={13} aria-hidden className="mt-0.5 shrink-0 text-faint" />
      <div className="min-w-0 flex-1">
        <p className="[overflow-wrap:anywhere]">
          {'Message from '}
          {message.computer ? (
            <span className="text-ui font-semibold text-text">{message.title}</span>
          ) : (
            <button type="button" className="text-ui font-semibold text-text hover:underline" onClick={() => useSessions.getState().select(message.sessionId)} data-agent-message-open={message.sessionId}>
              {message.title}
            </button>
          )}
          {message.computer && !message.approval ? ` on ${message.computer}` : ''}
          {`, ${message.approval ? approvalNote(message.approval, message.computer) : message.companion ? 'a companion' : 'an agent'}`}
        </p>
        <p className="mt-1 text-ui whitespace-pre-wrap text-text [overflow-wrap:anywhere] select-text">{message.text}</p>
      </div>
    </div>
  );
}
