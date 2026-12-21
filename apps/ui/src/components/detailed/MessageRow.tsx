import type { ReactNode } from 'react';
import { chatDay, chatTime } from '@seshboard/protocol/client';
import { useProfiles } from '../../state/profilesStore.ts';
import { CompanionAvatar } from '../companions/CompanionAvatar.tsx';
import { chatSide, itemAt, type ChatSide } from '../companions/companionChatLayout.ts';
import { ClaudeIcon } from '../providers/ClaudeIcon.tsx';
import type { RenderItem } from '../transcript/displayItems.ts';
import { FlatMessage } from '../transcript/flatMessage.ts';
import { TurnTook, useTurnTooltip } from '../transcript/TurnMeta.tsx';
import { useDetailed } from './DetailedChatContext.ts';

/** Where the text of a message starts, for what belongs under it: past the avatar's column. */
export const TEXT_COLUMN = 'pl-10';

/** Your name, as the account Claude Code is signed in with has it. */
function useYourName(): string {
  return useProfiles((s) => (s.profiles.find((p) => p.id === s.defaultId && p.account?.name) ?? s.profiles.find((p) => p.account?.name))?.account?.name) ?? 'You';
}

/** Who wrote it, at 30px: your initial, its face, or Claude's mark for a session. */
function RowAvatar({ side, you }: { side: ChatSide; you: string }) {
  const { companion } = useDetailed();
  if (side === 'companion') {
    return (
      <span className="relative size-7.5 overflow-visible" aria-hidden data-row-avatar={side}>
        <CompanionAvatar companion={companion} size={24} className="origin-top-left scale-125" state="default" labelled={false} />
      </span>
    );
  }
  return (
    <span className={`flex size-7.5 items-center justify-center rounded-full text-ui font-semibold ${side === 'you' ? 'bg-profile-purple text-bg' : 'bg-text/8 text-muted'}`} aria-hidden data-row-avatar={side}>
      {side === 'you' ? you.slice(0, 1).toUpperCase() : <ClaudeIcon size={16} />}
    </span>
  );
}

/** A row of a team chat (board 22): the avatar, the name and the time on one line, and what was said under it. */
function Row({ side, at, atTooltip, took, state, children }: { side: ChatSide; at: number | null; atTooltip?: string | undefined; took?: ReactNode; state?: ReactNode; children: ReactNode }) {
  const { companion, now } = useDetailed();
  const you = useYourName();
  return (
    <div className="grid grid-cols-[1.875rem_minmax(0,1fr)] gap-x-2.5" data-message-row={side}>
      <RowAvatar side={side} you={you} />
      <div className="min-w-0">
        <p className="@container/byline mb-0.5 flex min-w-0 items-baseline gap-2" data-message-byline={side}>
          <span className="truncate text-ui font-semibold text-text">{side === 'you' ? you : side === 'update' ? 'A session' : companion.name}</span>
          {at !== null && <span className="shrink-0 text-meta text-faint tabular-nums" data-tooltip={atTooltip}>{chatTime(at, now)}</span>}
          {took}
          {state}
        </p>
        {children}
      </div>
    </div>
  );
}

/** A message with who wrote it and when, in Messages, in a thread and under Waiting on you. `state`: at the end of that line, where a request stands. */
export function MessageRow({ item, state, children }: { item: RenderItem; state?: ReactNode; children: ReactNode }) {
  const atTooltip = useTurnTooltip(item.key);
  return (
    <FlatMessage.Provider value={true}>
      <Row side={chatSide(item)} at={itemAt(item)} atTooltip={atTooltip} took={<TurnTook itemKey={item.key} />} state={state}>
        {children}
      </Row>
    </FlatMessage.Provider>
  );
}

/** What the companion writes now, as the message it becomes; `writing` off: the line that says it works. */
export function WritingRow({ writing, children }: { writing: boolean; children: ReactNode }) {
  return writing ? (
    <Row side="companion" at={null}>
      {children}
    </Row>
  ) : (
    <div className={TEXT_COLUMN}>{children}</div>
  );
}

/** The day the messages under it are from. */
export function DayLine({ at }: { at: number }) {
  const { now } = useDetailed();
  const day = chatDay(at, now);
  return (
    <div className="mb-3 flex items-center gap-3 text-meta text-muted" role="separator" aria-label={day} data-chat-day={day}>
      <span className="h-px flex-1 bg-border" />
      {day}
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}
