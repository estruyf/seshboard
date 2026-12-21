import type { MouseEvent, ReactNode } from 'react';
import { chatDay, chatTime } from '@seshboard/protocol/remote-client';
import type { RowAuthor } from '../lib/detailedChat.ts';
import { ClaudeIcon } from './ClaudeIcon.tsx';
import { BoxFace } from './CompanionParts.tsx';
import { useDetailedChat } from './usePhoneDetailed.ts';
import { useMessageTap } from './useMessageTap.ts';

/** Where the text of a message starts, for what belongs under it: past the avatar's column. */
export const TEXT_COLUMN = 'pl-10';

/**
 * A row of a team chat (board 22): the avatar, the name and the time on one line, and what was said under it, yours
 * too. The computer never tells a phone what your account is called, so you are "You" here. `state`: at the end of that
 * line, where a request stands. `device`: the phone or computer it was sent from. `menu`: what you can do with it, last
 * on that line. `onTap`: a tap on what it says or on that line.
 */
export function PhoneMessageRow({ by, at, device, state, menu, onTap = null, children }: { onTap?: ((event: MouseEvent<HTMLElement>) => void) | null; by: RowAuthor; at: number | null; device?: string | undefined; state?: ReactNode; menu?: ReactNode; children: ReactNode }) {
  const { companion, now } = useDetailedChat();
  const tap = useMessageTap('[data-quote-source], [data-remote-byline]', onTap);
  return (
    <div {...tap} className="grid grid-cols-[1.875rem_minmax(0,1fr)] gap-x-2.5" data-remote-message-row={by}>
      {by === 'companion' ? (
        <span className="size-7.5" aria-hidden>
          <span className="flex size-6 origin-top-left scale-125">
            <BoxFace companion={companion} state="done" size={24} />
          </span>
        </span>
      ) : (
        <span className={`flex size-7.5 items-center justify-center rounded-full text-ui font-semibold ${by === 'you' ? 'bg-profile-purple text-bg' : 'bg-text/8 text-muted'}`} aria-hidden>
          {by === 'you' ? 'Y' : <ClaudeIcon size={16} />}
        </span>
      )}
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="flex min-w-0 items-baseline gap-2" data-remote-byline={by}>
          <span className="truncate text-ui font-semibold">{by === 'you' ? 'You' : by === 'update' ? 'A session' : companion.name}</span>
          {at !== null && <span className="shrink-0 text-meta text-faint tabular-nums">{chatTime(at, now)}</span>}
          {device && (
            <span className="min-w-0 shrink-[99] truncate text-meta text-faint" data-remote-from={device}>
              <span aria-hidden>· </span>
              <span className="sr-only">from </span>
              {device}
            </span>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-1 self-center">
            {state}
            {menu}
          </span>
        </p>
        {children}
      </div>
    </div>
  );
}

/** The day the messages under it are from. */
export function DayLine({ at }: { at: number }) {
  const { now } = useDetailedChat();
  const day = chatDay(at, now);
  return (
    <div className="flex items-center gap-3 text-meta text-muted" role="separator" aria-label={day} data-remote-chat-day={day}>
      <span className="h-px flex-1 bg-border" />
      {day}
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/** What the companion writes now, as the message it becomes; `writing` off: the line that says it works. */
export function PhoneWriting({ writing, children }: { writing: boolean; children: ReactNode }) {
  return writing ? (
    <PhoneMessageRow by="companion" at={null}>
      {children}
    </PhoneMessageRow>
  ) : (
    <div className={TEXT_COLUMN}>{children}</div>
  );
}
