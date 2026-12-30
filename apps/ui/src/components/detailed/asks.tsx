import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MessagesSquare } from 'lucide-react';
import { useCompanionThread } from '../../state/companionThreadStore.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { usePermissionDrafts } from '../../state/permissionDraftsStore.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { inField } from './askKeys.ts';
import { useDetailed, type DetailedChatValue } from './DetailedChatContext.ts';
import { firstLineOf } from './detailedModel.ts';
import { QuestionAsk } from './QuestionAsk.tsx';

/*
 * What the companion itself asks you for work on a thread: one request with two cards, one at the foot of its thread and
 * one in Messages, which says which thread it is about. Both read the same draft and the same answer on its way, so
 * answering in one settles both.
 */

const CARD = '[data-permission-request], [data-question-ask]';

/**
 * A card in Messages that belongs to a thread. While that thread is open beside it, where the full card is, it is one
 * line that still opens to answer here.
 */
export function AskInChat({ id, root, title, children }: { id: string; root: string; title: string; children: ReactNode }) {
  const chat = useDetailed();
  const box = useRef<HTMLDivElement>(null);
  const beside = chat.open === root;
  const [was, setWas] = useState(beside);
  const [here, setHere] = useState(false);
  if (was !== beside) {
    setWas(beside);
    // You write in this card: it stays, whatever opens beside it.
    setHere(beside && inField(document.activeElement) && box.current?.contains(document.activeElement) === true);
  }
  if (beside && !here) {
    return (
      <div className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-card py-1.5 pr-2 pl-3 text-ui" role="group" aria-label={`${title}. Also in the open thread`} data-ask-compact={id}>
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warn" />
        <span className="min-w-0 flex-1 truncate font-semibold text-text" data-tooltip={title}>
          {title}
        </span>
        <span className="shrink-0 text-meta text-muted @max-[560px]:hidden">In the open thread</span>
        <Button
          size="sm"
          onClick={() => {
            setHere(true);
            requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(CARD)?.focus());
          }}
          data-ask-here={id}
        >
          Answer here
        </Button>
      </div>
    );
  }
  const name = firstLineOf(chat.model.rootRow(root));
  return (
    <div ref={box} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1" data-ask-in-chat={id}>
      <p className="flex min-w-0 items-center gap-1.5 text-meta text-muted">
        <MessagesSquare size={12} aria-hidden className="shrink-0" />
        <span className="min-w-0 truncate" data-ask-thread={root}>
          {name ? `In the thread “${name}”` : 'In a thread'}
        </span>
        {beside ? (
          <Button variant="quiet" size="sm" onClick={() => setHere(false)} className="ml-auto shrink-0" data-ask-fold={id}>
            Fold
          </Button>
        ) : (
          <Button
            variant="quiet"
            size="sm"
            onClick={() => {
              chat.openThread(root);
              useCompanionThread.getState().focusAsk(chat.chat, id);
            }}
            className="ml-auto shrink-0"
            data-ask-open-thread={root}
          >
            Open thread
          </Button>
        )}
      </p>
      {children}
    </div>
  );
}

/** Words you typed on a card that went without them, by the thread it was in (null: the chat). */
export function useKeptWords(chat: DetailedChatValue): Array<{ id: string; root: string | null; text: string }> {
  const kept = usePermissionDrafts((s) => s.kept);
  return useMemo(() => [...kept].flatMap(([id, one]) => (one.sessionId === chat.chat ? [{ id, root: chat.model.placeRequest(one.call), text: one.text }] : [])), [kept, chat.chat, chat.model]);
}

/** Offers those words back, in the message box they were next to. Nothing moves until you ask for it. */
function KeptWords({ id, text, box }: { id: string; text: string; box: string }) {
  const drop = () => usePermissionDrafts.getState().dropKept(id);
  return (
    <Notice
      tone="info"
      onDismiss={drop}
      actions={
        <Button size="sm" onClick={() => (useDrafts.getState().requestQuote(box, text, { plain: true }), drop())} data-kept-words-use>
          Put in the message box
        </Button>
      }
      data-kept-words={id}
    >
      This was answered without what you typed: “{text}”
    </Notice>
  );
}

/** The questions a thread's cards show at its foot, above its box, so not at the end of their message there too. */
export const questionsIn = (chat: Pick<DetailedChatValue, 'threadQuestions'>, root: string) => chat.threadQuestions.filter((one) => one.root === root);

/** What the companion asks you in this thread, for the foot of it; empty when nothing waits. */
export function useThreadAsks(root: string): ReactNode[] {
  const chat = useDetailed();
  const kept = useKeptWords(chat).filter((one) => one.root === root);
  const own = [...chat.ownPlaces].filter(([, place]) => place.root === root);
  return [
    ...own.map(([id]) => (
      <ThreadAsk key={id} id={id}>
        {chat.threadCard(id)}
      </ThreadAsk>
    )),
    ...questionsIn(chat, root).map(({ asked }) => (
      <ThreadAsk key={asked.id} id={asked.open!.id}>
        <QuestionAsk asked={asked} />
      </ThreadAsk>
    )),
    ...kept.map((one) => <KeptWords key={`kept:${one.id}`} id={one.id} text={one.text} box={`${chat.chat}:thread:${root}`} />),
  ];
}

/** Takes the focus when you came for it; appearing by itself, only while nothing has it and the thread's box is empty. */
function ThreadAsk({ id, children }: { id: string; children: ReactNode }) {
  const chat = useDetailed().chat;
  const box = useRef<HTMLDivElement>(null);
  const wanted = useCompanionThread((s) => s.askFocus[chat] === id);
  useEffect(() => {
    const card = box.current?.querySelector<HTMLElement>(CARD);
    if (!card) return;
    if (wanted) {
      card.scrollIntoView({ block: 'nearest' });
      card.focus({ preventScroll: true });
      return useCompanionThread.getState().clearAskFocus(chat);
    }
    const active = document.activeElement;
    const written = box.current!.closest('[data-companion-thread]')?.querySelector<HTMLTextAreaElement>('[data-companion-thread-composer] textarea')?.value.trim();
    if (!written && (!active || active === document.body)) card.focus({ preventScroll: true });
  }, [wanted, id, chat]);
  return (
    <div ref={box} className="min-w-0" data-thread-ask={id}>
      {children}
    </div>
  );
}

/** At the end of Messages: the questions asked in a thread that still wait, and words an answer went without. */
export function ChatAsks({ className }: { className: string }) {
  const chat = useDetailed();
  const shown = new Set(chat.model.main.map((row) => row.key));
  const questions = chat.threadQuestions.filter((one) => !shown.has(one.key));
  const kept = useKeptWords(chat).filter((one) => one.root === null || one.root !== chat.open);
  if (!questions.length && !kept.length) return null;
  return (
    <div className={`${className} grid grid-cols-[minmax(0,1fr)] gap-2 pt-3`} data-chat-asks>
      {questions.map(({ asked, root }) => (
        <AskInChat key={asked.id} id={asked.open!.id} root={root} title={asked.question}>
          <QuestionAsk asked={asked} />
        </AskInChat>
      ))}
      {kept.map((one) => (
        <KeptWords key={`kept:${one.id}`} id={one.id} text={one.text} box={chat.chat} />
      ))}
    </div>
  );
}
