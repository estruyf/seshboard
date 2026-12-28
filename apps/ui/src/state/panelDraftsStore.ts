import { create } from 'zustand';

/** The fields of the side panels that keep what you typed. */
export type PanelField = 'ask' | 'commit' | 'note';

interface PanelDraft {
  text: string;
  /** The saved text it changes (a session's note): once that is another one, the draft no longer counts. */
  base: string | null;
}

/**
 * What you typed in a side panel and didn't send or save yet, by session. It lives here rather than in the panel, so it
 * survives closing the panel, also with back and forward, and leaving the session. Until the window closes.
 */
interface PanelDraftsState {
  drafts: ReadonlyMap<string, PanelDraft>;
  write(sessionId: string, field: PanelField, text: string, base?: string | null): void;
  /** `text` was sent or saved: it goes, unless you typed on meanwhile. */
  clear(sessionId: string, field: PanelField, text: string): void;
  /** A session's note was saved, here or from its row: a change to another note goes. */
  noteSaved(sessionId: string, note: string | null): void;
  /** A session went on under another id (/clear): its drafts go along, but not a change to its note, which stays behind. */
  moveSession(from: string, to: string): void;
}

const keyOf = (sessionId: string, field: PanelField) => `${field}:${sessionId}`;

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
    write: (sessionId, field, text, base = null) => put(keyOf(sessionId, field), text === (base ?? '') ? null : { text, base }),
    clear: (sessionId, field, text) => {
      const key = keyOf(sessionId, field);
      if (usePanelDrafts.getState().drafts.get(key)?.text === text) put(key, null);
    },
    noteSaved: (sessionId, note) => {
      const key = keyOf(sessionId, 'note');
      const draft = usePanelDrafts.getState().drafts.get(key);
      if (draft && draft.base !== note) put(key, null);
    },
    moveSession: (from, to) => {
      if (from === to) return;
      for (const field of ['ask', 'commit', 'note'] as const) {
        const draft = usePanelDrafts.getState().drafts.get(keyOf(from, field));
        if (!draft || draft.base !== null || usePanelDrafts.getState().drafts.has(keyOf(to, field))) continue;
        put(keyOf(to, field), draft);
        put(keyOf(from, field), null);
      }
    },
  };
});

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
