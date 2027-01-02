import { useContext, type ReactNode } from 'react';
import { BookOpen, Brain, ChevronsDownUp, ChevronsUpDown, ClipboardType, ExternalLink, GitFork, MessageSquareReply, MoreHorizontal, MessagesSquare } from 'lucide-react';
import type { AskedHere } from '@seshboard/protocol/client';
import { ariaKeysFor, keysFor, shortcutGlyphs } from '../../lib/shortcuts.ts';
import { useReadMode } from '../../state/readModeStore.ts';
import { toast } from '../../state/toastStore.ts';
import { chatSide, isMessage } from '../companions/companionChatLayout.ts';
import { useDutyResultText } from '../companions/DutyResult.tsx';
import { Menu, useMenu, type MenuEntry } from '../Menu.tsx';
import type { RenderItem } from '../transcript/displayItems.ts';
import { FlatMessage, FramedMessage } from '../transcript/flatMessage.ts';
import { CopyAction, copyRichText, MessageActionsContext, messageUuid } from '../transcript/messageActions.tsx';
import { TurnMetaContext } from '../transcript/TurnMeta.tsx';
import { setOpenKeys, useAnyOpen } from '../transcript/useOpenKey.ts';
import { Button } from '../ui/Button.tsx';
import { DetailedChatContext, useDetailed } from './DetailedChatContext.ts';
import { aboutJob, threadUnder } from './detailedModel.ts';
import { DayLine, MessageRow, TEXT_COLUMN } from './MessageRow.tsx';
import { AskInChat, questionsIn } from './asks.tsx';
import { QuestionAsk } from './QuestionAsk.tsx';
import { RequestState, ThreadFoot } from './threadParts.tsx';

/** Where a message shows: in Messages, in a thread, or as the one its thread hangs off, at the top of the pane. */
export type MessagePlace = 'chat' | 'thread' | 'root';

/** What replies to, folds or opens a message. Shared by the frame's own toolbar and the one on your messages. */
function FrameActions({ item, place }: { item: RenderItem; place: MessagePlace }) {
  const chat = useDetailed();
  const work = chat.model.work.get(item.key) ?? NO_WORK;
  const shown = useAnyOpen(work);
  return (
    <>
      {place === 'chat' && (
        <Button variant="quiet" size="sm" iconOnly icon={<MessageSquareReply size={13} />} aria-label="Reply in thread" shortcut="companion.reply" onClick={() => chat.openThread(chat.model.asks.threadOf.get(item.key) ?? item.key, true)} data-reply-in-thread={item.key} />
      )}
      {work.length > 0 && (
        <Button variant="quiet" size="sm" iconOnly icon={shown ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />} aria-label={shown ? 'Hide work' : 'Show work'} onClick={() => setOpenKeys(work, !shown)} data-message-work={shown ? 'shown' : 'hidden'} />
      )}
    </>
  );
}

const NO_WORK: readonly string[] = [];

/** On your own message's toolbar, which has Copy already; nothing outside a companion's chat. */
export function OwnMessageActions({ itemKey }: { itemKey: string }) {
  const chat = useContext(DetailedChatContext);
  const row = chat?.model.main.find((one) => one.key === itemKey);
  return row ? <FrameActions item={row} place="chat" /> : null;
}

/** How the toolbar shows: invisible rather than removed, until its message is hovered or one of its buttons has focus. */
const REVEAL = 'pointer-events-none opacity-0 group-hover/detailed:pointer-events-auto group-hover/detailed:opacity-100 has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:opacity-100';

/** Read, on a turn's last reply: opens it in reading mode, here or for a chat on a paired computer. */
function ReadAction({ itemKey }: { itemKey: string }) {
  const chat = useDetailed();
  const actions = useContext(MessageActionsContext);
  const finished = useContext(TurnMetaContext)?.byReply.get(itemKey)?.key;
  const turnKey = actions ? actions.readable?.get(itemKey)?.turnKey : finished;
  if (!turnKey) return null;
  return (
    <Button
      variant="quiet"
      size="sm"
      iconOnly
      icon={<BookOpen size={13} />}
      aria-label="Read this reply"
      aria-keyshortcuts={ariaKeysFor('read.toggle')}
      data-tooltip={`Read this reply (${shortcutGlyphs(keysFor('read.toggle'))})`}
      onClick={() => useReadMode.getState().openReply(chat.chat, turnKey)}
      {...(actions ? { 'data-read-button': true } : { 'data-remote-read': true })}
      data-turn-key={turnKey}
    />
  );
}

/**
 * Everything you do with a message that isn't yours, over its top right corner. A reply has no row of actions under its
 * text here, as it has in a session: what it led to starts there.
 */
export function MessageFrameToolbar({ item, text: said, place }: { item: RenderItem; text: string; place: MessagePlace }) {
  // What a duty found: its whole text once it is in.
  const result = useDutyResultText(item.kind === 'companion-card' ? item.card : null);
  const text = result ?? said;
  const chat = useDetailed();
  const actions = useContext(MessageActionsContext);
  const menu = useMenu();
  const reply = item.kind === 'text' && text !== '';
  const job = aboutJob(chat.model, item, (id) => (chat.jobs.has(id) ? id : null));
  const entries: MenuEntry[] = [
    ...(reply || result ? [{ label: 'Copy as rich text', icon: <ClipboardType size={13} aria-hidden />, onSelect: () => void copyRichText(text).then(() => toast('Copied'), () => {}), data: { 'data-message-copy-rich': true } }] : []),
    ...(reply && actions && actions.canFork !== false ? [{ label: 'Fork from here', icon: <GitFork size={13} aria-hidden />, onSelect: () => actions.fork(messageUuid(item.key)), data: { 'data-message-fork': true } }] : []),
    ...(reply && actions ? [{ label: 'Remember this…', icon: <Brain size={13} aria-hidden />, onSelect: () => actions.remember(text, 'claude'), data: { 'data-remember-message': true } }] : []),
    ...(job && chat.jobs.has(job) ? [{ label: 'Open session', detail: chat.jobs.get(job)!.title, icon: <ExternalLink size={13} aria-hidden />, onSelect: () => chat.openSession(job), data: { 'data-message-open-session': job } }] : []),
  ];
  return (
    <div role="toolbar" aria-label="Actions for this message" className={`absolute -top-3 right-2 z-10 flex items-center gap-0.5 rounded-md border border-border bg-card px-0.5 shadow-sm ${menu.at ? '' : REVEAL}`} data-message-toolbar={item.key}>
      <FrameActions item={item} place={place} />
      {reply && <ReadAction itemKey={item.key} />}
      {text && <CopyAction text={text} reply={reply || result !== null} label={reply || result ? 'Copy as Markdown' : 'Copy message'} />}
      {entries.length > 0 && <Button variant="quiet" size="sm" iconOnly icon={<MoreHorizontal size={13} />} aria-label="More" aria-haspopup="menu" aria-expanded={menu.at !== null} onClick={(event) => menu.openBelow(event.currentTarget)} data-message-more />}
      {menu.at && <Menu x={menu.at.x} y={menu.at.y} label="Message" entries={entries} onClose={menu.close} />}
    </div>
  );
}

/** Takes half the gap between two rows off each side, so two requests in a row meet at their line. */
const REQUEST_ROOM = '-my-1.5';

/** What Copy and the toolbar need of a message, or null for one you can't act on (a run of steps, a note, a card). */
export interface FrameText {
  text: string;
  /** Your own messages have a toolbar of their own, on their bubble. */
  own: boolean;
}

/**
 * A message in Detailed with what the chat adds to it: who wrote it and when, the toolbar, the work behind it, the
 * questions asked with it, and, for one a thread hangs off, what it started and its replies. Anything that isn't a
 * message (a run of steps, a canvas's change) sits where the messages' text does.
 */
export function MessageFrame({ item, place, said, highlighted = false, children }: { item: RenderItem; place: MessagePlace; said: FrameText | undefined; highlighted?: boolean; children: ReactNode }) {
  const chat = useDetailed();
  const { asks, asked } = chat.model;
  const root = place === 'thread' ? undefined : threadUnder(asks.threads, item);
  const thread = place === 'chat' ? root : undefined;
  // A request that started sessions has room around it, and a line between it and the request before it.
  const request = (thread?.jobs.length ?? 0) > 0;
  const inThread = place === 'chat' ? asks.threadOf.get(item.key) : undefined;
  // One that waits in the thread shown is at its foot, above its box.
  const footed = new Set(place === 'chat' || chat.open === null ? [] : questionsIn(chat, chat.open).map((one) => one.asked));
  const questions = asked.get(item.key)?.filter((one) => !footed.has(one));
  const own = place === 'chat' && item.kind === 'companion-question' && item.pending ? item.pending.requestId : null;
  const ownPlace = own === null ? undefined : chat.ownPlaces.get(own);
  const askRoot = (one: AskedHere) => (place === 'chat' ? chat.threadQuestions.find((q) => q.asked === one)?.root : undefined);
  const steps = chat.model.under.get(item.key);
  const day = place === 'chat' ? chat.model.days.get(item.key) : undefined;
  const open = place === 'chat' && chat.open !== null && (chat.open === item.key || thread?.root === chat.open);
  const named = isMessage(item);
  const state = <RequestState thread={root} />;
  const body = (
    <>
      <FramedMessage.Provider value={said ? item.key : null}>{ownPlace ? <AskInChat id={own!} root={ownPlace.root} title={ownPlace.title}>{children}</AskInChat> : children}</FramedMessage.Provider>
      {steps?.map((run) => (
        <div key={run.key} className="mt-0.5" data-message-steps={run.key}>
          {chat.message(run)}
        </div>
      ))}
      {questions?.map((one) => {
        const at = askRoot(one);
        return at === undefined ? <QuestionAsk key={one.id} asked={one} /> : <AskInChat key={one.id} id={one.open!.id} root={at} title={one.question}><QuestionAsk asked={one} /></AskInChat>;
      })}
      {inThread !== undefined && (
        <Button variant="quiet" size="sm" icon={<MessagesSquare size={12} aria-hidden />} onClick={() => chat.openThread(inThread)} className="mt-0.5 text-muted" data-in-thread={inThread}>
          in thread
        </Button>
      )}
      {thread && <ThreadFoot thread={thread} state={named ? null : state} />}
    </>
  );
  const line = place === 'chat' && day === undefined && chat.model.lines.has(item.key);
  const frame = (
    <div
      className={`group/detailed relative rounded-xl ${request ? 'py-3.5' : open ? 'py-1.5' : ''} ${open ? '-mx-2 bg-accent/10 px-2' : ''} ${highlighted ? 'ring-2 ring-accent-ink/60 ring-offset-2 ring-offset-bg' : ''}`}
      data-message-frame={place}
      data-message-of={item.key}
      data-thread-open={open || undefined}
      data-reply-target={said ? item.key : undefined}
      data-reply-highlighted={highlighted || undefined}
    >
      {said && !said.own && <MessageFrameToolbar item={item} text={said.text} place={place} />}
      {named ? <MessageRow item={item} state={state}>{body}</MessageRow> : <FlatMessage.Provider value={true}>{chatSide(item) === 'center' ? body : <div className={TEXT_COLUMN}>{body}</div>}</FlatMessage.Provider>}
    </div>
  );
  return (
    <>
      {day !== undefined && <DayLine at={day} />}
      {request ? (
        // The room is the frame's own, so the list's gaps don't add to it.
        <div className={REQUEST_ROOM}>
          {line && <div className="h-px bg-border" data-request-line={item.key} />}
          {frame}
        </div>
      ) : (
        frame
      )}
    </>
  );
}
