import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import { VISUAL_TOOL, type CardPart, type RemoteCardPart, type RemoteCompanionCard } from '@seshboard/protocol/remote-client';
import { FileImageContext, FileOpenerContext } from './fileOpener.ts';
import { Markdown } from './Markdown.tsx';
import { PhoneVisual, PhoneVisualContext, VisualResizedContext } from './PhoneVisual.tsx';
import { Button } from './ui.tsx';
import { useNear } from './useNear.ts';

/*
 * What a duty found, as a message from the companion: the session's whole answer with its visuals where they belong, or
 * the card's own title and line. The computer keeps the answer with the card, so it is here also after its session was
 * put in Done or went on.
 */

/** `companion.cardParts` for the chat on screen; null while the computer isn't connected, or an older one that has none. */
export type LoadCardParts = (cardId: string, index?: number) => Promise<readonly RemoteCardPart[]>;
export const CardPartsContext = createContext<LoadCardParts | null>(null);

/** What was read before, by card: back in the chat it is there at once. A card's answer never changes. */
const read = new Map<string, readonly RemoteCardPart[]>();

export interface WholeResult {
  /** Null until they are in, and for a card without any. */
  parts: readonly RemoteCardPart[] | null;
  state: 'none' | 'loading' | 'ready' | 'failed';
  retry(): void;
}

/** Reads a result's answer once it comes near the view. `card` null: the row is no result. */
export function useResultParts(card: RemoteCompanionCard | null, ref: RefObject<HTMLElement | null>): WholeResult {
  const load = useContext(CardPartsContext);
  const near = useNear(ref);
  const [, drawn] = useState(0);
  const [failed, setFailed] = useState(false);
  const id = card && (card.answer || card.visual) ? card.id : null;
  const parts = id ? (read.get(id) ?? null) : null;
  const wanted = id !== null && parts === null && near && !failed;
  useEffect(() => {
    if (!wanted || !load) return;
    let live = true;
    load(id!).then(
      (all) => {
        read.set(id!, all);
        if (live) drawn((n) => n + 1);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [wanted, load, id]);
  // Connected again: ask again.
  useEffect(() => setFailed(false), [load]);
  return { parts, state: id === null ? 'none' : parts ? 'ready' : failed ? 'failed' : 'loading', retry: () => setFailed(false) };
}

export function DutyResult({ card, whole, onOpenSession }: { card: RemoteCompanionCard; whole: WholeResult; /** Null where no session opens (a companion's own app). */ onOpenSession: ((id: string) => void) | null }) {
  const load = useContext(CardPartsContext);
  const host = useContext(PhoneVisualContext);
  const resized = useContext(VisualResizedContext);
  useLayoutEffect(resized, [resized, whole.state]);
  const parts = whole.parts ?? [];
  const said = parts.some((part) => part.kind === 'text');
  const open = onOpenSession && card.actions.find((action) => action.kind === 'open-session' && action.arg);
  // A visual left out for its size is asked for alone, from the card: its session may be out of this phone's reach.
  const visuals = useMemo(
    () =>
      host && {
        ...host,
        load: load && (async (call: string) => {
          const [part] = await load(card.id, Number(call.slice(call.lastIndexOf(':') + 1)));
          return { input: inputOf(part), truncated: false };
        }),
      },
    [host, load, card.id],
  );
  return (
    <div className="flex min-w-0 flex-col gap-3" data-duty-result={card.id} data-duty-result-state={whole.state}>
      {!said && (
        <div>
          <p className="font-semibold">{card.title}</p>
          {card.line && <p className="mt-0.5 whitespace-pre-wrap">{card.line}</p>}
        </div>
      )}
      {/* Its files are the other session's: no link or picture here asks this chat's session for them. */}
      <PhoneVisualContext.Provider value={visuals}>
        <FileOpenerContext.Provider value={null}>
          <FileImageContext.Provider value={null}>
            {parts.map((part, i) =>
              part.kind === 'text' ? (
                <Markdown key={i} text={part.text} />
              ) : (
                <PhoneVisual key={i} call={{ type: 'tool_use', id: `card:${card.id}:${i}`, name: VISUAL_TOOL, input: inputOf(part), truncated: part.truncated === true }} failed={false} />
              ),
            )}
          </FileImageContext.Provider>
        </FileOpenerContext.Provider>
      </PhoneVisualContext.Provider>
      {whole.state === 'loading' && <p className="text-ui text-muted" role="status">{load ? 'Getting the rest…' : 'The rest shows once the computer is back.'}</p>}
      {whole.state === 'failed' && (
        <div className="flex flex-wrap items-center gap-2 text-ui text-muted" role="status">
          The rest didn’t load.
          <Button size="md" onClick={whole.retry} data-duty-result-retry>
            Try again
          </Button>
        </div>
      )}
      {open && (
        <Button size="md" className="self-start" onClick={() => onOpenSession(open.arg!)} data-duty-result-open={open.arg}>
          Open session
        </Button>
      )}
    </div>
  );
}

const inputOf = (part: CardPart | RemoteCardPart | undefined) => (part?.kind === 'visual' ? { ...(part.code ? { widget_code: part.code } : {}), title: part.title } : {});
