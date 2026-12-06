import { MessagesSquare } from 'lucide-react';
import type { AgentMessageView, NamedCompanion } from '@seshboard/protocol/client';
import { useSessions } from '../../state/sessionsStore.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { CompanionAvatar } from '../companions/CompanionAvatar.tsx';
import { useAvatarState } from '../companions/useCompanionFace.ts';

/**
 * A message another session's agent sent this one (#419, message_session): a dashed row with who sent it, not a prompt
 * card, since you didn't write it. The sender opens on a click when it runs on this computer.
 */
export function AgentMessageNote({ message }: { message: AgentMessageView }) {
  // A companion's reply (@Nova): its head beside it.
  const companion = useCompanions((s) => (message.computer ? null : (s.companions.find((c) => c.sessionId === message.sessionId) ?? null)));
  return (
    <div className="flex min-w-0 items-start gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-meta text-muted" data-agent-message={message.sessionId}>
      {companion ? <CompanionHead companion={companion} /> : <MessagesSquare size={13} aria-hidden className="mt-0.5 shrink-0 text-faint" />}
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
          {message.computer ? ` on ${message.computer}` : ''}
          {', an agent'}
        </p>
        <p className="mt-1 text-ui whitespace-pre-wrap text-text [overflow-wrap:anywhere] select-text">{message.text}</p>
      </div>
    </div>
  );
}

/** A companion's head at 24px, in its state now; its name is in the text beside it. */
function CompanionHead({ companion }: { companion: NamedCompanion }) {
  const face = useAvatarState(companion);
  return <CompanionAvatar companion={companion} state={face} size={24} labelled={false} className="-my-0.5" />;
}
