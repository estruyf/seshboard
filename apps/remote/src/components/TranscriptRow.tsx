import { Fragment, useState, type ReactNode } from 'react';
import { canvasChangeCall, type BlockedNotice, type RemoteCompanionAsk } from '@seshboard/protocol/remote-client';
import type { ListedCompanion } from '../lib/companions.ts';
import type { TranscriptItem } from '../lib/steps.ts';
import type { resultsByCall } from '../lib/transcript.ts';
import { turnLine, type TurnEnd } from '../lib/turns.ts';
import { BlockedCard } from './BlockedCard.tsx';
import { CompanionAskView } from './CompanionParts.tsx';
import { SwipeToReply } from './CompanionReplyParts.tsx';
import { ItemView } from './MessageView.tsx';
import { ReadSheet } from './ReadSheet.tsx';
import { PhoneCanvasChange } from './SimpleChat.tsx';

/** What the rows of a conversation read from their session, the same in its chat and in a thread. */
export interface RowParts {
  results: ReturnType<typeof resultsByCall>;
  /** When each finished turn ended and how long it took, under its last reply. */
  ends: ReadonlyMap<string, TurnEnd>;
  /** What Seshboard stopped in this session, one card per reason, under the run that has the call. */
  blocked: readonly BlockedNotice[];
  /** The item the agent is on now. */
  live: string | null;
  companions: readonly ListedCompanion[];
  onOpenSession: ((sessionId: string) => void) | null;
  /** Quote: a reply, or what you selected, into the message box. */
  onQuote: (text: string) => void;
}

/** Read, for the rows of one list: the turn's replies in full, in a sheet. */
export function useReading({ ends, onQuote }: Pick<RowParts, 'ends' | 'onQuote'>): { read(key: string): void; sheet: ReactNode } {
  const [reading, setReading] = useState<string | null>(null);
  const end = reading === null ? undefined : ends.get(reading);
  return {
    read: setReading,
    sheet: end && (
      <ReadSheet
        texts={end.texts}
        onClose={() => setReading(null)}
        onQuote={(text) => {
          // The sheet covers the message box: it goes, so you see the quote land.
          setReading(null);
          onQuote(text);
        }}
      />
    ),
  };
}

/** One item of a conversation, with what belongs under it. `companion`: in that companion's chat; `onReply` starts a reply to it. */
export function TranscriptRow({ item: whole, parts, flash, compact = false, onRead, companion = null, onReply = null, onJump }: { item: TranscriptItem; parts: RowParts; flash: boolean; /** Each message's actions are icons on one line with the turn's time. */ compact?: boolean; onRead(key: string): void; companion?: ListedCompanion | null; onReply?: (() => void) | null; onJump?: (key: string) => void }) {
  const { results, ends, blocked, live, companions, onOpenSession, onQuote } = parts;
  const changed = whole.kind === 'run' ? whole.steps.flatMap((step) => (step.type === 'tool_use' ? (canvasChangeCall({ ...step, result: results.get(step.id) ?? null }) ?? []) : [])) : [];
  const item = changed.length && whole.kind === 'run' ? { ...whole, steps: whole.steps.filter((step) => step.type !== 'tool_use' || !changed.some((c) => c.callId === step.id)) } : whole;
  const end = item.kind === 'text' ? ends.get(item.key) : undefined;
  const view = (
    <ItemView
      item={item}
      results={results}
      live={live === item.key}
      onRead={end ? () => onRead(item.key) : undefined}
      onQuote={onQuote}
      companionOf={(sessionId) => companions.find((c) => c.sessionId === sessionId) ?? null}
      onOpenSession={onOpenSession}
      reply={companion ? { companion, onReply, onJump: onJump ?? null, compact, meta: end ? turnLine(end) : null } : null}
    />
  );
  return (
    <Fragment>
      <div className={`rounded-xl ${flash ? 'reply-flash' : ''}`} data-remote-item={item.key}>
        {item.kind === 'run' && !item.steps.length ? null : onReply ? <SwipeToReply onReply={onReply}>{view}</SwipeToReply> : view}
        {/* What a canvas's action changed is a card in place of its step. */}
        {changed.map((call) => (
          <div key={call.callId} className={item.kind === 'run' && item.steps.length ? 'mt-2' : ''}>
            <PhoneCanvasChange call={call} color={null} />
          </div>
        ))}
      </div>
      {item.kind === 'run' && blocked.map((notice) => item.steps.some((step) => step.type === 'tool_use' && step.id === notice.callId) && <BlockedCard key={notice.key} notice={notice} />)}
      {end && !(compact && companion) && (
        <p className="-mt-3 text-meta whitespace-nowrap text-faint tabular-nums" data-turn-meta>
          {turnLine(end)}
        </p>
      )}
    </Fragment>
  );
}

/** Your `@Nova …` question from this session, where you asked it, and its answer. */
export function AskRow({ ask, companions, onOpenSession }: { ask: RemoteCompanionAsk } & Pick<RowParts, 'companions' | 'onOpenSession'>) {
  const companion = companions.find((c) => c.id === ask.companionId) ?? null;
  return <CompanionAskView ask={ask} companion={companion} onOpen={companion?.sessionId && onOpenSession ? () => onOpenSession(companion.sessionId!) : null} />;
}
