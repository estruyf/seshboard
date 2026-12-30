import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { ImageAttachment, PromptScope, SavedPrompt } from '@seshboard/protocol/client';
import type { NewSessionRequest, SessionRequest } from '../components/palette/commands.ts';
import type { Choices } from '../components/newSession/choices.ts';
import type { ProviderPicks } from '../components/newSession/useProviderStart.ts';
import { useSessions } from './sessionsStore.ts';

/** What the active session view tells the palette about its conversation: your prompts (to fork from or rewind to) and Claude's last reply. */
export interface SessionDigest {
  sessionId: string;
  /** Your top-level prompts, oldest first, with the message before each (forking there leaves the prompt out). */
  prompts: Array<{ uuid: string; text: string; at: number | null; before: string | null }>;
  /** The newest message (forking there copies the whole conversation). */
  lastUuid: string | null;
  lastReply: string | null;
}

/** What New session tells the palette, so its commands only show when they can do something. */
export interface NewSessionInfo {
  canWorktree: boolean;
  canSaveDefaults: boolean;
  /** There is a prompt and a folder: it can go to the queue. */
  canQueue: boolean;
  /** There is, but its buttons are off (its provider is still being asked, or isn't signed in): the queue and schedule commands wait too. */
  queueBlocked: boolean;
  /** The picked folder is a git checkout with a remote: it can fetch, and pull when behind. */
  canCatchUp: boolean;
  /** The picked folder (not a quick question's): New session from an issue or pull request works on it. */
  root?: string | null;
}

/** Dialogs a palette command opens after the palette has closed. `PaletteDialogs` renders them. */
export type PaletteDialog =
  | { kind: 'rename-session'; sessionId: string; title: string }
  | { kind: 'delete-session'; sessionId: string; title: string }
  | { kind: 'rename-project'; root: string }
  | { kind: 'clean-up-worktrees' }
  | { kind: 'revert-all'; cwd: string; paths: string[] }
  | { kind: 'transcript-diagnosis'; sessionId: string; title: string | null }
  | { kind: 'link-session'; sessionId: string }
  | { kind: 'share-memory'; root: string; memoryPath: string; name: string }
  | { kind: 'copy-section'; root: string; file: string }
  | { kind: 'memory-import'; source: { kind: 'export'; paths: string[] } | { kind: 'paste' } }
  | { kind: 'memory-copy-app' }
  | { kind: 'remember'; text: string; from: 'user' | 'claude'; sessionId: string | null; root: string | null }
  /** Rename tab… on a browser tab, from its menu, a double click or the palette. */
  | { kind: 'rename-tab'; tabId: string }
  /** Edit favourite… from a favourite's menu: its title and address. */
  | { kind: 'edit-favorite'; id: string }
  /** ⌘D or the star on a page: its bookmark, just added (or the one it had), to name, place or remove. */
  | { kind: 'bookmark'; tabId: string }
  /** Clear data for this site (`origin`, in the tab's browser profile) or, with null, all browsing data: asks first. */
  | { kind: 'clear-browser-data'; origin: string | null; profileId?: string | null }
  /** Reset profile… on a browser profile (null: the Default one): what to forget, ticked. */
  | { kind: 'reset-browser-profile'; profileId: string | null }
  /** Delete profile… on a browser profile: asks first. */
  | { kind: 'delete-browser-profile'; profileId: string }
  /** New session from an issue or pull request: the # list on its own, for `root`. */
  | { kind: 'github-start'; type: 'issue' | 'pr'; root: string }
  /**
   * The saved prompt editor: New prompt (`editing` null), Edit, or Save as prompt (`text` from a sent message, whose
   * links, branches and paths it offers as blanks). `root` is the project it was opened in (null: none), `scope` where
   * a new one goes.
   */
  | { kind: 'prompt-editor'; editing: SavedPrompt | null; text?: string; fromMessage?: boolean; root: string | null; scope?: PromptScope };

/** A prompt the palette moves into the full New session view (⌘E), with the choices made there. */
export interface NewSessionHandoff {
  root: string;
  prompt: string;
  attachments: ImageAttachment[];
  choices: Choices;
  worktree: boolean;
  profileId: string | null;
  /** What was picked in another provider's chips. */
  provider: ProviderPicks;
  nonce: number;
}

interface PaletteBusState {
  /** The active session view opens a dialog or menu it owns (`rewind` carries the message). */
  sessionRequest: { kind: SessionRequest | 'rewind'; arg?: string; nonce: number } | null;
  newSessionRequest: { kind: NewSessionRequest; nonce: number } | null;
  handoff: NewSessionHandoff | null;
  newSessionInfo: NewSessionInfo | null;
  digest: SessionDigest | null;
  dialog: PaletteDialog | null;
  requestSession(kind: SessionRequest | 'rewind', arg?: string): void;
  requestNewSession(kind: NewSessionRequest): void;
  handOff(handoff: Omit<NewSessionHandoff, 'nonce'>): void;
  /** New session takes the hand-off once. */
  takeHandoff(): NewSessionHandoff | null;
  /** Never null: only `closeDialog` closes one. */
  showDialog(dialog: PaletteDialog): void;
  /** Closes this dialog, not the one shown since: a slow save can end after you closed its dialog and opened another. */
  closeDialog(dialog: PaletteDialog): void;
}

let nonce = 0;

/** Requests from the command palette to the views that own what a command opens, and what those views publish back. */
export const usePaletteBus = create<PaletteBusState>()((set, get) => ({
  sessionRequest: null,
  newSessionRequest: null,
  handoff: null,
  newSessionInfo: null,
  digest: null,
  dialog: null,
  requestSession: (kind, arg) => set({ sessionRequest: { kind, arg, nonce: ++nonce } }),
  requestNewSession: (kind) => set({ newSessionRequest: { kind, nonce: ++nonce } }),
  handOff: (handoff) => set({ handoff: { ...handoff, nonce: ++nonce } }),
  takeHandoff: () => {
    const handoff = get().handoff;
    if (handoff) set({ handoff: null });
    return handoff;
  },
  showDialog: (dialog) => set({ dialog }),
  closeDialog: (dialog) => get().dialog === dialog && set({ dialog: null }),
}));

export type SessionRequestMessage = NonNullable<PaletteBusState['sessionRequest']>;

/**
 * Calls `handle` for each request the palette sends the session view, while `enabled` (the active pane,
 * with the session view on screen). Requests from before the caller mounted, or sent to the other pane, are passed over.
 */
export function useSessionRequests(enabled: boolean, handle: (request: SessionRequestMessage) => void): void {
  const request = usePaletteBus((s) => s.sessionRequest);
  const seen = useRef(usePaletteBus.getState().sessionRequest?.nonce ?? 0);
  const latest = useRef(handle);
  latest.current = handle;
  useEffect(() => {
    if (!request || request.nonce === seen.current) return;
    seen.current = request.nonce;
    if (enabled && useSessions.getState().view === 'session') latest.current(request);
  }, [request, enabled]);
}
