import { useContext, type ReactNode } from 'react';
import { ChevronsDownUp, ChevronsUpDown, Copy, ExternalLink, MessageSquareReply, MoreHorizontal, MessagesSquare } from 'lucide-react';
import { toast } from '../../state/toastStore.ts';
import { CompanionAvatar } from '../companions/CompanionAvatar.tsx';
import { chatSide, isMessage, itemAt } from '../companions/companionChatLayout.ts';
import { ClaudeIcon } from '../providers/ClaudeIcon.tsx';
import { Menu, useMenu, type MenuEntry } from '../Menu.tsx';
import type { RenderItem } from '../transcript/displayItems.ts';
import { setOpenKeys, useAnyOpen } from '../transcript/useOpenKey.ts';
import { Button } from '../ui/Button.tsx';
import { DetailedChatContext, useDetailed } from './DetailedChatContext.ts';
import { aboutJob } from './detailedModel.ts';
import { QuestionAsk } from './QuestionAsk.tsx';
import { ThreadFoot } from './threadParts.tsx';

/** Where a message shows: in Messages, in a thread, or as the one its thread hangs off, at the top of the pane. */
export type MessagePlace = 'chat' | 'thread' | 'root';

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Who wrote a message, and when: in a thread, where bubbles from three sides follow each other. */
export function MessageByline({ item }: { item: RenderItem }) {
  const { companion } = useDetailed();
  const side = chatSide(item);
  const at = itemAt(item);
  if (side === 'you' || side === 'center') return null;
  return (
    <div className="mb-1 flex items-center gap-1.5 text-ui font-semibold" data-message-byline={side}>
      {side === 'update' ? (
        <>
          <ClaudeIcon size={18} /> A session
        </>
      ) : (
        <>
          <CompanionAvatar companion={companion} size={24} className="scale-[.9167]" state="default" labelled={false} />
          {companion.name}
        </>
      )}
      {at !== null && <span className="text-meta font-normal text-muted">{clock(at)}</span>}
    </div>
  );
}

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
const REVEAL = 'pointer-events-none opacity-0 group-hover/detailed:pointer-events-auto group-hover/detailed:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100';

function Toolbar({ item, text, place }: { item: RenderItem; text: string; place: MessagePlace }) {
  const chat = useDetailed();
  const menu = useMenu();
  const job = aboutJob(chat.model, item, (id) => (chat.jobs.has(id) ? id : null));
  const entries: MenuEntry[] = [
    ...(text ? [{ label: 'Copy', icon: <Copy size={13} aria-hidden />, onSelect: () => void navigator.clipboard.writeText(text).then(() => toast('Copied'), () => {}), data: { 'data-message-copy': true } }] : []),
    ...(job && chat.jobs.has(job) ? [{ label: 'Open session', detail: chat.jobs.get(job)!.title, icon: <ExternalLink size={13} aria-hidden />, onSelect: () => chat.openSession(job), data: { 'data-message-open-session': job } }] : []),
  ];
  return (
    <div role="toolbar" aria-label="Actions for this message" className={`absolute -top-3 right-2 z-10 flex items-center gap-0.5 rounded-md border border-border bg-card px-0.5 shadow-sm ${menu.at ? '' : REVEAL}`} data-message-toolbar={item.key}>
      <FrameActions item={item} place={place} />
      {entries.length > 0 && <Button variant="quiet" size="sm" iconOnly icon={<MoreHorizontal size={13} />} aria-label="More" aria-haspopup="menu" aria-expanded={menu.at !== null} onClick={(event) => menu.openBelow(event.currentTarget)} data-message-more />}
      {menu.at && <Menu x={menu.at.x} y={menu.at.y} label="Message" entries={entries} onClose={menu.close} />}
    </div>
  );
}

/** What Copy and the toolbar need of a message, or null for one you can't act on (a run of steps, a note, a card). */
export interface FrameText {
  text: string;
  /** Your own messages have a toolbar of their own, on their bubble. */
  own: boolean;
}

/**
 * A message in Detailed with what the chat adds to it: the toolbar, the questions asked with it, and, for one a thread
 * hangs off, what it started and its replies. In a thread it says who wrote it instead.
 */
export function MessageFrame({ item, place, said, highlighted = false, followed = false, children }: { item: RenderItem; place: MessagePlace; said: FrameText | undefined; highlighted?: boolean; /** Something comes right under it. */ followed?: boolean; children: ReactNode }) {
  const chat = useDetailed();
  const { asks, asked } = chat.model;
  const thread = place === 'chat' ? asks.threads.get(item.key) ?? threadOfGroup(chat.model.asks.threads, item) : undefined;
  const inThread = place === 'chat' ? asks.threadOf.get(item.key) : undefined;
  const questions = asked.get(item.key);
  const open = place === 'chat' && chat.open !== null && (chat.open === item.key || thread?.root === chat.open);
  return (
    <div
      className={`group/detailed relative rounded-xl ${open ? '-mx-2 bg-accent/10 px-2 py-1.5' : ''} ${highlighted ? 'ring-2 ring-accent-ink/60 ring-offset-2 ring-offset-bg' : ''}`}
      data-message-frame={place}
      data-message-of={item.key}
      data-thread-open={open || undefined}
      data-message-followed={followed || !!thread || inThread !== undefined || !!questions?.length || undefined}
      data-reply-target={said ? item.key : undefined}
      data-reply-highlighted={highlighted || undefined}
    >
      {place !== 'chat' && isMessage(item) && <MessageByline item={item} />}
      {said && !said.own && <Toolbar item={item} text={said.text} place={place} />}
      {children}
      {questions?.map((one) => <QuestionAsk key={one.id} asked={one} />)}
      {inThread !== undefined && (
        <Button variant="quiet" size="sm" icon={<MessagesSquare size={12} aria-hidden />} onClick={() => chat.openThread(inThread)} className="mt-0.5 text-muted" data-in-thread={inThread}>
          in thread
        </Button>
      )}
      {thread && <ThreadFoot thread={thread} />}
    </div>
  );
}

/** A thread can hang off a step of a folded run: a start with no words around it. */
function threadOfGroup<T extends { root: string }>(threads: ReadonlyMap<string, T>, item: RenderItem): T | undefined {
  if (item.kind !== 'activity') return undefined;
  for (const step of item.items) {
    const thread = threads.get(step.key);
    if (thread) return thread;
  }
  return undefined;
}
