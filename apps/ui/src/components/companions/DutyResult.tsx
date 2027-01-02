import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { dutyResultText, isDutyResult, visualOf, type CompanionCard, type RemoteCardPart } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { openRow } from '../../state/useRemoteRows.ts';
import { RemoteText } from '../computers/RemoteText.tsx';
import { RemoteFileContext } from '../filePreview/remotePreview.ts';
import { Markdown } from '../transcript/Markdown.tsx';
import { RemoteVisual } from '../transcript/RemoteVisual.tsx';
import { VisualBlock } from '../transcript/VisualBlock.tsx';
import { VisualHostContext, type VisualHost } from '../transcript/visualHost.ts';
import { Button } from '../ui/Button.tsx';
import { CardHandlersContext } from './CompanionCardView.tsx';

/*
 * What a duty found, as a message from the companion: the session's whole answer with its visuals where they belong, or
 * the card's own title and line. The engine keeps the answer with the card, so it is here also after its session was
 * put in Done or went on. The same for a companion on another computer, as remote text and remote visuals.
 */

/** What cards show of sessions, by card, once read: one's answer never changes, and the chat's rows come and go. */
const useParts = create<{ parts: ReadonlyMap<string, readonly RemoteCardPart[]> }>()(() => ({ parts: new Map() }));
const keep = (cardId: string, parts: readonly RemoteCardPart[]) => useParts.setState((s) => ({ parts: new Map(s.parts).set(cardId, parts) }));

type PartsState = 'none' | 'loading' | 'ready' | 'failed';

/** Reads what a card shows of a session, once it shows. Nothing for a card that shows none. */
function useCardParts(card: CompanionCard): { parts: readonly RemoteCardPart[]; state: PartsState; retry(): void } {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const handlers = useContext(CardHandlersContext);
  const parts = useParts((s) => s.parts.get(card.id));
  const [failed, setFailed] = useState(false);
  const has = Boolean(card.answer || card.visual);
  const wanted = has && !parts && !failed;
  const there = handlers ? handlers.parts : null;
  useEffect(() => {
    if (!wanted || (handlers ? !there : !client)) return;
    let live = true;
    (there ? there(card.id) : client!.call('companions.cardParts', { id: card.companionId, cardId: card.id }).then((r) => r.parts)).then(
      (all) => keep(card.id, all),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [wanted, client, there, handlers === null, card.id, card.companionId]);
  // That computer is back: ask again.
  useEffect(() => setFailed(false), [there, client]);
  return { parts: parts ?? NONE, state: !has ? 'none' : parts ? 'ready' : failed ? 'failed' : 'loading', retry: () => setFailed(false) };
}

const NONE: readonly RemoteCardPart[] = [];

/** The words of a duty's result, for Copy and a reply: its whole text once it is in. Null for anything else. */
export function useDutyResultText(card: CompanionCard | null): string | null {
  const parts = useParts((s) => (card ? s.parts.get(card.id) : undefined));
  return useMemo(() => (card && isDutyResult(card) ? dutyResultText(card, parts ?? NONE) : null), [card, parts]);
}

/** The parts themselves, in order. */
function Parts({ card, parts }: { card: CompanionCard; parts: readonly RemoteCardPart[] }) {
  const handlers = useContext(CardHandlersContext);
  const host = useContext(VisualHostContext);
  const chat = useCompanions((s) => s.companions.find((c) => c.id === card.companionId)?.sessionId ?? '');
  const there = handlers?.parts ?? null;
  // A visual left out for its size is asked for alone, from the card.
  const visuals = useMemo<VisualHost | null>(
    () =>
      host && {
        ...host,
        connected: there !== null,
        load: async (call) => {
          const [part] = there ? await there(card.id, Number(call.slice(call.lastIndexOf(':') + 1))) : [];
          return { input: inputOf(part), truncated: false };
        },
      },
    [host, there, card.id],
  );
  const body = parts.map((part, i) => {
    const id = `card:${card.id}:${i}`;
    if (part.kind === 'text') return handlers ? <RemoteText key={i} text={part.text} /> : <Markdown key={i} text={part.text} html />;
    if (handlers) return <RemoteVisual key={i} id={id} input={inputOf(part)} truncated={part.truncated === true} failed={false} sessionId="" />;
    const visual = visualOf({ widget_code: part.code, title: part.title });
    return visual && <VisualBlock key={i} id={id} visual={visual} sessionId={chat} />;
  });
  // Its files are the other session's: no picture here asks the chat's session for them.
  return handlers ? <VisualHostContext.Provider value={visuals}><RemoteFileContext.Provider value={null}>{body}</RemoteFileContext.Provider></VisualHostContext.Provider> : <>{body}</>;
}

const inputOf = (part: RemoteCardPart | undefined) => (part?.kind === 'visual' ? { ...(part.code ? { widget_code: part.code } : {}), title: part.title } : {});

/** What a card that stays a card shows of a session, under its line. */
export function CardParts({ card }: { card: CompanionCard }) {
  const { parts } = useCardParts(card);
  if (!parts.length) return null;
  return (
    <div className="mt-2 flex min-w-0 flex-col gap-3 text-body text-text" data-companion-card-parts={card.answer ? 'answer' : 'visual'}>
      <Parts card={card} parts={parts} />
    </div>
  );
}

export function DutyResult({ card }: { card: CompanionCard }) {
  const handlers = useContext(CardHandlersContext);
  const host = useContext(VisualHostContext);
  const { parts, state, retry } = useCardParts(card);
  const resized = host?.resized;
  const first = useRef(true);
  useLayoutEffect(() => {
    // The rest of it came in: a conversation read at its end stays there.
    if (!first.current) resized?.();
    first.current = false;
  }, [resized, state]);
  const said = parts.some((part) => part.kind === 'text');
  const open = card.actions.find((action) => action.kind === 'open-session' && action.arg)?.arg;
  return (
    <div className="flex min-w-0 flex-col gap-3 text-body select-text" data-duty-result={card.id} data-duty-result-state={state}>
      {!said && (
        <div>
          <p className="font-semibold [overflow-wrap:anywhere]">{card.title}</p>
          {card.line && <p className="mt-0.5 [overflow-wrap:anywhere]">{card.line}</p>}
        </div>
      )}
      <Parts card={card} parts={parts} />
      {state === 'loading' && (
        <p className="text-ui text-muted" role="status">
          {handlers && !handlers.parts ? 'The rest is on the other computer. It shows once that computer is connected and up to date.' : 'Getting the rest…'}
        </p>
      )}
      {state === 'failed' && (
        <div className="flex flex-wrap items-center gap-2 text-ui text-muted" role="status">
          The rest didn’t load.
          <Button size="sm" onClick={retry} data-duty-result-retry>
            Try again
          </Button>
        </div>
      )}
      {open && (
        <Button size="sm" className="self-start" onClick={() => (handlers ? handlers.openSession(open) : openRow(open))} data-duty-result-open={open}>
          Open session
        </Button>
      )}
    </div>
  );
}
