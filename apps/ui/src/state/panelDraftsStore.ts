import { create } from 'zustand';
import type { CommentTarget } from '../components/changes/diffComments.ts';

/**
 * The fields of the side panels that keep what you typed: besides the three, a new review comment on a file (by checkout
 * and path), a change to one (by its id) and a text field of a mod's drawing (by what says which field it is).
 */
export type PanelField = 'ask' | 'commit' | 'note' | `comment\n${string}` | `edit\n${string}` | `mod\n${string}`;

interface PanelDraft {
  text: string;
  /** The saved text it changes (a session's note): once that is another one, the draft no longer counts. */
  base: string | null;
  /** The lines a new review comment is on. */
  at?: CommentTarget;
  /** A mod's field: its mods started over since you typed, so they haven't heard it. */
  unheard?: boolean;
}

/**
 * What you typed in a side panel and didn't send or save yet, by session. It lives here rather than in the panel, so it
 * survives closing the panel, also with back and forward, and leaving the session. Until the window closes.
 */
interface PanelDraftsState {
  drafts: ReadonlyMap<string, PanelDraft>;
  write(sessionId: string, field: PanelField, text: string, base?: string | null, at?: CommentTarget): void;
  /** Let go: cancelled. */
  drop(sessionId: string, field: PanelField): void;
  /** What a field that starts from `base` shows. A draft of another base goes, so it can't come back later. */
  restore(sessionId: string, field: PanelField, base: string): string;
  /** `text` was sent or saved: it goes, unless you typed on meanwhile. */
  clear(sessionId: string, field: PanelField, text: string): void;
  /** A session's note was saved, here or from its row: a change to another note goes. */
  noteSaved(sessionId: string, note: string | null): void;
  /** A session's mods are attached anew, maybe in a new process: they are to hear their fields' drafts again. */
  modsAttached(sessionId: string): void;
  /** Whether a field's draft is still to be heard; true once, unless it is put back. */
  takeUnheard(sessionId: string, field: PanelField): boolean;
  /** The mod didn't take it: still to be heard. */
  putUnheard(sessionId: string, field: PanelField): void;
  /** A session went on under another id (/clear): its drafts go along, but not a change to its note, which stays behind. */
  moveSession(from: string, to: string): void;
}

const keyOf = (sessionId: string, field: PanelField) => `${sessionId}\0${field}`;

export const usePanelDrafts = create<PanelDraftsState>()((set) => {
  const put = (key: string, draft: PanelDraft | null) =>
    set((s) => {
      const drafts = new Map(s.drafts);
      if (draft) drafts.set(key, draft);
      else drafts.delete(key);
      return { drafts };
    });
  return {
    drafts: new Map(),
    write: (sessionId, field, text, base = null, at) => put(keyOf(sessionId, field), text === (base ?? '') ? null : { text, base, ...(at ? { at } : {}) }),
    drop: (sessionId, field) => put(keyOf(sessionId, field), null),
    restore: (sessionId, field, base): string => {
      const key = keyOf(sessionId, field);
      const draft: PanelDraft | undefined = usePanelDrafts.getState().drafts.get(key);
      if (draft && draft.base !== base) put(key, null);
      return draft?.base === base ? draft.text : base;
    },
    clear: (sessionId, field, text) => {
      const key = keyOf(sessionId, field);
      if (usePanelDrafts.getState().drafts.get(key)?.text === text) put(key, null);
    },
    modsAttached: (sessionId) => {
      const prefix = keyOf(sessionId, 'mod\n' as PanelField);
      for (const [key, draft] of usePanelDrafts.getState().drafts) if (key.startsWith(prefix)) put(key, { ...draft, unheard: true });
    },
    takeUnheard: (sessionId, field) => {
      const key = keyOf(sessionId, field);
      const draft = usePanelDrafts.getState().drafts.get(key);
      if (!draft?.unheard) return false;
      put(key, { ...draft, unheard: false });
      return true;
    },
    putUnheard: (sessionId, field) => {
      const key = keyOf(sessionId, field);
      const draft = usePanelDrafts.getState().drafts.get(key);
      if (draft) put(key, { ...draft, unheard: true });
    },
    noteSaved: (sessionId, note) => {
      const key = keyOf(sessionId, 'note');
      const draft = usePanelDrafts.getState().drafts.get(key);
      if (draft && draft.base !== note) put(key, null);
    },
    moveSession: (from, to) => {
      if (from === to) return;
      const prefix = keyOf(from, '' as PanelField);
      for (const [key, draft] of usePanelDrafts.getState().drafts) {
        if (!key.startsWith(prefix)) continue;
        const field = key.slice(prefix.length) as PanelField;
        if ((field === 'note' && draft.base !== null) || usePanelDrafts.getState().drafts.has(keyOf(to, field))) continue;
        put(keyOf(to, field), draft);
        put(keyOf(from, field), null);
      }
    },
  };
});

/** A new review comment you are writing on a file, with its lines. */
export const commentDraftField = (root: string, path: string): PanelField => `comment\n${root}\n${path}`;
/** A change to a review comment. */
export const editDraftField = (commentId: string): PanelField => `edit\n${commentId}`;

/** A text field of a mod's drawing, by what says which field it is. */
export const modDraftField = (component: string, instanceId: string, plugin: string, key: string, label: string | null, placeholder: string | null): PanelField =>
  `mod\n${JSON.stringify([component, instanceId, plugin, key, label, placeholder])}`;

/** What one mod's fields in a drawing have kept, as [field, text]. All bands share a drawing, so the mod counts. */
export function drawingDrafts(drafts: PanelDraftsState['drafts'], sessionId: string, component: string, instanceId: string, plugin: string): [PanelField, string][] {
  const mine = keyOf(sessionId, '' as PanelField);
  const prefix = keyOf(sessionId, `mod\n${JSON.stringify([component, instanceId, plugin]).slice(0, -1)},`);
  return [...drafts].filter(([key]) => key.startsWith(prefix)).map(([key, draft]) => [key.slice(mine.length) as PanelField, draft.text]);
}

/** A field's draft, as it is kept. */
export const keptDraft = (drafts: PanelDraftsState['drafts'], sessionId: string, field: PanelField) => drafts.get(keyOf(sessionId, field));

/**
 * The files of a checkout with a comment you were writing or changing, so Changes opens them again: the editor is in the
 * file's diff. `comments`: the session's review comments.
 */
export function draftPaths(drafts: PanelDraftsState['drafts'], sessionId: string, root: string, comments: readonly { id: string; root: string; path: string }[]): string[] {
  const prefix = keyOf(sessionId, commentDraftField(root, ''));
  const fresh = [...drafts.keys()].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
  return [...fresh, ...comments.filter((c) => c.root === root && drafts.has(keyOf(sessionId, editDraftField(c.id)))).map((c) => c.path)];
}

/** What a field shows: the draft, or the saved text it starts from. */
export function panelDraft(drafts: PanelDraftsState['drafts'], sessionId: string, field: PanelField, base: string | null = null): string {
  const draft = drafts.get(keyOf(sessionId, field));
  return draft && draft.base === base ? draft.text : (base ?? '');
}

/** A panel's field: its text, and what sets it. */
export function usePanelDraft(sessionId: string, field: PanelField, base: string | null = null): [string, (text: string) => void] {
  const text = usePanelDrafts((s) => panelDraft(s.drafts, sessionId, field, base));
  return [text, (next) => usePanelDrafts.getState().write(sessionId, field, next, base)];
}
