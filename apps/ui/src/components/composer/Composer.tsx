import { OVERLAY_SELECTOR } from '../session/permissionKeys.ts';
import { AtSign, Camera, ClipboardPaste, Copy, CornerDownLeft, ImagePlus, ListEnd, MessageCircleQuestion, Paperclip, Plus, Scissors, Send, TextSelect, X } from 'lucide-react';
import { Fragment, memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { attachmentsAfterSend, blanksLeftText, blanksOf, githubUrl, joinPath, linkLabel, MAX_LINKS_PER_MESSAGE, MAX_SIDE_QUESTION_LENGTH, promptPreview, textAfterSend, uniqueLabel, type ContextItem, type GithubListItem, type GithubSearchResult, type ImageAttachment, type SavedPrompt, type SessionSummary, type SlashCommand } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { Button } from '../ui/Button.tsx';
import { AttachmentThumbs, DropOverlay } from './Attachments.tsx';
import { addChips, chipToken, longText, promptWithContext, tooLongReason, withPasteTag, type ContextChip } from './contextItems.ts';
import { ContextTray } from './ContextTray.tsx';
import { PastedTextDialog } from './PastedTextDialog.tsx';
import { useComposerTargets } from '../../state/composerTargets.ts';
import { hasContent, ownDraft } from '../../state/drafts.ts';
import { ComposerTray, type TrayUsage } from './ComposerTray.tsx';
import { paletteRoom, type PaletteRoom } from './paletteRoom.ts';
import { filled, registerModComposer } from '../mods/modComposer.ts';
import { useDrafts, type ComposerDraft } from '../../state/draftsStore.ts';
import { Menu, useMenu, type MenuEntry } from '../Menu.tsx';
import { ATTACH_FOLDED, ATTACH_INLINE, FOOTER_WORD, FOOTER_WORD_ICON } from './footerFit.ts';
import { countRender, RENDER_COUNTS } from '../../lib/renderCounts.ts';
import { contextMenuPoint, isContextMenuKey, type ContextMenuPoint } from '../../lib/contextMenu.ts';
import { onFirstLine, onLastLine, revealCaret, textareaRows } from './caretLine.ts';
import { appendQuote, appendText, applyEdit, deadKeyWrap, editKey } from './editing.ts';
import { MAX_ATTACHMENTS, mergeAttachments } from './images.ts';
import { screenshotOutcome } from './screenshot.ts';
import { PromptHistory, recallAnnouncement, routeArrow, type Recall } from './promptHistory.ts';
import { askFromBox, joinSideToken, SIDE_DESCRIPTION, SIDE_TOKEN, sideKey, splitSideToken, withSideCommand } from './sideToken.ts';
import { tokenAtCaret, tokenSpan } from './tokens.ts';
import { ultrathinkSend } from './ultrathink.ts';
import { UltrathinkMirror } from './UltrathinkMirror.tsx';
import { hasMarks, splitMarks } from './messageMarks.ts';
import { outsideTags, padTag, removeTag, stripTagPads, tagBeforeCaret, tagIndex, tagsInText, trimText, type TagLook } from './tags.ts';
import { useUltrathink } from '../../state/ultrathinkStore.ts';
import { focusHeld } from '../../lib/focusHeld.ts';
import { branchOf, linkableSessions } from './sessionLinks.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { companionOptions, type CompanionPick } from '../../state/companions.ts';
import { companionOrderNow } from '../../state/companionOrder.ts';
import { remoteCompanionEntries } from '../../state/remoteCompanions.ts';
import { useComputers } from '../../state/computersStore.ts';
import { CompanionAvatar } from '../companions/CompanionAvatar.tsx';
import { ComputerChip } from '../computers/ComputerChip.tsx';
import { useCompanions } from '../../state/companionsStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { useHosts } from '../../state/hostsStore.ts';
import { shortAge } from '../../lib/format.ts';
import { useAttachments } from './useAttachments.ts';
import { ariaShortcut, formatKeys, keysFor, matches, modKey, type ShortcutId } from '../../lib/shortcuts.ts';
import { submitKey } from '../newSession/startMenu.ts';
import { blanksLeft, fillMessage, scopeKey, slashScore, startFill, type FillState } from '../savedPrompts/fillModel.ts';
import { PromptFiller, type PromptFillerHandle } from '../savedPrompts/PromptFiller.tsx';
import { engineClient, useSavedPrompts, useSavedPromptsStore } from '../savedPrompts/savedPromptsStore.ts';
import { PromptIcon, ScopeTag } from '../savedPrompts/ScopeTag.tsx';
import { BUILT_IN_PROMPTS, isBuiltInPrompt, startValues } from '../savedPrompts/builtInPrompts.ts';
import { GithubHint, GithubList } from '../github/GithubList.tsx';
import { pastedGithubLink, rowsOf, SEARCH_DEBOUNCE_MS, withoutLink } from '../github/githubList.ts';
import { chipItem, reasonLine } from '../github/githubText.ts';
import { cachedSearch, forgetGithub, githubStatus, rememberSearch } from '../github/githubCache.ts';
import { GithubStateIcon } from '../github/GithubParts.tsx';
import { useMinimal, usePreferences } from '../../state/preferencesStore.ts';
import { EscapeStopHint } from './EscapeStopHint.tsx';
import { useEscapeStop } from './useEscapeStop.ts';
import { quickReplyLabel, quickReplyOf } from './quickReply.ts';
import { startFromGithub } from '../../state/githubStartStore.ts';
import { blockedIn, type BlockedReason } from '@seshboard/protocol/bridge';
import { BlockedError } from '../blocked/BlockedFix.tsx';

/**
 * New session's box: 210px at rest in three columns, 140px in two, and it grows with the text until the column has no
 * room left (the flex items around it shrink to its toolbar), then scrolls inside. Stacked, the page scrolls, so it stops
 * at 320px. A short window lets the rest size go first.
 */
const LARGE_BOX = 'max-h-80 min-h-24 @min-[860px]/new-session:max-h-none @min-[860px]/new-session:min-h-[140px] @min-[1200px]/new-session:min-h-[210px] [@media(max-height:680px)]:@min-[860px]/new-session:min-h-24';

/**
 * A row of the /, @ or # list; `prompt` makes it a saved prompt rather than a command, `builtIn` a command that fills
 * the box with a prompt Seshboard ships (`/create-canvas`), `session` a session to link, `github` an issue or pull
 * request to attach.
 */
type PaletteItem = { value: string; label: string; detail: string; prompt?: SavedPrompt; builtIn?: SavedPrompt; session?: SessionSummary; github?: GithubListItem; project?: TagProject; companion?: CompanionPick };

/** A project the `@` list offers on New session (`ComposerProps.projectTags`). */
export interface TagProject {
  root: string;
  name: string;
  /** Its branch, or its folder. */
  detail: string;
}
interface Palette {
  kind: 'slash' | 'file' | 'issue';
  /** Where the token being completed starts (the `/`, `@` or `#`). */
  start: number;
  items: PaletteItem[];
  active: number;
  /** The # list: the project's repository, whether gh is still asked, a line about an old list, or the hint about gh. */
  github?: { repo: string | null; loading: boolean; notice: string | null; empty: string; hint: boolean };
}

/** An issue or pull request as a row of the # list. */
const githubRow = (item: GithubListItem): PaletteItem => ({ value: `github:${item.type}:${item.repo}#${item.number}`, label: `#${item.number}`, detail: item.title, github: item });

export interface ComposerProps {
  /**
   * Keeps what is typed and attached under this key in the drafts store (a session's id, or New session's
   * `new:<folder>`), so it's still there after you open another session, and (the text) after a restart.
   * When the key changes, the box shows that key's draft.
   */
  draftKey?: string;
  /** Without a `draftKey`: still take context (files, folders, long pastes) as chips, kept in the box only (a queued item open in New session). */
  localContext?: boolean;
  /** New session: when the key changes to one without a draft, what is in the box moves along to it rather than being left behind. */
  carryOver?: boolean;
  /** The box opened with a kept draft (on mount, or when the key changed to one). */
  onDraftLoaded?(draft: ComposerDraft): void;
  /** It holds a draft kept from before: a slightly stronger border, until it is edited. */
  restored?: boolean;
  /** Earlier messages, newest first, that ↑ at the start of the box brings back. */
  history?: readonly string[];
  /** Replaces the text whenever `seq` changes (a prompt from a `seshboard://` link, or clearing it), and the images when it has `attachments` and the context chips when it has `context` (a prompt moved over from the palette, or a queued item). */
  preset?: { text: string; attachments?: ImageAttachment[]; context?: ContextItem[]; seq: number };
  cwd: string | null;
  commands: SlashCommand[];
  placeholder: string;
  /** Claude is busy: Enter queues, Esc interrupts. */
  running?: boolean;
  submitLabel?: string;
  disabledReason?: string | null;
  autoFocus?: boolean;
  /** Changing it focuses the prompt again (New session asked for while already open). */
  focusRequest?: number;
  /** Changing it sends what is in the box, as Enter would (New session's Start anyway). */
  submitRequest?: number;
  /** The options on the tray under the box (the profile, model, effort and mode chips, `ComposerChipRow`). */
  controls?: ReactNode;
  /** A line inside the box, right above its buttons (New session: what switching to another provider turned off). */
  above?: ReactNode;
  /** A strip at the top of the box, over the text (a companion's chat: the message you reply to). */
  top?: ReactNode;
  /**
   * Sees a key in the box before anything else does; true when it used it (a companion's chat: ⌥↑ and ⌥↓ through the
   * messages, R to reply). The box then does nothing more with it.
   */
  onKeyFirst?(event: KeyboardEvent<HTMLTextAreaElement>): boolean;
  /** Tools on the tray's right, for a session that has them. */
  tools?: (() => void) | null;
  /** Usage on the tray's right, before the context ring (plan usage and cost, or another provider's premium requests). */
  info?: ReactNode;
  /** The same usage in one line, for the folded chip's menu on a narrow tray. */
  usage?: TrayUsage | null;
  /** Mods' chips (the prompt shield and statuses), on the right of the box's row before Ask; they fold before anything else moves. */
  status?: ReactNode;
  /** Last on the tray: the context ring (with plan usage in its tooltip while the terminal is open below). */
  meter?: ReactNode;
  /** Minimal mode's line above the box: usage and context past 80% (`minimalAlert`), or null. */
  alert?: string | null;
  /** A shortcut shown on the submit button, like `⌘↵`. */
  submitHint?: string;
  /** A taller prompt that is the main thing on screen. */
  large?: boolean;
  /** The card's border colour in place of the theme's (New session: the picked project's). */
  frameColor?: string | null;
  /** Say next to the attach button that images can be pasted or dropped (an empty session). */
  dropHint?: boolean;
  /** Called with the prompt's text whenever it changes (typing, completions, presets, sending). */
  onTextChange?(text: string): void;
  /** Called with the context chips in the box whenever they change. */
  onContextChange?(context: ContextItem[]): void;
  /** Called with the images in the box whenever they change. */
  onAttachmentsChange?(attachments: ImageAttachment[]): void;
  /**
   * A second way to send what is in the box (New session's Add to queue), on its own shortcut and through
   * `submitControl`. Like `onSubmit`, returning `false` keeps the prompt; otherwise the box empties.
   */
  secondary?: { shortcut: ShortcutId; onSubmit(text: string, attachments: ImageAttachment[], parts: SentParts): Promise<void | false> };
  /** More ways to send what is in the box while Claude works (Steer or Queue, whichever Enter isn't), each on its own shortcut and in `submitControl`. */
  others?: Array<{ shortcut: ShortcutId; onSubmit(text: string, attachments: ImageAttachment[], parts: SentParts): Promise<void | false>; steers?: boolean }>;
  /** While Claude works, Enter steers: the message goes into the turn that is running. Ultrathink waits for a message that starts a turn. */
  steers?: boolean;
  /** ↑ in an empty box asks for the last message waiting in Up next; true when it took one (the box then fills with it). */
  onRecallQueued?(): boolean;
  /** What the hint line says about messages while Claude works, in place of the default. */
  runningHint?: string;
  /** Takes the Send button's place (New session's Start with its menu), with what it needs to send what is in the box. */
  submitControl?(api: SubmitApi): ReactNode;
  /** Returning `false` means nothing was sent (the focus limit asked and you cancelled): the prompt stays as it is. */
  onSubmit(text: string, attachments: ImageAttachment[], requested?: boolean, parts?: SentParts): Promise<void | false> | void | false;
  onInterrupt?(): void;
  /**
   * Sends what Claude waits for (a command, an agent) to the background, on its shortcut (Ctrl+B); only given while
   * there is one to send. The button for it is Run in background in `submitControl`'s menu.
   */
  onBackground?(): void;
  /** The agent that works in this session ("Claude", "GitHub Copilot"), named where Esc and Stop stop it. Claude when unset. */
  agent?: string;
  /**
   * Claude Code's guess at your next message after its turn ("go"): in an empty box, a chip that sends it and grey
   * text that Tab takes (Settings › Conversation › Suggested replies).
   */
  reply?: string | null;
  onCycleMode?(): void;
  /**
   * Ask about this session: the Ask button before Send or Stop, and `/btw`. With text in the box, Ask asks it
   * (`onAsk`) right away, even while Claude works, and never sends or queues a message; with an empty box it opens
   * the panel (`onOpen`). The slash menu offers `/btw`, and `/btw ` at the start of the box becomes a token: Enter
   * then asks what follows it, and a bare `/btw` opens the panel. `open` presses the button; `ready` puts a dot on
   * it (an answer came in while the panel was closed).
   */
  ask?: { onAsk(question: string): Promise<void>; onOpen(): void; open: boolean; ready: boolean };
  /** Escape in the box, before it stops Claude: true when something used it (Reply in the catch-up leaves the box). */
  onEscape?(): boolean;
  /**
   * Saved prompts in the / menu, for this project (`root`; null: only the ones for every project). `projectName` names
   * the project in their tags. Without it the box offers none.
   */
  savedPrompts?: { root: string | null; projectName: string | null };
  /**
   * Session linking: the `@` list also offers sessions (this project's, `root`, first), never `sessionId` itself. A
   * picked one keeps `@<its title>` in the text and becomes a chip; the engine adds a brief about it when the message
   * goes to Claude. Without it, `@` only lists files.
   */
  links?: { sessionId: string | null; root: string | null };
  /**
   * New session with project tags on: the `@` list offers these projects above sessions and files. Picking one takes
   * the `@` and what was typed after it out of the text, and what is in the box goes along to that project's prompt.
   */
  projectTags?: {
    list(query: string): TagProject[];
    onPick(root: string): void;
    /** The project picked with `@`: its tag in the text (`@acme-store`), drawn as a pill. Taking the tag out calls `onRemove`. */
    current?: { token: string; root: string; onRemove(): void };
  };
  /**
   * Issues and pull requests: `#` at the start of a word lists the project's (`root`) open ones, and a pasted link to
   * one offers to attach it. Only in a project with a remote on GitHub; without gh, one hint per project.
   */
  github?: { root: string | null };
  /**
   * A Claude Code box: the word ultrathink is coloured (it runs that turn at xhigh), and the effort chip's "Ultrathink this
   * turn" adds it to the next message from this box (needs a `draftKey`). Off for another provider's session.
   */
  ultrathink?: boolean;
}

/** What the message was made of: the typed text and the context chips that `promptWithContext` put together. */
export interface SentParts {
  typed: string;
  context: ContextItem[];
}

/** What `submitControl` gets from the message box. */
export interface SubmitApi {
  /** Why nothing can be sent (connecting, no folder yet). */
  blocked: string | null;
  sending: boolean;
  /** Something to send: text, images or context. */
  hasMessage: boolean;
  /** Text or context: what `secondary` needs (images go along, but can't be queued on their own). */
  hasText: boolean;
  /** Sends as Enter does. */
  submit(): void;
  /** Sends through `secondary`. */
  submitSecondary(): void;
  /** Sends through the `others` entry on this shortcut. */
  submitOther(shortcut: ShortcutId): void;
  /** Sends through another action (New session's Start in a new worktree); returning `false` keeps the prompt. */
  submitWith(send: (text: string, attachments: ImageAttachment[], parts: SentParts) => Promise<void | false>): void;
}

const NO_CHIPS: ContextChip[] = [];

/** Focus is in another text field, or in a menu or dialog: a late focus request must not take it away. */
function isTypingElsewhere(prompt: HTMLElement): boolean {
  const active = document.activeElement as HTMLElement | null;
  // What is typed in `holdTyping`'s field is lost, so it never keeps a message box from taking the keys.
  if (!active || active === document.body || active === prompt || active.matches('[data-typing-held]')) return false;
  return active.matches('input, textarea, select, [contenteditable]') || !!active.closest('[role=menu], [role=dialog], [role=alertdialog], [role=listbox]');
}

/**
 * The message box. Memoised: give it stable callbacks (`useCallback`, `useStableCallback`) and memoised objects and
 * elements, and it doesn't render with every render of its view.
 */
export const Composer = memo(function Composer(props: ComposerProps) {
  if (RENDER_COUNTS) countRender('Composer');
  // Minimal mode: the tray's chips are one line in the box (`chipSummary`), opened as a popover over it.
  const minimal = useMinimal();
  const [chipSummary, setChipSummary] = useState('');
  const [chipsOpen, setChipsOpen] = useState(false);
  const closeChips = useCallback(() => setChipsOpen(false), []);
  useEffect(() => {
    if (!chipsOpen) return;
    // A press outside the popover and its summary closes it; the menus its chips open are outside it too, so they count.
    const onDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-composer-tray], [data-composer-summary], [role="menu"], [role="listbox"], [role="dialog"]')) return;
      setChipsOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [chipsOpen]);
  useEffect(() => {
    if (!minimal) setChipsOpen(false);
  }, [minimal]);
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [saved] = useState(() => {
    const draft = props.draftKey === undefined ? undefined : useDrafts.getState().drafts[props.draftKey];
    // A box that goes as this one comes (a session beside a canvas, opened in the main view) hasn't left its earlier message yet.
    return draft && (ownDraft(draft) ?? undefined);
  });
  // A draft kept with the side question token comes back as the token and its question.
  const [initial] = useState(() => (props.ask ? splitSideToken(saved?.text ?? '') : { token: false, question: saved?.text ?? '' }));
  const [text, setText] = useState(initial.question);
  /** The `/btw` token is at the start of the box: Enter asks about the session. */
  const [sideToken, setSideToken] = useState(initial.token);
  const side = props.ask;
  /** Text from a draft or a preset: `/btw ` at its start becomes the token. */
  const loadText = (value: string): string => {
    const split = side ? splitSideToken(value) : { token: false, question: value };
    setSideToken(split.token);
    setText(split.question);
    return split.question;
  };
  const [palette, setPalette] = useState<Palette | null>(null);
  // The large box sits high in New session's column: its lists open on the side with more room.
  const [room, setRoom] = useState<PaletteRoom | null>(null);
  const paletteOpen = palette !== null;
  useLayoutEffect(() => {
    const root = rootRef.current;
    setRoom(props.large && paletteOpen && root ? paletteRoom(root.getBoundingClientRect(), window.innerHeight) : null);
  }, [props.large, paletteOpen]);
  const paletteSide = room?.below ? 'top-full mt-2' : 'bottom-full mb-2';
  /** A saved prompt being filled in: the box shows it over the text, which then holds what goes after it. */
  const [fillState, setFill] = useState<FillState | null>(saved?.fill ?? null);
  const fillerRef = useRef<PromptFillerHandle>(null);
  const promptsFor = props.savedPrompts;
  const { prompts: savedPrompts } = useSavedPrompts(promptsFor ? promptsFor.root : undefined);
  const projectName = promptsFor?.projectName ?? 'This project';
  const left = fillState ? blanksLeft(fillState) : [];
  /** Where "Ultrathink this turn" is kept for this box: its draft key, for a Claude Code box. */
  const armedKey = props.ultrathink && props.draftKey !== undefined ? props.draftKey : null;
  /** The word ultrathink, and a known slash command at the start: drawn under the text, in colour. */
  const commandNames = useMemo(() => props.commands.map((c) => c.name), [props.commands]);
  // A side question and the context after a filled prompt don't run commands.
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** The last send was stopped by something you can change (a setting, a login): the notice offers that, and to send again. */
  const [refused, setRefused] = useState<BlockedReason | null>(null);
  const [shooting, setShooting] = useState(false);
  // Every system has an area picker (on Linux, a screenshot tool); main says when none is installed.
  const canShoot = typeof window.seshboard?.takeScreenshot === 'function';
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const draftKey = props.draftKey;
  // The chips live in the drafts store, not here: context from the editor arrives there while the box isn't on screen.
  const storedChips = useDrafts((s) => (draftKey !== undefined ? s.drafts[draftKey]?.context : undefined)) ?? NO_CHIPS;
  // A queued item has no draft: its chips live here, and go back to the queue with it.
  const [localChips, setLocalChips] = useState<ContextChip[]>(NO_CHIPS);
  const chips = draftKey !== undefined ? storedChips : localChips;

  // Tags in the text, drawn as pills: the project picked with @ (New session), and each chip whose tag is in the text
  // (a file's @ mention, a linked session's @label, an issue's #148). A chip with its tag in the text leaves the tray.
  const tagNow = props.projectTags?.current;
  // In the text a tag stands with its padding (`padTag`), which makes room for the pill.
  const tagToken = tagNow ? padTag(tagNow.token) : null;
  const chipTags = useMemo(
    () => chips.flatMap((chip) => {
      const token = chipToken(chip, props.cwd ?? null);
      return token ? [{ id: chip.id, token: padTag(token) }] : [];
    }),
    [chips, props.cwd],
  );
  const chipTagsInText = useMemo(() => tagsInText(text, chipTags), [chipTags, text]);
  const trayChips = useMemo(() => (chipTagsInText.length ? chips.filter((chip) => !chipTagsInText.some((tag) => tag.id === chip.id)) : chips), [chips, chipTagsInText]);
  const tagTokens = useMemo(() => [...(tagToken ? [tagToken] : []), ...chipTagsInText.map((tag) => tag.token)], [tagToken, chipTagsInText]);
  const tagRoot = tagNow?.root ?? null;
  const tagLooks = useMemo(() => {
    const looks = new Map<string, TagLook>();
    for (const chip of chips) {
      const token = chipTagsInText.find((tag) => tag.id === chip.id)?.token;
      if (!token) continue;
      if (chip.kind === 'file') looks.set(token, { kind: chip.directory ? 'folder' : 'file' });
      else if (chip.kind === 'session') looks.set(token, { kind: 'session' });
      else if (chip.kind === 'github') looks.set(token, { kind: chip.type });
      else if (chip.kind === 'text') looks.set(token, { kind: 'paste' });
    }
    if (tagToken) looks.set(tagToken, { kind: 'project', ...(tagRoot ? { root: tagRoot } : {}) });
    return looks;
  }, [chips, chipTagsInText, tagToken, tagRoot]);
  const marks = useMemo(() => splitMarks(text, { commands: sideToken || fillState ? [] : commandNames, ultrathink: !!props.ultrathink, tags: tagTokens }), [text, commandNames, props.ultrathink, sideToken, fillState, tagTokens]);
  const marked = hasMarks(marks);

  const dropChips = (ids: readonly string[]) => {
    if (!ids.length) return;
    if (draftKey !== undefined) useDrafts.getState().removeContext(draftKey, [...ids]);
    else setLocalChips((current) => current.filter((chip) => !ids.includes(chip.id)));
  };
  const onTagRemoved = useRef(tagNow?.onRemove);
  onTagRemoved.current = tagNow?.onRemove;
  /** The project's tag was in the text since the project was picked: once it is gone, so is the project. */
  const tagSeen = useRef(false);
  /** The chips whose tag has been in the text: once it is gone, so is the chip. */
  const chipsSeen = useRef(new Set<string>());
  useEffect(() => {
    chipsSeen.current = new Set();
  }, [draftKey]);
  /** Takes a pill's tag out of the text, and what it added with it: the project, or the chip. */
  const removePill = (token: string) => {
    const el = ref.current;
    const removed = removeTag(text, token);
    setTagX(null);
    if (removed) {
      setText(removed.text);
      requestAnimationFrame(() => el?.setSelectionRange(removed.caret, removed.caret));
    }
    if (token === tagToken) {
      tagSeen.current = false;
      onTagRemoved.current?.();
      return;
    }
    const ids = chipTagsInText.filter((tag) => tag.token === token).map((tag) => tag.id);
    for (const id of ids) chipsSeen.current.delete(id);
    dropChips(ids);
  };
  useEffect(() => {
    if (!tagToken) return;
    if (tagIndex(text, tagToken) >= 0) tagSeen.current = true;
    else if (tagSeen.current) {
      tagSeen.current = false;
      onTagRemoved.current?.();
    }
  }, [text, tagToken]);
  // A chip's tag deleted from the text, any way: the chip goes too.
  useEffect(() => {
    const gone: string[] = [];
    for (const tag of chipTags) {
      if (chipTagsInText.includes(tag)) chipsSeen.current.add(tag.id);
      // Another chip has its tag now: this one is in the tray, and stays when the tag goes.
      else if (tagIndex(text, tag.token) >= 0) chipsSeen.current.delete(tag.id);
      else if (chipsSeen.current.has(tag.id)) {
        chipsSeen.current.delete(tag.id);
        gone.push(tag.id);
      }
    }
    dropChips(gone);
  }, [text, chipTags]);
  // The project changed another way (the list, the route's ×): the old tag leaves the text.
  const lastTag = useRef(tagToken);
  useEffect(() => {
    const previous = lastTag.current;
    lastTag.current = tagToken;
    tagSeen.current = tagToken !== null && tagIndex(text, tagToken) >= 0;
    if (previous && previous !== tagToken) setText((current) => removeTag(current, previous)?.text ?? current);
  }, [tagToken]);
  /** The pasted text open in its dialog, from a click on its pill. */
  const [pasteOpen, setPasteOpen] = useState<string | null>(null);
  /** A click on a pasted text's pill (with no text selected) opens it, as a click on its card in the tray does. */
  const openPastePill = (event: { clientX: number; clientY: number; currentTarget: HTMLTextAreaElement }) => {
    const el = event.currentTarget;
    if (el.selectionStart !== el.selectionEnd) return;
    for (const pill of tagWrap.current?.querySelectorAll<HTMLElement>('[data-tag-kind="paste"]') ?? []) {
      const over = [...pill.getClientRects()].some((r) => event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom);
      const id = over ? chipTagsInText.find((tag) => tag.token === pill.dataset.tagPill)?.id : undefined;
      if (id) return setPasteOpen(id);
    }
  };
  const pasteChip = pasteOpen ? chips.find((chip): chip is Extract<ContextChip, { kind: 'text' }> => chip.id === pasteOpen && chip.kind === 'text') : undefined;
  /** The pill under the pointer, and where its × shows (relative to the box's wrapper). */
  const [tagX, setTagX] = useState<{ token: string; left: number; top: number } | null>(null);
  const tagWrap = useRef<HTMLDivElement>(null);
  const trackTagHover = (event: { clientX: number; clientY: number }) => {
    const wrap = tagWrap.current;
    if (!wrap) return;
    const box = wrap.getBoundingClientRect();
    for (const pill of wrap.querySelectorAll<HTMLElement>('[data-tag-pill]')) {
      const rects = [...pill.getClientRects()];
      const last = rects.at(-1);
      // A little room around the pill, and up to the × over its corner.
      const over = rects.some((r) => event.clientX >= r.left - 4 && event.clientX <= r.right + 10 && event.clientY >= r.top - 10 && event.clientY <= r.bottom + 4);
      if (over && last && pill.dataset.tagPill) return setTagX({ token: pill.dataset.tagPill, left: last.right - box.left - 6, top: last.top - box.top - 9 });
    }
    setTagX(null);
  };
  /** Replaces a text chip's text (a pasted text, edited); empty text removes the chip. */
  const editChipText = (id: string, value: string) => {
    if (draftKey !== undefined) return useDrafts.getState().editContextText(draftKey, id, value);
    setLocalChips((current) => current.flatMap((chip) => (chip.id !== id ? [chip] : chip.kind !== 'text' ? [chip] : value.trim() ? [{ ...chip, text: value }] : [])));
  };
  const addContext =
    draftKey !== undefined
      ? (items: readonly ContextItem[]) => useDrafts.getState().addContext(draftKey, items)
      : props.localContext
        ? (items: readonly ContextItem[]) => setLocalChips((current) => addChips(current, items))
        : undefined;
  const { attachments, setAttachments, addFiles, onPaste: pasteImages, drop } = useAttachments({ initial: saved?.attachments, rootRef, textareaRef: ref, cwd: props.cwd, disabledReason: props.disabledReason, setText, onNotice: setNotice, onContext: addContext });
  /**
   * A long text, pasted or dropped, goes in as a Pasted text tag from `start` over what is selected up to `end` (where the
   * box keeps chips), so the box stays quick, or is refused with the reason (`longText`). False: the browser puts it in.
   */
  const takeLongText = (event: { preventDefault(): void; currentTarget: HTMLTextAreaElement }, added: string, start: number, end: number): boolean => {
    const long = longText(added, addContext ? chips : null);
    if (!long) return false;
    event.preventDefault();
    setNotice('refused' in long ? long.refused : null);
    if ('refused' in long) return true;
    const el = event.currentTarget;
    const next = withPasteTag(el.value, start, end, long.item.label);
    setText(next.text);
    // Without scrolling: the caret is still where it was before a drop, which can be far from the pointer.
    el.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      el.setSelectionRange(next.caret, next.caret);
      // The tag can wrap onto a row below the view, or stand where the box was scrolled away from.
      revealCaret(el);
    });
    addContext?.([long.item]);
    return true;
  };
  /** Images are attached; a long text becomes a tag where it was pasted. */
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    pasteImages(event);
    if (event.defaultPrevented) return;
    const pasted = event.clipboardData.getData('text/plain');
    if (takeLongText(event, pasted, event.currentTarget.selectionStart, event.currentTarget.selectionEnd)) return;
    // A link to an issue or pull request goes in as text; a hint offers to attach it, where gh can read it.
    const link = addContext && githubRoot && client ? pastedGithubLink(pasted) : null;
    if (link) void githubStatus(client!, githubRoot!).then((status) => status.available && ref.current?.value.includes(link.url) && setPasteOffer(link), () => {});
  };
  /** Text of the box itself is being dragged: dropped in the box, the browser moves it. */
  const ownDrag = useRef(false);
  /** A long text becomes a tag where it was dropped; what is selected stays, as for a short one. A drop with files is the drop zone's (`useDropTarget`). */
  const onDrop = (event: DragEvent<HTMLTextAreaElement>) => {
    if (event.defaultPrevented || ownDrag.current) return;
    const el = event.currentTarget;
    const point = document.caretPositionFromPoint(event.clientX, event.clientY);
    const at = outsideTags(el.value, point?.offsetNode === el ? point.offset : el.value.length, tagTokens);
    takeLongText(event, event.dataTransfer.getData('text/plain'), at, at);
  };
  /** Right-click (or Shift+F10) in the box: Electron has no menu of its own, so Cut, Copy, Paste and Select all are here. */
  const [menuAt, setMenuAt] = useState<ContextMenuPoint | null>(null);
  const textMenu = (): MenuEntry[] => {
    const el = ref.current;
    const selected = !!el && el.selectionStart !== el.selectionEnd;
    // The menu hands focus back to the box as it closes; the command runs after that.
    const run = (command: () => void) => () => setTimeout(() => { ref.current?.focus(); command(); }, 0);
    return [
      { label: 'Cut', icon: <Scissors size={13} />, disabled: !selected, onSelect: run(() => document.execCommand('cut')) },
      { label: 'Copy', icon: <Copy size={13} />, disabled: !selected, onSelect: run(() => document.execCommand('copy')) },
      // Through the main process, so an image on the clipboard arrives as a paste event like Cmd/Ctrl+V does.
      { label: 'Paste', icon: <ClipboardPaste size={13} />, onSelect: run(() => void window.seshboard?.pasteClipboard()), data: { 'data-composer-menu-paste': true } },
      'separator',
      { label: 'Select all', icon: <TextSelect size={13} />, onSelect: run(() => ref.current?.select()) },
    ];
  };
  /** Bumped whenever the palette's input moves on: a file search that answers after that is dropped. */
  const searchSeq = useRef(0);
  /** The # list waits a moment after each key before asking gh. */
  const githubTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Where the # token starts that Esc closed the list for: it stays closed while you go on typing it. */
  const githubDismissed = useRef<number | null>(null);
  /** Where the # token starts that the hint about gh is showing for: it stays while that token is typed. */
  const githubHintFor = useRef<number | null>(null);
  /** A link to an issue or pull request was pasted: offer to attach it (the link stays text unless you do). */
  const [pasteOffer, setPasteOffer] = useState<ReturnType<typeof pastedGithubLink>>(null);
  // The offer goes once its link leaves the box: edited out, sent, or the draft swapped for another.
  useEffect(() => {
    if (pasteOffer && !text.includes(pasteOffer.url)) setPasteOffer(null);
  }, [text, pasteOffer]);
  const githubRoot = props.github?.root ?? null;
  const ids = useId();
  // Esc stops Claude, by default only when pressed twice, so a stray one never stops a turn.
  const escapeStop = useEscapeStop(!!props.running && !!props.onInterrupt, props.onInterrupt);
  const history = useRef<PromptHistory | null>(null);
  history.current ??= new PromptHistory(props.history);
  /** Read out after ↑ or ↓ brings back a message (screen readers only). */
  const [announcement, setAnnouncement] = useState('');
  const closePalette = () => {
    ++searchSeq.current;
    clearTimeout(githubTimer.current);
    setPalette(null);
  };

  /** The caret goes to the end of the text, once the box can take it (a kept draft, or a request from the Unsent list). */
  const caretToEnd = (focus: boolean) =>
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el || el.disabled) return;
      if (focus) el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });

  /** A preset applied in this commit: the draft key changing with it (a link's folder) must not load that folder's draft over it. */
  const presetApplied = useRef(false);
  const presetSeq = props.preset?.seq;
  useEffect(() => {
    if (presetSeq === undefined) return;
    presetApplied.current = true;
    const value = loadText(props.preset!.text);
    setFill(null);
    if (props.preset!.attachments) setAttachments(props.preset!.attachments);
    // A box with a draft keeps its chips in the drafts store (New session's link to a session); a queued item's live here.
    if (draftKey !== undefined) useDrafts.getState().replaceContext(draftKey, props.preset!.text, props.preset!.context ?? [], props.cwd ?? null);
    else if (props.preset!.context) setLocalChips(addChips([], props.preset!.context));
    history.current!.reset();
    closePalette();
    requestAnimationFrame(() => {
      const el = ref.current;
      if (el && !el.disabled) {
        el.focus();
        el.setSelectionRange(value.length, value.length);
      }
    });
  }, [presetSeq]);

  useEffect(() => history.current!.setEntries(props.history ?? []), [props.history]);

  const onTextChange = props.onTextChange;
  // With a saved prompt in the box, the message as it would be sent.
  useEffect(() => onTextChange?.(fillState ? fillMessage(fillState, text) : joinSideToken(sideToken, text)), [text, sideToken, fillState, onTextChange]);
  const onContextChange = props.onContextChange;
  useEffect(() => onContextChange?.(chips.map(({ id: _id, ...item }) => item as ContextItem)), [chips, onContextChange]);
  const onAttachmentsChange = props.onAttachmentsChange;
  useEffect(() => onAttachmentsChange?.(attachments), [attachments, onAttachmentsChange]);

  const onDraftLoaded = useRef(props.onDraftLoaded);
  onDraftLoaded.current = props.onDraftLoaded;
  // Opened with a kept draft: say so, with the caret at its end.
  useEffect(() => {
    if (saved && hasContent(saved)) {
      onDraftLoaded.current?.(saved);
      caretToEnd(false);
    }
  }, []);
  const lastKey = useRef(draftKey);
  /** A project was picked from the `@` list: the next key is its, and the box goes along whatever that key holds. */
  const carryToPicked = useRef(false);
  useEffect(() => {
    const store = useDrafts.getState();
    if (draftKey === lastKey.current) {
      if (draftKey === undefined) return;
      const behind = history.current!.behind(text);
      store.setDraft(draftKey, { text: joinSideToken(sideToken, text), attachments, fill: fillState, behind: behind && { ...behind, text: joinSideToken(sideToken, behind.text) } });
      return;
    }
    const previous = lastKey.current;
    const leave = () => void (previous !== undefined && store.leaveHistory(previous));
    lastKey.current = draftKey;
    const fromPreset = presetApplied.current;
    presetApplied.current = false;
    const picked = carryToPicked.current;
    carryToPicked.current = false;
    // The preset's text is written under the new key on the next pass.
    if (fromPreset || draftKey === undefined) return leave();
    const target = store.drafts[draftKey];
    if (picked && previous !== undefined) {
      // What is in the box goes along, over a prompt the project kept from before: the box is what you see and meant.
      if (store.drafts[previous]) store.moveDraft(previous, draftKey);
      else store.removeDraft(draftKey);
      store.setDraft(draftKey, { text: joinSideToken(sideToken, text), attachments, fill: fillState });
      return;
    }
    if (target && hasContent(target)) {
      leave();
      loadText(target.text);
      setAttachments(target.attachments);
      setFill(target.fill ?? null);
      history.current!.reset();
      closePalette();
      onDraftLoaded.current?.(target);
      caretToEnd(false);
    } else if (props.carryOver && previous !== undefined && store.drafts[previous]) store.moveDraft(previous, draftKey);
    else if (!props.carryOver) {
      leave();
      setText('');
      setSideToken(false);
      setAttachments([]);
      setFill(null);
    }
  }, [draftKey, text, attachments, sideToken, fillState]);
  useEffect(() => {
    presetApplied.current = false;
  });
  useEffect(() => () => void (lastKey.current !== undefined && useDrafts.getState().leaveHistory(lastKey.current)), []);

  // Opened from the Unsent list or ⌘P: focus, caret at the end.
  const focusRequest = useDrafts((s) => (draftKey !== undefined && s.focus?.key === draftKey ? s.focus.nonce : null));
  // A box that can't take focus yet (connecting, its folder not known yet) keeps the request until it can. A soft one
  // (a companion opened) leaves the focus with a dialog or a permission card that holds it.
  useEffect(() => {
    if (focusRequest === null || props.disabledReason) return;
    const soft = !!useDrafts.getState().focus?.soft;
    useDrafts.getState().clearFocus();
    caretToEnd(!(soft && focusHeld()));
  }, [focusRequest, props.disabledReason]);

  // Quote in reply (or a prompt put here for you, `plain`): it goes at the end, as if typed (so ⌘Z takes it out), and the caret under it.
  const quoteRequest = useDrafts((s) => (draftKey !== undefined && s.quote?.key === draftKey ? s.quote : null));
  useEffect(() => {
    if (!quoteRequest) return;
    useDrafts.getState().clearQuote();
    const el = ref.current;
    const edit = quoteRequest.plain ? appendText(el?.value ?? text, quoteRequest.text) : appendQuote(el?.value ?? text, quoteRequest.text, quoteRequest.heading);
    if (!edit) return;
    // Soft (a companion opened with a message): the text goes in, but a dialog or a permission card keeps the focus.
    if (!el || el.disabled || (quoteRequest.soft && focusHeld())) return setText((current) => current + edit.insert);
    history.current!.reset();
    closePalette();
    el.focus();
    applyEdit(el, edit, setText);
    el.scrollTop = el.scrollHeight;
    // The frame lights up once, so you see where the quote went (restarted for a quote that follows quickly).
    const card = cardRef.current;
    if (card) {
      card.classList.remove('composer-flash');
      void card.offsetWidth;
      card.classList.add('composer-flash');
    }
  }, [quoteRequest]);

  // Images put here for you (an element picked in the browser): after the ones there, up to the most a message takes.
  const imagesRequest = useDrafts((s) => (draftKey !== undefined && s.images?.key === draftKey ? s.images : null));
  useEffect(() => {
    if (!imagesRequest) return;
    useDrafts.getState().clearImages();
    setAttachments((current) => [...current, ...imagesRequest.images].slice(0, MAX_ATTACHMENTS));
  }, [imagesRequest]);

  // Mounting with autoFocus, or a new focusRequest, focuses the prompt. While the prompt is disabled
  // (engine connecting, no folder yet) the request waits, and is dropped if by then the user is typing
  // somewhere else, like the folder filter.
  const pendingFocus = useRef(!!props.autoFocus);
  const lastRequest = useRef(props.focusRequest);
  useEffect(() => {
    const el = ref.current;
    const asked = props.focusRequest !== lastRequest.current;
    lastRequest.current = props.focusRequest;
    if (asked) pendingFocus.current = true;
    if (!pendingFocus.current || !el || props.disabledReason) return;
    pendingFocus.current = false;
    if (!asked && isTypingElsewhere(el)) return;
    el.focus();
  }, [props.focusRequest, props.disabledReason]);

  /**
   * The # list for the token at `start`: nothing in a project without a GitHub remote, the hint once per project when
   * gh is missing or signed out, else what is known at once and gh's answer a moment after the last key.
   */
  const openGithub = (start: number, query: string, seq: number, refresh = false) => {
    clearTimeout(githubTimer.current);
    if (!githubRoot || !client || !addContext || githubDismissed.current === start) return setPalette(null);
    const root = githubRoot;
    const show = (result: GithubSearchResult | null, loading: boolean) => {
      if (seq !== searchSeq.current) return;
      const items = result ? rowsOf(result).map(githubRow) : [];
      const reason = result ? reasonLine(result.reason, result.message) : null;
      setPalette((current) => ({
        kind: 'issue',
        start,
        items,
        active: current?.kind === 'issue' && current.active < items.length ? current.active : 0,
        github: {
          repo: result?.repo ?? (current?.kind === 'issue' ? (current.github?.repo ?? null) : null),
          loading,
          notice: result?.stale && reason ? `${reason} Showing the last list.` : null,
          empty: reason ?? (query ? 'No open issue or pull request matches.' : 'No open issues or pull requests.'),
          hint: false,
        },
      }));
    };
    void githubStatus(client, root).then(
      (status) => {
        if (seq !== searchSeq.current) return;
        if (status.reason === 'not-github') return setPalette(null);
        if (!status.available) {
          // One hint per project, kept while that # is typed; after it, # is plain text there until gh works.
          const seen = usePreferences.getState().prefs.githubHintSeen;
          if (githubHintFor.current !== start && seen.includes(root)) return setPalette(null);
          if (!seen.includes(root)) usePreferences.getState().update({ githubHintSeen: [...seen, root] });
          githubHintFor.current = start;
          return setPalette({ kind: 'issue', start, items: [], active: 0, github: { repo: status.repo, loading: false, notice: null, empty: '', hint: true } });
        }
        const known = refresh ? null : cachedSearch(root, query);
        show(known ? { ...known, repo: known.repo ?? status.repo } : { repo: status.repo, reason: 'ok', message: null, issues: [], pullRequests: [], stale: false }, true);
        githubTimer.current = setTimeout(() => {
          if (seq !== searchSeq.current) return;
          client.call('github.search', { root, query, refresh }).then(
            (result) => {
              rememberSearch(root, query, result);
              show(result, false);
            },
            () => show(known, false),
          );
        }, refresh ? 0 : SEARCH_DEBOUNCE_MS);
      },
      () => {},
    );
  };

  /** `withToken`: the side question token is in the box, where commands and files don't apply. */
  const updatePalette = (value: string, caret: number, withToken = sideToken) => {
    // Any edit makes an earlier file search stale, whatever this one turns out to be.
    const seq = ++searchSeq.current;
    const token = withToken ? null : tokenAtCaret(value, caret);
    // Esc closed the # list for this token, or the hint about gh showed for it: only while it is still the one typed.
    if (token?.kind !== 'issue' || token.start !== githubDismissed.current) githubDismissed.current = null;
    if (token?.kind !== 'issue' || token.start !== githubHintFor.current) githubHintFor.current = null;
    if (!token) return setPalette(null);
    if (token.kind === 'issue') return openGithub(token.start, token.query, seq);
    if (token.kind === 'slash') {
      const q = token.query.toLowerCase();
      // Commands and saved prompts match the same way: the start of the name first, then its letters in order.
      const listed = props.commands
        .map((c) => ({ c, score: slashScore(q, c.name, c.description) }))
        .filter((entry) => entry.score !== null)
        .sort((a, b) => b.score! - a.score! || a.c.name.localeCompare(b.c.name))
        .slice(0, 60)
        .map(({ c }) => ({ value: `/${c.name}`, label: `/${c.name}`, detail: c.argumentHint ? `${c.argumentHint} · ${c.description}` : c.description }));
      // /btw only makes a token at the start of the box; Claude Code's own /btw is never listed.
      const withSide = !side ? listed : token.start === 0 ? withSideCommand(listed, q, { value: SIDE_TOKEN, label: SIDE_TOKEN, detail: SIDE_DESCRIPTION }) : listed.filter((item) => item.value !== SIDE_TOKEN);
      // Seshboard's own prompts (/create-canvas) fill the box, so only at its start, and only where saved prompts work.
      const builtIns: PaletteItem[] =
        promptsFor && token.start === 0
          ? BUILT_IN_PROMPTS.filter((b) => slashScore(q, b.command, b.description) !== null).map((b) => ({ value: `/${b.command}`, label: `/${b.command}`, detail: b.description, builtIn: b.prompt }))
          : [];
      const commands = [...builtIns, ...withSide.filter((item) => !builtIns.some((b) => b.value === item.value))];
      // Saved prompts come first, most recently used first while nothing is typed.
      const prompts: PaletteItem[] = !promptsFor
        ? []
        : savedPrompts
            .map((prompt, order) => ({ prompt, score: slashScore(q, prompt.name, prompt.text), order }))
            .filter((entry) => entry.score !== null)
            .sort((a, b) => (q ? b.score! - a.score! : 0) || a.order - b.order)
            .slice(0, 20)
            .map(({ prompt }) => ({ value: `prompt:${scopeKey(prompt.scope)}:${prompt.id}`, label: prompt.name, detail: promptPreview(prompt.text), prompt }));
      const items = [...prompts, ...commands];
      return setPalette(items.length ? { kind: 'slash', start: token.start, items, active: 0 } : null);
    }
    // Projects (New session with project tags on), then sessions to link, come first, at once; files follow when the search answers.
    const projectItems: PaletteItem[] = (props.projectTags?.list(token.query) ?? []).map((project) => ({ value: `project:${project.root}`, label: project.name, detail: project.detail, project }));
    // A companion at the start of a session's box (#424): the message goes to it, with this session linked. Other
    // computers' companions follow this one's (or in your own order), marked with their computer; an offline one shows,
    // and can't be picked.
    const companionItems: PaletteItem[] = (() => {
      if (token.start !== 0 || !props.links?.sessionId) return [];
      const { status, lists } = useComputers.getState();
      const remote = remoteCompanionEntries(status?.computers ?? [], lists);
      return companionOptions(useCompanions.getState().companions, token.query, props.links.sessionId, remote, companionOrderNow()).map((companion) => ({
        value: `companion:${companion.key}`,
        label: companion.mention,
        detail: companion.unavailable ?? `Send to ${companion.name}${companion.computer ? ` on ${companion.computer.name}` : ''}, with this session linked`,
        companion,
      }));
    })();
    const linked = new Set(chips.flatMap((c) => (c.kind === 'session' ? [c.sessionId] : [])));
    const sessionItems: PaletteItem[] = [
      ...companionItems,
      ...projectItems,
      ...(props.links && addContext
        ? linkableSessions(useSessions.getState().sessions.values(), { selfId: props.links.sessionId, root: props.links.root, query: token.query })
            .filter((session) => !linked.has(session.id))
            .map((session) => ({ value: `session:${session.id}`, label: session.title, detail: branchOf(session) ?? '', session }))
        : []),
    ];
    setPalette(sessionItems.length ? { kind: 'file', start: token.start, items: sessionItems, active: 0 } : null);
    if (!client || !props.cwd) return;
    client.call('files.search', { cwd: props.cwd, query: token.query, limit: 8 }).then(
      ({ files }) => {
        if (seq !== searchSeq.current) return;
        const items = [...sessionItems, ...files.map((f) => ({ value: `@${f}`, label: f.slice(f.lastIndexOf('/') + 1), detail: f }))];
        // The highlighted row stays where it was, when it still is one.
        setPalette((current) => (items.length ? { kind: 'file', start: token.start, items, active: current && current.kind === 'file' && current.active < items.length ? current.active : 0 } : null));
      },
      () => {},
    );
  };

  // The palette's Add context… and the picker add to this box while it is on screen.
  const cwd = props.cwd;
  useEffect(() => {
    if (draftKey === undefined) return;
    useComposerTargets.getState().register({ key: draftKey, cwd });
    return () => useComposerTargets.getState().unregister(draftKey);
  }, [draftKey, cwd]);
  // Claude Code may read this box, fill it or show a suggestion in it, for a mod. Never sends.
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const textNow = useRef(text);
  textNow.current = text;
  useEffect(() => {
    if (draftKey === undefined || props.disabledReason) return;
    return registerModComposer(draftKey, {
      read: () => {
        const el = ref.current;
        const value = el?.value ?? textNow.current;
        return { text: value, cursor: el && document.activeElement === el ? el.selectionStart : value.length };
      },
      fill: (insert, mode) => {
        const el = ref.current;
        const current = el?.value ?? textNow.current;
        const next = filled(current, el?.selectionStart ?? current.length, insert, mode);
        setText(next.text);
        setSuggestion(null);
        requestAnimationFrame(() => ref.current?.setSelectionRange(next.caret, next.caret));
        return true;
      },
      suggest: (value) => {
        // Only in an empty box: it never covers what you typed.
        if ((ref.current?.value ?? textNow.current) !== '') return false;
        setSuggestion(value.trim() ? value : null);
        return true;
      },
    });
  }, [draftKey, props.disabledReason]);
  // Typing drops the suggestion.
  useEffect(() => {
    if (text) setSuggestion(null);
  }, [text]);
  const quickRepliesOn = usePreferences((p) => p.prefs.quickReplies);
  // A mod's suggestion is asked for there and then, so it goes before Claude Code's.
  const reply = suggestion
    ? null
    : quickReplyOf({ reply: props.reply, enabled: quickRepliesOn, text, chips: chips.length, attachments: attachments.length, busyWith: !!fillState || sideToken, running: !!props.running, disabled: !!props.disabledReason });
  /** The chip: sends the reply as it is, as if typed and sent. */
  const sendReply = async (value: string) => {
    if (sending) return;
    setSending(true);
    setNotice(null);
    try {
      await props.onSubmit(value, [], false, { typed: value, context: [] });
      history.current!.reset();
    } catch (error) {
      setNotice(`Not sent: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSending(false);
      ref.current?.focus();
    }
  };
  const openPicker = () => {
    if (draftKey !== undefined && cwd && !props.disabledReason) useComposerTargets.getState().openPicker({ key: draftKey, cwd });
  };

  /** Starts filling a saved prompt in the box: focus on its first empty blank (or the text under it, without blanks). */
  const startPrompt = (prompt: SavedPrompt) => {
    // A built-in prompt's choices start on their usual option (/create-canvas: this project).
    setFill({ ...startFill(prompt), values: startValues(prompt) });
    history.current!.reset();
    requestAnimationFrame(() => {
      if (blanksOf(prompt.text).length) fillerRef.current?.focusBlank();
      else ref.current?.focus();
    });
  };
  /** Clear ×: the prompt leaves the box, with what its blanks held; what was typed under it stays. */
  const clearFill = () => {
    if (!fillState) return;
    setFill(null);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  };
  // The palette's Use saved prompt… and New session's chips ask a box by its key.
  const promptRequest = useDrafts((s) => (draftKey !== undefined && s.promptRequest?.key === draftKey ? s.promptRequest : null));
  useEffect(() => {
    if (!promptRequest || props.disabledReason) return;
    useDrafts.getState().clearPromptRequest();
    if (promptRequest.prompt) return startPrompt(promptRequest.prompt);
    // All prompts…: the / menu, as if / was typed at the start.
    const el = ref.current;
    if (!el) return;
    const value = text.startsWith('/') ? text : `/${text ? ` ${text}` : ''}`;
    setText(value);
    el.focus();
    requestAnimationFrame(() => {
      el.setSelectionRange(1, 1);
      updatePalette(value, 1);
    });
  }, [promptRequest, props.disabledReason]);

  const choose = (item: PaletteItem) => {
    const el = ref.current;
    if (!el || !palette) return;
    const caret = el.selectionStart;
    // /btw becomes the token in front of the question, rather than text.
    if (palette.kind === 'slash' && item.value === SIDE_TOKEN && palette.start === 0 && side) {
      setText(text.slice(caret).replace(/^ /, ''));
      setSideToken(true);
      closePalette();
      requestAnimationFrame(() => el.setSelectionRange(0, 0));
      return;
    }
    // A saved prompt goes over the text, to be filled in; the / and what was typed after it go, the rest stays as what is sent after it.
    const prompt = item.prompt ?? item.builtIn;
    if (prompt) {
      setText(trimText(`${text.slice(0, palette.start)}${text.slice(caret).replace(/^ /, '')}`));
      closePalette();
      startPrompt(prompt);
      return;
    }
    /**
     * A tag goes in place of the `@` or `#` and the word typed after it, found in the box's own text now (`tokenSpan`):
     * the list may have opened a while ago. Without the sign any more, it goes in at the caret.
     */
    const putTag = (tag: string, sign: '@' | '#') => {
      const live = el.value;
      const span = tokenSpan(live, caret, palette.start, sign) ?? { start: caret, end: caret };
      setText(`${live.slice(0, span.start)}${tag}${live.slice(span.end).replace(/^ /, '')}`);
      closePalette();
      const position = span.start + tag.length;
      requestAnimationFrame(() => el.setSelectionRange(position, position));
    };
    // A companion: its name opens the message, which then goes to it (`parseCompanionAddress`).
    if (item.companion) {
      // Offline, or no chat yet: the row says why, and stays.
      if (item.companion.unavailable) return;
      putTag(`${item.companion.mention} `, '@');
      return;
    }
    // An issue or pull request from the # list: its #148 stays in the text, as a pill, with its chip.
    if (item.github && addContext) {
      putTag(`${padTag(`#${item.github.number}`)} `, '#');
      addContext([chipItem(item.github)]);
      return;
    }
    // A project from the @ list (New session): its tag goes in the text, and New session moves to it.
    if (item.project && props.projectTags) {
      // The tag stays in the text, as a pill: `@acme-store `, in place of the @ and what was typed after it.
      putTag(`${padTag(`@${item.project.name}`)} `, '@');
      carryToPicked.current = true;
      props.projectTags.onPick(item.project.root);
      return;
    }
    // A session from the @ list: its label stays in the text, so the sentence still reads, and it becomes a chip.
    if (item.session && addContext) {
      const linkedNow = chips.filter((c) => c.kind === 'session');
      if (linkedNow.length >= MAX_LINKS_PER_MESSAGE) {
        closePalette();
        setNotice(`Link up to ${MAX_LINKS_PER_MESSAGE} sessions in one message.`);
        return;
      }
      const label = uniqueLabel(linkLabel(item.session.title), linkedNow.map((c) => (c as { label: string }).label));
      putTag(`${padTag(`@${label}`)} `, '@');
      addContext([{ kind: 'session', sessionId: item.session.id, label }]);
      return;
    }
    // A file from the @ list becomes a chip; the @ and what was typed after it go.
    if (palette.kind === 'file' && addContext && cwd) {
      // Its @ mention stays in the text, as a pill.
      const file: ContextItem = { kind: 'file', path: joinPath(cwd, item.value.slice(1)), directory: false };
      putTag(`${padTag(chipToken(file, cwd)!)} `, '@');
      addContext([file]);
      return;
    }
    const next = `${text.slice(0, palette.start)}${item.value} ${text.slice(caret)}`;
    setText(next);
    closePalette();
    const position = palette.start + item.value.length + 1;
    requestAnimationFrame(() => el.setSelectionRange(position, position));
  };

  /** ⌥↩ in the # list: New session from that issue or pull request; the # and what was typed after it leave this box. */
  const newSessionFrom = (item: GithubListItem) => {
    if (!palette || !githubRoot) return;
    const end = palette.start + 1 + (/^[^\s#]*/.exec(text.slice(palette.start + 1))?.[0].length ?? 0);
    setText(`${text.slice(0, palette.start)}${text.slice(end).replace(/^ /, '')}`);
    closePalette();
    startFromGithub({ root: githubRoot, type: item.type, ref: item.url, item, link: null });
  };

  /** The hint after a pasted link: attach it as a chip, and the link leaves the text. Without an answer from gh it stays text. */
  const attachPasted = async () => {
    const offer = pasteOffer;
    setPasteOffer(null);
    if (!offer || !client || !githubRoot || !addContext) return;
    const result = await client.call('github.search', { root: githubRoot, query: offer.url }).catch(() => null);
    const found = result ? rowsOf(result)[0] : undefined;
    if (!found) return setNotice(result ? (reasonLine(result.reason, result.message) ?? `Couldn't find #${offer.number}.`) : `Couldn't find #${offer.number}.`);
    setText((current) => withoutLink(current, offer.url));
    addContext([chipItem({ ...found, url: githubUrl(found.type, found.repo, found.number) })]);
    ref.current?.focus();
  };

  /** `requested`: sent through `submitRequest` rather than Enter or the button. `send`: the secondary action instead of `onSubmit`. */
  const submit = async (requested = false, send: (value: string, attachments: ImageAttachment[], parts: SentParts) => Promise<void | false> | void | false = (value, sent, parts) => props.onSubmit(value, sent, requested, parts), steer = !!props.running && !!props.steers) => {
    if (sending || props.disabledReason) return;
    // A saved prompt with a required blank still empty: the keys go to that blank instead of sending.
    if (fillState && left.length) {
      fillerRef.current?.focusBlank(left[0]);
      return;
    }
    const sentText = text;
    const sentChips = chips;
    const sentFill = fillState;
    // A saved prompt is filled in, and what was typed under it goes after it.
    let typed = sentFill ? fillMessage(sentFill, text) : text;
    // The chips go with the message: files as @ mentions after what you typed, text in fenced blocks.
    let value = promptWithContext(typed, sentChips, cwd);
    const sentAttachments = attachments;
    if (!value && sentAttachments.length === 0) return;
    // "Ultrathink this turn": the word goes on this message only (what counts is in `ultrathinkSend`).
    const sendWord = ultrathinkSend(typed, { armed: armedKey !== null && !!useUltrathink.getState().armed[armedKey], steer });
    if (sendWord.typed !== typed) {
      typed = sendWord.typed;
      value = promptWithContext(typed, sentChips, cwd);
    }
    // Said here rather than as the engine's "Invalid params": the text stays, so you can trim it.
    const tooLong = tooLongReason(value);
    if (tooLong) return setNotice(tooLong);
    setRefused(null);
    setSending(true);
    setNotice(null);
    closePalette();
    try {
      if ((await send(value, sentAttachments, { typed, context: sentChips.map(({ id: _id, ...item }) => item as ContextItem) })) === false) return;
      if (sendWord.consume) useUltrathink.getState().set(armedKey!, false);
      if (sentFill) {
        // Counted for the order of the lists; a prompt deleted meanwhile just isn't, and a built-in one is in none.
        if (!isBuiltInPrompt(sentFill.prompt)) void engineClient()?.call('savedPrompts.used', { id: sentFill.prompt.id, scope: sentFill.prompt.scope }).catch(() => {});
        setFill((current) => (current === sentFill ? null : current));
      }
      if (sentChips.length) {
        const ids = sentChips.map((chip) => chip.id);
        if (draftKey !== undefined) useDrafts.getState().removeContext(draftKey, ids);
        else setLocalChips((current) => current.filter((chip) => !ids.includes(chip.id)));
      }
      // The box stays editable while sending: keep whatever was typed or attached in the meantime.
      setText((current) => textAfterSend(current, sentText));
      history.current!.reset();
      setAttachments((current) => attachmentsAfterSend(current, sentAttachments));
      closePalette();
    } catch (error) {
      // The text stays in the box, so trying again is one Enter away.
      const reason = blockedIn(error);
      if (reason) setRefused(reason);
      else setNotice(`Not sent: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSending(false);
      ref.current?.focus();
    }
  };

  /**
   * Asks what is in the box (after the token, if it is there) about the session: right away, also while Claude
   * works, and never as a message or into Up next. With nothing to ask it opens the panel. Images and context stay
   * in the box.
   */
  const ask = async () => {
    if (!side || sending || props.disabledReason) return;
    const sentText = text;
    const action = askFromBox(text, chips);
    if (action.kind === 'open') {
      if (sideToken) {
        setSideToken(false);
        setText('');
      }
      side.onOpen();
      return;
    }
    const { question } = action;
    if (question.length > MAX_SIDE_QUESTION_LENGTH) return setNotice(`A question about the session can be up to ${MAX_SIDE_QUESTION_LENGTH.toLocaleString('en-US')} characters. Shorten it, or send it as a message.`);
    setSending(true);
    setNotice(null);
    closePalette();
    try {
      await side.onAsk(question);
      setSideToken(false);
      setText((current) => textAfterSend(current, sentText));
      history.current!.reset();
    } catch (error) {
      setNotice(`Not asked: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSending(false);
      ref.current?.focus();
    }
  };

  // Start anyway (New session) sends what is in the box from outside it.
  const lastSubmitRequest = useRef(props.submitRequest);
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    if (props.submitRequest === lastSubmitRequest.current) return;
    lastSubmitRequest.current = props.submitRequest;
    void submitRef.current(true);
  }, [props.submitRequest]);

  /** Puts a recalled message (or the draft) in the box, caret where it says, and reads out where you are. */
  const applyRecall = (recall: Recall) => {
    const el = ref.current;
    // The chips go and come back with the text their tags are in; those in the tray stay. A box without a draft has no history.
    if (draftKey !== undefined) useDrafts.getState().replaceContext(draftKey, recall.text, recall.chips ?? [], props.cwd ?? null);
    setText(recall.text);
    // A trailing no-break space makes a repeated message a change, so it's read out again.
    const said = recallAnnouncement(recall);
    setAnnouncement((current) => (current.replace(/\u00a0$/, '') === said ? `${said}\u00a0` : said));
    requestAnimationFrame(() => el?.setSelectionRange(recall.caret, recall.caret));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!event.nativeEvent.isComposing && props.onKeyFirst?.(event)) {
      event.preventDefault();
      return;
    }
    // Backspace right after a tag takes the whole tag out, and what it added with it (the project, the chip).
    const box = event.currentTarget;
    const pill = event.key === 'Backspace' && !event.altKey && !modKey(event) && box.selectionStart === box.selectionEnd ? tagTokens.find((token) => tagBeforeCaret(text, box.selectionStart, token)) : undefined;
    if (pill) {
      event.preventDefault();
      removePill(pill);
      return;
    }
    if (isContextMenuKey(event)) {
      event.preventDefault();
      setMenuAt(contextMenuPoint(null, event.currentTarget.getBoundingClientRect(), window.innerHeight));
      return;
    }
    // Tab takes a mod's suggestion, or Claude Code's suggested reply, into the empty box.
    if (suggestion && event.key === 'Tab' && !event.shiftKey && !text) {
      event.preventDefault();
      setText(suggestion);
      setSuggestion(null);
      return;
    }
    if (reply && matches(event.nativeEvent, 'composer.take-reply')) {
      event.preventDefault();
      setText(reply);
      requestAnimationFrame(() => ref.current?.setSelectionRange(reply.length, reply.length));
      return;
    }
    if (event.nativeEvent.isComposing) return;
    const el = event.currentTarget;
    // Backspace right after the token takes it out: the box is a normal message again.
    if (sideKey(event, { token: sideToken, selectionStart: el.selectionStart, selectionEnd: el.selectionEnd, sends: false }) === 'untoken') {
      event.preventDefault();
      setSideToken(false);
      return;
    }
    const route = routeArrow(
      { key: event.key, shiftKey: event.shiftKey, altKey: event.altKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, isComposing: event.nativeEvent.isComposing },
      palette && palette.items.length ? { active: palette.active, count: palette.items.length } : null,
      (direction) => (direction === 'older' ? onFirstLine : onLastLine)(el.value, el.selectionStart, el.selectionEnd, textareaRows(el)),
    );
    if (route?.kind === 'palette') {
      event.preventDefault();
      setPalette({ ...palette!, active: route.active });
      requestAnimationFrame(() => document.getElementById(`${ids}-option-${route.active}`)?.scrollIntoView({ block: 'nearest' }));
      return;
    }
    if (route?.kind === 'history' && route.direction === 'older' && el.value === '' && attachments.length === 0 && !history.current!.browsing && props.onRecallQueued?.()) {
      event.preventDefault();
      return;
    }
    if (route?.kind === 'history') {
      const caret = history.current!.caretFirst(route.direction, el.value, el.selectionStart);
      if (caret !== null) {
        event.preventDefault();
        el.setSelectionRange(caret, caret);
        return;
      }
      const recall = history.current!.recall(route.direction, el.value, el.selectionStart, chips.filter((chip) => chipTagsInText.some((tag) => tag.id === chip.id)));
      // At the oldest message ↑ does nothing; with no history at all it moves the caret as usual.
      if (recall || history.current!.browsing) event.preventDefault();
      if (recall) applyRecall(recall);
      return;
    }
    if (palette) {
      // ⌥↩ on an issue or pull request: New session from it, rather than a chip here.
      const row = palette.items[palette.active];
      if (row?.github && matches(event.nativeEvent, 'composer.github-new-session')) {
        event.preventDefault();
        newSessionFrom(row.github);
        return;
      }
      // ⌃⇥ moves to another session; it never picks a command.
      if (row && (event.key === 'Enter' || (event.key === 'Tab' && !event.ctrlKey))) {
        event.preventDefault();
        choose(row);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        // Esc on the # list keeps what you typed as text: the list stays closed for this word.
        if (palette.kind === 'issue') githubDismissed.current = palette.start;
        closePalette();
        return;
      }
    }
    if (event.key === 'Escape' && history.current!.browsing) {
      // Browsing earlier messages, Esc puts your draft back; only after that does it stop Claude.
      const recall = history.current!.escape(el.value);
      if (recall) {
        event.preventDefault();
        applyRecall(recall);
        return;
      }
    }
    // Something else (leaving Reply) takes Escape first; it only stops Claude when nothing did.
    if (event.key === 'Escape' && props.onEscape?.()) {
      event.preventDefault();
      return;
    }
    // ⇧↵ on a list item starts the next one; ` on a selection wraps it as code.
    if (editKey(event, setText)) return;
    const other = props.others?.find((o) => matches(event.nativeEvent, o.shortcut));
    const send = other ? null : submitKey(event.nativeEvent, props.secondary?.shortcut);
    if (sideKey(event, { token: sideToken, selectionStart: el.selectionStart, selectionEnd: el.selectionEnd, sends: !!(other || send) }) === 'ask') {
      // Every way of sending asks instead: a question about the session never queues, steers or stops Claude.
      event.preventDefault();
      void ask();
    } else if (other) {
      event.preventDefault();
      void submit(false, (value, sent, parts) => other.onSubmit(value, sent, parts), !!props.running && !!other.steers);
    } else if (matches(event.nativeEvent, 'composer.add-context') && addContext) {
      event.preventDefault();
      openPicker();
    } else if (canShoot && matches(event.nativeEvent, 'composer.screenshot')) {
      event.preventDefault();
      void screenshot();
    } else if (send) {
      event.preventDefault();
      void (send === 'secondary' ? submitSecondary() : submit());
    } else if (matches(event.nativeEvent, 'claude.stop') && props.running) {
      // With a dialog, menu or popover open, Escape closes that; it must never also stop Claude.
      if (document.querySelector(OVERLAY_SELECTOR)) return;
      event.preventDefault();
      escapeStop.press();
    // Ctrl+Alt+B is AltGr+B on a Windows layout that types a character there (`{` on Czech, Slovak, Hungarian, Croatian).
    } else if (matches(event.nativeEvent, 'claude.background') && props.running && props.onBackground && !event.nativeEvent.getModifierState('AltGraph')) {
      event.preventDefault();
      props.onBackground();
    } else if (matches(event.nativeEvent, 'mode.cycle') && props.onCycleMode) {
      event.preventDefault();
      props.onCycleMode();
    }
  };

  const disabled = !!props.disabledReason;
  /** The box's type and padding, which the coloured copy of the text under it shares, and the sizes only the box has. */
  const boxType = props.large && !fillState ? 'px-1 pt-1 text-title font-normal leading-relaxed' : 'px-1 text-body leading-relaxed';
  const boxSize = props.large && !fillState ? LARGE_BOX : 'max-h-[10lh] min-h-[3lh]';
  const submitSecondary = () => (props.secondary ? submit(false, (value, sent, parts) => props.secondary!.onSubmit(value, sent, parts), false) : Promise.resolve());
  const submitOther = (shortcut: ShortcutId) => {
    const other = props.others?.find((o) => o.shortcut === shortcut);
    return other ? submit(false, (value, sent, parts) => other.onSubmit(value, sent, parts), !!props.running && !!other.steers) : Promise.resolve();
  };
  /** The @ button: an `@` at the caret (after a space, in the middle of a word) opens the list of files and sessions, as typing it does. */
  const mention = () => {
    const el = ref.current;
    if (!el || el.disabled) return;
    const before = el.value.slice(0, el.selectionStart);
    const pad = before && !/\s$/.test(before) ? ' ' : '';
    const value = `${before}${pad}@${el.value.slice(el.selectionEnd)}`;
    const caret = before.length + pad.length + 1;
    setText(value);
    el.focus();
    requestAnimationFrame(() => {
      el.setSelectionRange(caret, caret);
      updatePalette(value, caret);
    });
  };
  /** Take a screenshot: Seshboard steps aside, the area picker opens, and the picture is attached here. */
  const screenshot = async () => {
    if (!canShoot || shooting || disabled) return;
    setShooting(true);
    setNotice(null);
    try {
      const outcome = screenshotOutcome(await window.seshboard?.takeScreenshot());
      if (outcome.image) {
        const { next, notice: left } = mergeAttachments(attachments, [outcome.image], 1);
        setAttachments(next);
        setNotice(left ?? outcome.notice);
      } else setNotice(outcome.notice);
      ref.current?.focus();
    } finally {
      setShooting(false);
    }
  };
  const hasText = !!text.trim() || chips.length > 0 || !!fillState;
  const hasMessage = hasText || attachments.length > 0;
  /** The attach buttons as one menu, for a box too narrow to show them in a row. */
  const attachMenu = useMenu();
  const attachMoreRef = useRef<HTMLButtonElement>(null);
  const attachEntries = (): MenuEntry[] => {
    // The menu hands focus back to "+" as it closes; what was picked runs after that, so it can move focus on.
    const run = (command: () => void) => () => setTimeout(command, 0);
    return [
      { label: 'Attach images', icon: <ImagePlus size={13} />, disabled, onSelect: run(() => fileRef.current?.click()), data: { 'data-attach-menu-images': true } },
      ...(canShoot ? [{ label: 'Take a screenshot', icon: <Camera size={13} />, hint: formatKeys(keysFor('composer.screenshot')), disabled: disabled || shooting, onSelect: run(() => void screenshot()), data: { 'data-attach-menu-screenshot': true } }] : []),
      ...(addContext ? [{ label: 'Add context', icon: <Paperclip size={13} />, hint: formatKeys(keysFor('composer.add-context')), disabled: disabled || !cwd, onSelect: run(openPicker), data: { 'data-attach-menu-context': true } }] : []),
      ...(cwd ? [{ label: props.links ? 'Mention a file or session' : 'Mention a file', icon: <AtSign size={13} />, hint: '@', disabled: disabled || sideToken, onSelect: run(mention), data: { 'data-attach-menu-mention': true } }] : []),
    ];
  };
  const attach = (
    <>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        multiple
        hidden
        data-attach-input
        onChange={(e) => {
          void addFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      {/* In a very narrow box these fold into the "+" after them (footerFit.ts). */}
      <span className={ATTACH_INLINE}>
      <Button
        variant="quiet"
        size="sm"
        iconOnly
        icon={<ImagePlus size={15} />}
        onClick={() => fileRef.current?.click()}
        disabled={disabled}
        data-tooltip="Attach images (or paste / drop them). Dropped files and folders are added as context."
        aria-label="Attach images"
        data-attach
      />
      {canShoot && (
        <Button
          variant="quiet"
          size="sm"
          iconOnly
          icon={<Camera size={15} />}
          onClick={() => void screenshot()}
          disabled={disabled || shooting}
          shortcut="composer.screenshot"
          aria-label={shooting ? 'Taking a screenshot…' : 'Take a screenshot'}
          aria-busy={shooting}
          data-screenshot
        />
      )}
      {addContext && (
        <Button
          variant="quiet"
          size="sm"
          iconOnly
          icon={<Paperclip size={14} />}
          onClick={openPicker}
          disabled={disabled || !cwd}
          shortcut="composer.add-context"
          aria-label="Add context"
          data-add-context
        />
      )}
      {cwd && (
        <Button
          variant="quiet"
          size="sm"
          iconOnly
          icon={<AtSign size={14} />}
          onClick={mention}
          disabled={disabled || sideToken}
          data-tooltip={props.links ? 'Mention a file or session (@)' : 'Mention a file (@)'}
          aria-label={props.links ? 'Mention a file or session' : 'Mention a file'}
          data-mention
        />
      )}
      </span>
      <span className={ATTACH_FOLDED}>
        <Button
          ref={attachMoreRef}
          variant="quiet"
          size="sm"
          iconOnly
          icon={<Plus size={15} />}
          aria-label="Add images, context or a mention"
          aria-haspopup="menu"
          aria-expanded={!!attachMenu.at}
          onClick={() => (attachMenu.at ? attachMenu.close() : attachMenu.openAbove(attachMoreRef.current!))}
          disabled={disabled}
          data-attach-more
        />
      </span>
      {attachMenu.at && <Menu x={attachMenu.at.x} y={attachMenu.at.y} above width={240} label="Add to the message" anchor={attachMoreRef} onClose={attachMenu.close} entries={attachEntries()} />}
    </>
  );

  return (
    <div
      ref={rootRef}
      className={`@container/box relative ${props.large ? 'flex min-h-0 flex-col' : ''}`}
      data-composer-root
      onFocusCapture={() => {
        if (draftKey !== undefined) useComposerTargets.getState().register({ key: draftKey, cwd });
        if (promptsFor?.root && useSavedPromptsStore.getState().lastRoot !== promptsFor.root) useSavedPromptsStore.setState({ lastRoot: promptsFor.root });
      }}
    >
      <DropOverlay drop={drop} />
      {/* Minimal mode: usage and context only once they pass 80%, as one line above the box. */}
      {minimal && props.alert && (
        <p className="mx-4 mb-1 truncate text-meta text-caution" role="status" data-composer-alert>
          {props.alert}
        </p>
      )}
      {palette?.kind === 'issue' &&
        palette.github &&
        (palette.github.hint ? (
          <GithubHint className={`absolute right-0 left-0 z-10 ${paletteSide}`} />
        ) : (
          <GithubList
            id={`${ids}-palette`}
            optionId={(i) => `${ids}-option-${i}`}
            rows={palette.items.flatMap((item) => (item.github ? [item.github] : []))}
            active={palette.active}
            repo={palette.github.repo}
            loading={palette.github.loading}
            notice={palette.github.notice}
            empty={palette.github.empty}
            onPick={(i, newSession) => {
              const row = palette.items[i];
              if (!row?.github) return;
              if (newSession) newSessionFrom(row.github);
              else choose(row);
            }}
            onRefresh={() => {
              if (!githubRoot) return;
              forgetGithub(githubRoot);
              const el = ref.current;
              const token = el ? tokenAtCaret(el.value, el.selectionStart) : null;
              if (token?.kind === 'issue') openGithub(token.start, token.query, ++searchSeq.current, true);
            }}
            className={`absolute right-0 left-0 z-10 ${paletteSide}`}
            style={room ? { maxHeight: room.height } : undefined}
          />
        ))}
      {palette && palette.kind !== 'issue' && (
        // Focus stays in the message box (aria-activedescendant points at the highlighted option), so the
        // options are plain list items rather than buttons that Tab could land on.
        <ul
          ref={listRef}
          id={`${ids}-palette`}
          className={`absolute right-0 left-0 z-10 max-h-72 overflow-y-auto rounded-lg border overlay ${paletteSide}`}
          style={room ? { maxHeight: room.height } : undefined}
          role="listbox"
          aria-label={palette.kind === 'slash' ? (palette.items[0]?.prompt ? 'Saved prompts and commands' : 'Commands') : palette.items[0]?.project ? 'Projects, sessions and files' : palette.items[0]?.session ? 'Sessions and files' : 'Files'}
          data-palette
        >
          {palette.items.map((item, i) => {
            // With saved prompts in the list, each group gets its heading.
            const heading =
              palette.kind === 'slash'
                ? palette.items[0]?.prompt
                  ? i === 0
                    ? 'Saved prompts'
                    : !item.prompt && palette.items[i - 1]?.prompt
                      ? 'Commands'
                      : null
                  : null
                : palette.items[0]?.session || palette.items[0]?.project
                  ? i === 0 || atGroup(palette.items[i - 1]!) !== atGroup(item)
                    ? atGroup(item)
                    : null
                  : null;
            return (
              <Fragment key={item.value}>
                {heading && (
                  <li role="presentation" className="px-3 pt-2 pb-1 text-meta font-semibold tracking-wide text-faint uppercase" data-palette-heading>
                    {heading}
                  </li>
                )}
                <li
                  id={`${ids}-option-${i}`}
                  role="option"
                  aria-selected={i === palette.active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(item);
                  }}
                  className={`flex w-full cursor-default items-baseline gap-3 px-3 py-1.5 text-left hover:bg-accent/10 ${i === palette.active ? 'bg-accent/15' : ''}`}
                  data-saved-prompt-option={item.prompt ? item.prompt.id : undefined}
                  data-built-in-prompt={item.builtIn ? item.builtIn.id : undefined}
                  data-link-option={item.session ? item.session.id : undefined}
                  data-project-tag-option={item.project ? item.project.root : undefined}
                  data-companion-option={item.companion ? item.companion.name : undefined}
                  data-companion-option-computer={item.companion?.computer ? item.companion.computer.name : undefined}
                  data-companion-option-offline={item.companion?.offline || undefined}
                  aria-disabled={item.companion?.unavailable ? true : undefined}
                >
                  {item.companion ? (
                    <CompanionOption pick={item.companion} detail={item.detail} />
                  ) : item.project ? (
                    <ProjectTagOption project={item.project} />
                  ) : item.session ? (
                    <LinkOption session={item.session} />
                  ) : item.prompt ? (
                    <>
                      <PromptIcon size={12} aria-hidden className="shrink-0 self-center text-muted" />
                      <span className="shrink-0 text-ui font-semibold text-text">{item.label}</span>
                      <span className="min-w-0 flex-1 truncate text-meta text-muted">{item.detail}</span>
                      <ScopeTag scope={item.prompt.scope} projectName={projectName} className="self-center" />
                    </>
                  ) : (
                    <>
                      <span className="shrink-0 font-mono text-ui">{item.label}</span>
                      <span className="min-w-0 truncate text-meta text-muted">{item.detail}</span>
                    </>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ul>
      )}

      {/* Disabled dims the text, not the card: the chips' menus open from inside it and must stay readable. */}
      <div
        ref={cardRef}
        onAnimationEnd={(e) => e.animationName === 'composer-flash' && e.currentTarget.classList.remove('composer-flash')}
        className={`relative z-[1] ${props.large ? 'flex min-h-0 flex-col' : ''} rounded-[18px] border bg-card px-3 pt-3 pb-2 shadow-md transition-colors ${sideToken ? 'border-link' : props.restored ? 'border-edge' : 'border-border'} ${disabled || sideToken ? '' : 'focus-within:border-accent-ink/60'}`}
        style={props.frameColor && !sideToken ? { borderColor: props.frameColor } : undefined}
        data-side-question={sideToken || undefined}
        data-composer-card
      >
        {props.top}
        {fillState && (
          <>
            <PromptFiller
              ref={fillerRef}
              state={fillState}
              onChange={setFill}
              projectName={projectName}
              root={promptsFor?.root ?? null}
              cwd={cwd}
              disabled={disabled}
              onClear={clearFill}
              onSend={() => void submit()}
              onLeave={() => ref.current?.focus()}
            />
            <div aria-hidden className="my-2 border-t border-dashed border-edge" />
          </>
        )}
        <ContextTray
          chips={trayChips}
          cwd={cwd}
          className="mb-2"
          onRemove={(id) => {
            if (draftKey === undefined) setLocalChips((current) => current.filter((chip) => chip.id !== id));
            else useDrafts.getState().removeContext(draftKey, [id]);
            ref.current?.focus();
          }}
          onEditText={editChipText}
        />
        {pasteChip && (
          <PastedTextDialog
            inline
            label={pasteChip.label}
            text={pasteChip.text}
            onSave={(value) => {
              // Saved empty, the chip goes, and its tag with it.
              if (!value.trim()) removePill(padTag(`@${pasteChip.label}`));
              else editChipText(pasteChip.id, value);
            }}
            onRemove={() => {
              setPasteOpen(null);
              removePill(padTag(`@${pasteChip.label}`));
            }}
            onClose={() => {
              setPasteOpen(null);
              ref.current?.focus();
            }}
          />
        )}
        {reply && (
          <div className="mb-2 flex min-w-0 items-center gap-1.5" data-quick-reply-row>
            <Button
              size="sm"
              icon={<CornerDownLeft size={12} aria-hidden />}
              disabled={sending}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void sendReply(reply)}
              aria-label={`Send suggested reply: ${reply}`}
              data-tooltip={`Send "${reply}". ${formatKeys(keysFor('composer.take-reply'))} puts it in the box.`}
              className="min-w-0 max-w-full"
              data-quick-reply
            >
              <span className="truncate">{quickReplyLabel(reply)}</span>
            </Button>
          </div>
        )}
        {pasteOffer && (
          <div className="mb-2 flex items-center gap-1.5 text-meta text-muted" data-github-paste-offer>
            <Button size="sm" icon={<GithubStateIcon type={pasteOffer.type} state="open" size={12} />} onMouseDown={(e) => e.preventDefault()} onClick={() => void attachPasted()} data-github-paste-attach>
              Attach #{pasteOffer.number}
            </Button>
            <span className="min-w-0 truncate">Claude gets its title, labels and text. Or keep the link as text.</span>
            <Button variant="quiet" size="sm" onMouseDown={(e) => e.preventDefault()} onClick={() => setPasteOffer(null)} className="ml-auto shrink-0">
              Keep as text
            </Button>
          </div>
        )}
        <AttachmentThumbs
          attachments={attachments}
          className="mb-2"
          onRemove={(i) => {
            setAttachments((current) => current.filter((_, j) => j !== i));
            ref.current?.focus();
          }}
        />
        {/* At least three lines; grows with the content up to ten (New session's: up to the room its column has), then scrolls. CSS sizes it: collapsing it to measure scrollHeight
            made the conversation above taller for a moment, and the browser clamped its scroll position. */}
        <div className={`relative flex gap-2 ${props.large ? 'min-h-0 flex-col' : 'items-start'}`}>
          {fillState && !text && !props.disabledReason && (
            <span className="pointer-events-none absolute top-0 left-0 text-body leading-relaxed text-muted" aria-hidden data-context-placeholder>
              Add more context… <span className="text-faint">(optional, sent after the prompt)</span>
            </span>
          )}
          {sideToken && (
            <span className="mt-px inline-flex shrink-0 items-center gap-1 rounded-md bg-link/12 px-1.5 py-0.5 font-mono text-ui text-link" data-btw-token data-tooltip="Ask about this session: not added to the conversation. Backspace takes it out.">
              <MessageCircleQuestion size={12} aria-hidden />
              {SIDE_TOKEN}
            </span>
          )}
          {/* The wrapper holds the box's place in the row, so the coloured copy of the text can sit over exactly the box. */}
          <div
            ref={tagWrap}
            className={`relative min-w-0 ${props.large ? 'flex min-h-0 flex-[0_1_auto] flex-col' : 'flex-1'}`}
            onMouseMove={tagTokens.length ? trackTagHover : undefined}
            onMouseLeave={tagTokens.length ? () => setTagX(null) : undefined}
          >
          {tagX && tagTokens.includes(tagX.token) && (
            // Over the pill's corner: a pill can't make room for it without moving every letter after it.
            <button
              type="button"
              tabIndex={-1}
              aria-label={`Remove ${stripTagPads(tagX.token)}`}
              data-tooltip={`Remove ${stripTagPads(tagX.token)}`}
              data-tag-remove
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => removePill(tagX.token)}
              className="absolute z-10 grid size-4 place-items-center rounded-full bg-card text-muted shadow-sm ring-1 ring-edge hover:text-text"
              style={{ left: tagX.left, top: tagX.top }}
            >
              <X size={10} aria-hidden />
            </button>
          )}
          {marked && <UltrathinkMirror text={text} parts={marks} textarea={ref} className={boxType} disabled={disabled} tagLooks={tagLooks} />}
          <textarea
            data-composer
            data-history={props.history?.length ?? 0}
            ref={ref}
            value={text}
            rows={1}
            disabled={disabled}
            // Under a saved prompt the placeholder is drawn over the box, in two shades.
            placeholder={props.disabledReason ?? (sideToken ? 'Ask about this session' : fillState ? undefined : (suggestion ?? reply ?? props.placeholder))}
            aria-label={sideToken ? 'Question about this session' : fillState ? 'More context, sent after the prompt' : 'Message to Claude'}
            aria-describedby={`${ids}-hint`}
            aria-keyshortcuts={props.running && props.onInterrupt ? ariaShortcut('escape') : undefined}
            // While the / or @ list is open, ↑ ↓ move through it without leaving the box.
            aria-autocomplete="list"
            aria-controls={palette && !palette.github?.hint ? `${ids}-palette` : undefined}
            aria-activedescendant={palette?.items.length ? `${ids}-option-${palette.active}` : undefined}
            spellCheck
            onChange={(e) => {
              const el = e.target;
              // `/btw ` typed at the start becomes the token.
              const split = side && !sideToken ? splitSideToken(el.value) : null;
              if (split?.token) {
                const caret = Math.max(0, el.selectionStart - SIDE_TOKEN.length - 1);
                setSideToken(true);
                setText(split.question);
                updatePalette(split.question, caret, true);
                requestAnimationFrame(() => el.setSelectionRange(caret, caret));
                return;
              }
              setText(el.value);
              updatePalette(el.value, el.selectionStart);
              // After the box has grown (or not, at its full height): before the next paint, so nothing jumps.
              requestAnimationFrame(() => revealCaret(el));
            }}
            onKeyDown={onKeyDown}
            {...deadKeyWrap(setText)}
            onPaste={onPaste}
            onDrop={onDrop}
            onDragStart={() => (ownDrag.current = true)}
            onDragEnd={() => (ownDrag.current = false)}
            onClick={chipTagsInText.length ? openPastePill : undefined}
            onContextMenu={(e) => {
              e.preventDefault();
              const pointer = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : null;
              setMenuAt(contextMenuPoint(pointer, e.currentTarget.getBoundingClientRect(), window.innerHeight));
            }}
            onBlur={() => {
              // A search still on its way must not reopen the list after focus left; the open list waits a moment so a click on it lands.
              ++searchSeq.current;
              // Focus back in the box by then: this list is one typed since, and closing it would let Return send the text.
              setTimeout(() => {
                if (document.hasFocus() && document.activeElement === ref.current) return;
                setPalette(null);
              }, 100);
            }}
            className={`relative block field-sizing-content w-full min-w-0 resize-none bg-transparent outline-none placeholder:text-faint disabled:opacity-60 ${props.large ? 'flex-[0_1_auto]' : ''} ${marked ? 'text-transparent caret-text selection:bg-accent/35' : 'text-text'} ${boxType} ${boxSize}`}
          />
          </div>
        </div>
        {menuAt && <Menu x={menuAt.x} y={menuAt.y} above={menuAt.above} width={180} label="Message" onClose={() => setMenuAt(null)} entries={textMenu()} />}
        {notice && (
          <p role="alert" className="mt-1 truncate px-1 text-meta text-error" data-tooltip={notice}>
            {notice}
          </p>
        )}
        {refused && <BlockedError reason={refused} again="Send again" onAgain={() => void submitRef.current()} onDismiss={() => setRefused(null)} className="mt-1.5" />}
        {props.above}
        {/* The box's own row: what goes into the message on the left, what sends or asks it on the right. How it runs is on the tray. */}
        <div className="mt-1.5 flex items-center gap-x-2" data-composer-footer>
          <span className="sr-only" role="status" aria-live="polite" data-history-announcer>
            {announcement}
          </span>
          <div className="-ml-1 flex shrink-0 items-center gap-0.5" data-composer-footer-start>
            {attach}
          </div>
          {/* The keys are read out with the message box; on screen the placeholder carries the hint. */}
          <span id={`${ids}-hint`} className="sr-only">
            {sideToken ? 'Enter asks about this session. The answer is not added to the conversation. Backspace at the start goes back to a message.' : props.running ? `${escapeStop.twice ? 'Esc twice stops' : 'Esc stops'} ${props.agent ?? 'Claude'}.${props.runningHint ? ` ${props.runningHint}` : props.secondary ? ` ${formatKeys(keysFor(props.secondary.shortcut))} sends now.` : ''}` : `/ for commands, @ for files${githubRoot ? ', # for issues' : ''}${props.onCycleMode ? ', ⇧Tab to change mode' : ''}.`}
          </span>
          <div className="ml-auto flex min-w-0 items-center gap-1.5" data-composer-footer-end>
            {/* Said when it changes; empty (but there) once every required blank is filled. */}
            <span role="status" aria-live="polite" className={`min-w-0 truncate text-meta text-caution ${left.length ? '' : 'sr-only'}`} data-blanks-left={left.length || undefined}>
              {left.length ? blanksLeftText(left.length) : ''}
            </span>
            <EscapeStopHint armed={escapeStop.armed} agent={props.agent} />
            {props.status}
            {/* Minimal mode: the chips as one quiet line; a click opens them as they are, in a popover over the box. */}
            {minimal && (props.controls || props.info || props.meter || props.tools) && (
              <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={chipsOpen}
                aria-label={`Options for the next message: ${chipSummary || 'model, mode and profile'}`}
                onClick={() => setChipsOpen((open) => !open)}
                className={`min-w-0 max-w-64 truncate rounded-md px-1.5 py-0.5 text-meta hover:bg-border/50 hover:text-text ${chipsOpen ? 'bg-border/50 text-text' : 'text-muted'}`}
                data-composer-summary
              >
                {chipSummary || 'Options'}
              </button>
            )}
            {props.dropHint && !text && attachments.length === 0 && !disabled && <span className="text-meta text-muted @max-[860px]:hidden">Paste or drop images and files</span>}
            {side && (
              <span className="relative flex shrink-0">
                <Button
                  variant="side"
                  size="lg"
                  selected={side.open}
                  aria-pressed={side.open}
                  icon={<MessageCircleQuestion size={14} aria-hidden />}
                  onClick={() => void ask()}
                  disabled={disabled || sending}
                  data-tooltip="Ask about this session. Not added to the conversation."
                  data-ask-button={side.open ? 'open' : ''}
                >
                  {/* Under 600px only the icon shows; the word stays for screen readers, the tooltip says the rest. */}
                  <span className="@max-[600px]/box:sr-only">Ask</span>
                </Button>
                {side.ready && !side.open && <span className="pointer-events-none absolute -top-1 -right-1 size-2 rounded-full bg-link ring-2 ring-card" data-ask-ready aria-hidden />}
                {side.ready && !side.open && <span className="sr-only">An answer is ready</span>}
              </span>
            )}
            {sideToken ? null : (
              <>
                {props.running && props.onInterrupt && (
                  <Button variant="danger" size="lg" icon={<span className="size-2 rounded-[2px] bg-current" aria-hidden />} onClick={props.onInterrupt} data-tooltip={`Stop ${props.agent ?? 'Claude'} (${formatKeys(keysFor('claude.stop'))}${escapeStop.twice ? ' twice' : ''})`} data-composer-stop className="shrink-0">
                    {/* In a narrow box only the square shows; the word stays for screen readers, the tooltip says the rest. */}
                    <span className={FOOTER_WORD}>Stop</span>
                  </Button>
                )}
                {props.submitControl ? (
                  props.submitControl({
                    blocked: props.disabledReason ?? (left.length ? `Fill in the prompt first: ${blanksLeftText(left.length)}` : null),
                    sending,
                    hasMessage,
                    hasText,
                    submit: () => void submit(),
                    submitSecondary: () => void submitSecondary(),
                    submitOther: (shortcut) => void submitOther(shortcut),
                    submitWith: (send) => void submit(false, send),
                  })
                ) : (
                  // A disabled button gets no hover, so the reason it's unavailable sits on this wrapper.
                  <span className="flex shrink-0" data-tooltip={!sending ? (props.disabledReason ?? (left.length ? `Fill in the prompt first: ${blanksLeftText(left.length)}` : !hasMessage ? 'Type a message first' : undefined)) : undefined}>
                    <Button
                      variant="primary"
                      size="lg"
                      kbd={props.submitHint && !sending ? props.submitHint : undefined}
                      // In a narrow box only the icon shows: a paper plane, or Queue's own while Claude works.
                      icon={<span className={FOOTER_WORD_ICON}>{props.running && !props.submitLabel ? <ListEnd size={14} /> : <Send size={14} />}</span>}
                      data-tooltip={sending ? 'Sending…' : (props.submitLabel ?? (props.running ? 'Queue' : 'Send'))}
                      data-composer-submit
                      onClick={() => void submit()}
                      disabled={disabled || sending || !hasMessage || left.length > 0}
                      className={`disabled:pointer-events-none ${minimal ? 'rounded-full!' : ''}`}
                    >
                      <span className={FOOTER_WORD}>{sending ? 'Sending…' : (props.submitLabel ?? (props.running ? 'Queue' : 'Send'))}</span>
                    </Button>
                  </span>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      {(props.controls || props.info || props.meter || props.tools) && (
        <ComposerTray controls={props.controls} tools={props.tools} info={props.info} usage={props.usage} meter={props.meter} minimal={minimal ? { open: chipsOpen, onSummary: setChipSummary, onClose: closeChips } : undefined} />
      )}
    </div>
  );
});

/** The heading of an `@` list row's group: projects, then sessions, then files. */
const atGroup = (item: PaletteItem) => (item.companion ? 'Companions' : item.project ? 'Projects' : item.session ? 'Sessions' : 'Files');

/**
 * A companion in the `@` list: its face and name, then for one on another computer its computer ("on involv-elio",
 * the monitor chip), dimmed with "offline" while that computer is away. Twins say where each is.
 */
function CompanionOption({ pick, detail }: { pick: CompanionPick; detail: string }) {
  const look = pick.look ?? { name: pick.name, appearance: 'initial' as const, body: 'blob' as const, color: 'violet' as const };
  return (
    <span className={`flex min-w-0 flex-1 items-center gap-2 ${pick.offline ? 'opacity-60' : ''}`}>
      <CompanionAvatar companion={look} state="default" size={16} labelled={false} />
      <span className="shrink-0 text-ui font-semibold text-text">{pick.name}</span>
      {pick.computer ? (
        <ComputerChip name={pick.computer.name} computerId={pick.computer.id} offline={pick.offline} size="row">
          {pick.offline ? `on ${pick.computer.name}, offline` : `on ${pick.computer.name}`}
        </ComputerChip>
      ) : (
        pick.twin && <span className="shrink-0 text-meta text-muted">on this computer</span>
      )}
      <span className="min-w-0 truncate text-meta text-muted">{detail}</span>
    </span>
  );
}

/** A project in New session's `@` list: its icon, name and branch (or folder). */
function ProjectTagOption({ project }: { project: TagProject }) {
  const info = useProjects((s) => s.projects.get(project.root));
  return (
    <>
      <span className="shrink-0 self-center">
        <ProjectIcon project={info} root={project.root} size={14} />
      </span>
      <span className="min-w-0 shrink truncate text-ui font-semibold text-text">{project.name}</span>
      <span className="min-w-0 truncate font-mono text-meta text-muted">{project.detail}</span>
    </>
  );
}

/** A session in the `@` list: its status dot, title, branch and how long ago it was active. */
function LinkOption({ session }: { session: SessionSummary }) {
  const host = useHosts((s) => s.hosts.get(session.id));
  const live = useSessions((s) => s.live.get(session.id));
  const state = host && host.state !== 'closed' && host.state !== 'error' ? host.state : live?.status;
  const dot = state === 'needs-you' ? 'bg-warn' : state === 'running' ? 'bg-accent-ink' : session.unread ? 'bg-unread' : 'bg-faint';
  const branch = branchOf(session);
  return (
    <>
      <span className={`size-1.5 shrink-0 self-center rounded-full ${dot}`} aria-hidden />
      <span className="min-w-0 shrink truncate text-ui font-semibold text-text">{session.title}</span>
      {branch && <span className="min-w-0 truncate font-mono text-meta text-muted">{branch}</span>}
      <span className="ml-auto shrink-0 text-meta text-faint">{shortAge(session.updatedAt)}</span>
    </>
  );
}
