import { BookOpen, Copy, CornerUpLeft, MoreHorizontal, Square, Volume2 } from 'lucide-react';
import { AnchoredMenu, type MenuItem } from './Menu.tsx';
import { useReadAloud } from './ReadAloud.tsx';
import { toast } from './Toasts.tsx';

const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast("Couldn't copy", { tone: 'error' }));

/** Small on the line it is on, with room for a thumb around it. */
const LINE_BUTTON = "relative -my-1 flex size-7 shrink-0 items-center justify-center self-center rounded-md before:absolute before:-inset-2 before:content-[''] active:bg-selected pointer-fine:hover:bg-border/50 pointer-fine:hover:text-text";

/**
 * What you can do with a message in a companion's Detailed chat, behind a ⋯ at the end of the line with its name, so it
 * takes no room of its own. Not a long press: that selects text, which Quote needs. A swipe replies too. `whose` names
 * the message for a screen reader; `turn`: when its turn ended, how long it took and its tokens.
 */
export function MessageMenu({ id, whose, text, reply, onReply, onRead, turn }: { id: string; whose: string; text: string; /** A reply of the companion's, which can be read aloud. */ reply: boolean; onReply: (() => void) | null; onRead: (() => void) | null; turn: string | null }) {
  const aloud = useReadAloud(id, text);
  const items: MenuItem[] = [
    ...(turn ? [{ kind: 'note' as const, label: <span className="tabular-nums" data-turn-meta>{turn}</span> }] : []),
    ...(onReply ? [{ label: 'Reply', icon: <CornerUpLeft aria-hidden />, hook: 'message-reply', onSelect: onReply }] : []),
    ...(text ? [{ label: reply ? 'Copy as Markdown' : 'Copy', icon: <Copy aria-hidden />, hook: 'message-copy', onSelect: () => void copy(text) }] : []),
    ...(onRead ? [{ label: 'Read', icon: <BookOpen aria-hidden />, hook: 'message-read', onSelect: onRead }] : []),
    ...(reply && text && aloud ? [{ label: aloud.on ? 'Stop' : 'Listen', icon: aloud.on ? <Square aria-hidden /> : <Volume2 aria-hidden />, hook: 'message-listen', onSelect: aloud.toggle }] : []),
  ];
  if (!items.length) return null;
  return (
    <span className="-mr-1.5 flex shrink-0 items-center gap-1 self-center">
      {/* While it speaks, Stop is one tap away. */}
      {reply && aloud?.on && (
        <button type="button" onClick={aloud.toggle} aria-label="Stop reading aloud" className={`${LINE_BUTTON} text-accent-ink`} data-remote-message-stop>
          <Square className="size-3.5" aria-hidden />
        </button>
      )}
      <AnchoredMenu label={whose} items={items}>
        {(trigger) => (
          <button {...trigger} type="button" aria-label={`More for ${whose}`} className={`${LINE_BUTTON} text-faint`} data-remote-message-more>
            <MoreHorizontal className="size-4" aria-hidden />
          </button>
        )}
      </AnchoredMenu>
    </span>
  );
}
