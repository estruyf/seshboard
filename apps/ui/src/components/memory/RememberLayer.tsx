import { BookmarkPlus, Brain, Copy, ExternalLink, Globe, Link, Plus, TextQuote } from 'lucide-react';
import { createContext, useCallback, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { copySelection, currentClip, type Clip } from '../transcript/selectionClip.ts';
import { contextMenuPoint, type ContextMenuPoint } from '../../lib/contextMenu.ts';
import { webPageUrl } from '@seshboard/protocol/client';
import { formatKeys, keysFor } from '../../lib/shortcuts.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { Menu, type MenuEntry } from '../Menu.tsx';
import { fromOf, REMEMBER_SOURCE as SOURCE, SelectionToolbar, selectionIn, useNewSessionKey, useSelectionChip, type ToolbarAction } from './SelectionToolbar.tsx';

/**
 * Opens the message menu for a link inside a message, with the link's own entries on top (a file link's Show in Finder,
 * Open in and Copy path). `pointer` is null when it was opened from the keyboard. False when the link is not inside a
 * message, so the link opens a menu of its own.
 */
export type OpenMessageMenu = (target: HTMLElement, pointer: { x: number; y: number } | null, entries: MenuEntry[]) => boolean;

/** The conversation's `OpenMessageMenu`, for the links in its messages. */
export const MessageMenuContext = createContext<OpenMessageMenu | null>(null);

/**
 * Remember this and Quote from the conversation: right-click a message (Copy link on a link, the file actions on a file link, Copy
 * for a selection, then Quote and Remember this…, for the selection or the whole message), or select text in `container` and use
 * the toolbar that shows above it (Quote, Copy, Remember this…). Without `onRemember` (another computer's session, whose
 * memories are there) it is Quote and Copy only. `onStartSession` adds New session: New session with the text quoted, from
 * the toolbar, the menu (only for a selection) and ⌥⌘N. `onOpenInBrowser` opens a web link in the session's browser (Open in Seshboard browser, with the browser on);
 * Open in default browser opens it in the system's (`onOpenOutside`, for a page another computer has to open here first).
 */
export function useRememberLayer({ container, textOf, onRemember, onQuote, onSavePrompt, onStartSession, onOpenInBrowser, onOpenOutside }: { container: RefObject<HTMLElement | null>; textOf(key: string): string | null; onRemember?(text: string, from: 'user' | 'claude'): void; onQuote(text: string, /** The message a selection is in; not for a whole message. */ part: HTMLElement | undefined, /** The message it is from. */ from: HTMLElement): void; onSavePrompt?(text: string): void; onStartSession?(text: string): void; onOpenInBrowser?(url: string): void; /** Open in default browser; left out, `window.open`. */ onOpenOutside?(url: string): void }) {
  const [menu, setMenu] = useState<{ at: ContextMenuPoint; /** Empty for a link outside a message's text: only the link's entries show. */ text: string; element: HTMLElement; selection: boolean; clip: Clip | null; from: 'user' | 'claude'; link: string | null; entries: MenuEntry[] } | null>(null);
  const { chip, toolbarRef, hide } = useSelectionChip(container);
  useNewSessionKey(container, onStartSession && ((text) => (hide(), onStartSession(text))));

  /**
   * Opens the menu for the message `target` is in. A web link outside one (a card's, a session's shown in a thread) gets
   * only the link's entries. False when there is neither.
   */
  const open = (target: Element, pointer: { x: number; y: number } | null, entries: MenuEntry[] = []): boolean => {
    const anchor = target.closest<HTMLElement>('a[href]');
    const href = anchor?.getAttribute('href') ?? null;
    const link = href && /^(https?|mailto):/i.test(href) ? href : null;
    const source = target.closest<HTMLElement>(SOURCE);
    const selected = source && selectionIn();
    const text = source ? (selected?.element === source ? selected.text : textOf(source.dataset.messageKey ?? '')) : null;
    if (!text && !link) return false;
    const element = text ? source! : anchor!;
    hide();
    // From the keyboard there is no pointer: open it at the link (or the message).
    setMenu({ at: contextMenuPoint(pointer, target.getBoundingClientRect(), window.innerHeight), text: text ?? '', element, selection: selected?.element === element, clip: selected?.element === element ? currentClip() : null, from: fromOf(element), link, entries });
    return true;
  };

  // The same function every render, so the links that use it through `MessageMenuContext` don't render again while Claude writes.
  const openRef = useRef(open);
  useLayoutEffect(() => {
    openRef.current = open;
  });
  const openMenu = useCallback<OpenMessageMenu>((target, pointer, entries) => openRef.current(target, pointer, entries), []);

  const handlers = {
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (open(event.target as Element, { x: event.clientX, y: event.clientY })) event.preventDefault();
    },
    onScroll: hide,
  };

  const link = menu?.link;
  // A web link Seshboard's browser can show, with the browser on.
  const browserOn = usePreferences((s) => s.prefs.browserEnabled);
  const web = link && browserOn ? webPageUrl(link) : null;
  const overlay = (
    <>
      {chip && (
        <SelectionToolbar
          key={`${chip.first.left},${chip.first.top},${chip.text.length}`}
          anchor={chip}
          toolbarRef={toolbarRef}
          container={container}
          onClose={hide}
          hook="data-remember-selection"
          actions={[
            { label: 'Quote', icon: <TextQuote size={13} aria-hidden />, tooltip: 'Quote it in the message box', onSelect: () => (hide(), onQuote(chip.text, chip.element, chip.element)), data: { 'data-quote-selection': true } },
            { label: 'Copy', icon: <Copy size={13} aria-hidden />, tooltip: 'Copy', copy: true, data: { 'data-copy-selection': true } },
            ...(onStartSession ? [{ label: 'New session', icon: <Plus size={13} aria-hidden />, tooltip: 'Open New session with this text', shortcut: 'session.new-from-selection' as const, onSelect: () => (hide(), onStartSession(chip.text)), data: { 'data-start-session-selection': true } }] : []),
            ...(onRemember ? [{ label: 'Remember this…', icon: <Brain size={13} aria-hidden />, tooltip: 'Save as a memory', separated: true, onSelect: () => (hide(), onRemember(chip.text, chip.from)), data: { 'data-remember-button': true } }] : []),
          ]}
        />
      )}
      {menu && (
        <Menu
          x={menu.at.x}
          y={menu.at.y}
          above={menu.at.above}
          label="Message"
          onClose={() => setMenu(null)}
          entries={[
            ...(link && web && onOpenInBrowser ? [{ label: 'Open in Seshboard browser', icon: <Globe size={13} aria-hidden />, onSelect: () => onOpenInBrowser(web), data: { 'data-open-link-browser-menu': true } }] : []),
            // The main process opens a web address from window.open in the system's browser.
            ...(link && /^https?:/i.test(link) ? [{ label: 'Open in default browser', icon: <ExternalLink size={13} aria-hidden />, onSelect: () => (onOpenOutside ? onOpenOutside(link) : void window.open(link, '_blank')), data: { 'data-open-link-external-menu': true } }] : []),
            ...(link ? [{ label: 'Copy link', icon: <Link size={13} aria-hidden />, onSelect: () => void navigator.clipboard.writeText(link), data: { 'data-copy-link-menu': true } }] : []),
            ...(link && menu.text ? ['separator' as const] : []),
            ...(menu.entries.length > 0 ? [...menu.entries, 'separator' as const] : []),
            ...(menu.selection ? [{ label: 'Copy', icon: <Copy size={13} aria-hidden />, onSelect: () => void copySelection(menu.text, menu.clip) }] : []),
            ...(menu.text ? [{ label: menu.selection ? 'Quote' : 'Quote message', icon: <TextQuote size={13} aria-hidden />, onSelect: () => onQuote(menu.text, menu.selection ? menu.element : undefined, menu.element), data: { 'data-quote-menu': true } }] : []),
            ...(onStartSession && menu.selection ? [{ label: 'New session', icon: <Plus size={13} aria-hidden />, hint: formatKeys(keysFor('session.new-from-selection')), onSelect: () => onStartSession(menu.text), data: { 'data-start-session-menu': true } }] : []),
            // A message you sent can become a saved prompt.
            ...(onSavePrompt && menu.text && menu.from === 'user' ? [{ label: 'Save as prompt…', icon: <BookmarkPlus size={13} aria-hidden />, onSelect: () => onSavePrompt(menu.text), data: { 'data-save-as-prompt-menu': true } }] : []),
            ...(onRemember && menu.text ? [{ label: menu.selection ? 'Remember this…' : 'Remember this message…', icon: <Brain size={13} aria-hidden />, onSelect: () => onRemember(menu.text, menu.from), data: { 'data-remember-menu': true } }] : []),
          ]}
        />
      )}
    </>
  );
  return { handlers, overlay, openMenu };
}
