import { useEffect } from 'react';
import { create } from 'zustand';
import type { BlockedReason, DeepLink } from '@seshboard/protocol/bridge';
import type { Contract, EventPayload } from '@seshboard/protocol/client';
import { openFavorite } from './browserViewStore.ts';
import { findCompanion, openCompanionTarget } from './openCompanionTarget.ts';
import { projectByName } from './projectList.ts';
import { useProjects } from './projectsStore.ts';
import { useSessions } from './sessionsStore.ts';
import { useWebPreview } from './webPreviewStore.ts';

export type NewSessionLink = Extract<DeepLink, { action: 'new-session' }> & { seq: number };

/** The quick questions folder, once the engine has said where it is (just after the window connects); null after a while without. */
function questionsFolder(): Promise<string | null> {
  const known = useProjects.getState().questionsDir;
  if (known) return Promise.resolve(known);
  return new Promise((resolve) => {
    const timer = setTimeout(() => done(null), 10_000);
    const unsubscribe = useProjects.subscribe((s) => s.questionsDir && done(s.questionsDir));
    function done(dir: string | null) {
      clearTimeout(timer);
      unsubscribe();
      resolve(dir);
    }
  });
}

/** Resolves once the project list has arrived (it loads just after the window connects), or after a while regardless. */
function projectsLoaded(): Promise<void> {
  if (useProjects.getState().loaded) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, 10_000);
    const unsubscribe = useProjects.subscribe((s) => s.loaded && done());
    function done() {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    }
  });
}

/** `seshboard://` links handed over by main (it has already validated them). */
interface LinksState {
  tabDraft: EventPayload<Contract, 'companion.tabDraft'>;
  /** A new-session link waiting for the New session view to take it. */
  newSession: NewSessionLink | null;
  /** Why the last link did nothing, shown briefly. */
  error: { message: string; seq: number; blocked?: BlockedReason; refused?: DeepLink } | null;
  seq: number;
  open(link: DeepLink, tabDraft?: LinksState['tabDraft']): Promise<void>;
  /** `fix`: a setting that stopped it, and the link to open once it is on. */
  fail(message: string, fix?: { blocked?: BlockedReason; refused?: DeepLink }): void;
  /** The New session view took the link; returns it. */
  take(): NewSessionLink | null;
  dismiss(): void;
}

export const useLinks = create<LinksState>()((set, get) => ({
  tabDraft: null,
  newSession: null,
  error: null,
  seq: 0,
  open: async (link, tabDraft = null) => {
    // A quick question runs in the scratch folder: the link names it as its folder.
    if (link.action === 'new-session' && link.question) {
      const dir = await questionsFolder();
      if (!dir) return get().fail("Couldn't find where quick questions run. Try again in a moment.");
      link = { ...link, cwd: dir };
    }
    // A project is looked up first: a name that isn't one of yours shows why and changes nothing.
    if (link.action === 'new-session' && link.project) {
      await projectsLoaded();
      const found = projectByName(useProjects.getState().projects, link.project);
      if (!found) return get().fail(`None of your projects is called "${link.project}". Add it in the Projects view, or use cwd in the link.`);
      link = { ...link, cwd: found.root, project: null };
    }
    const seq = get().seq + 1;
    if (link.action === 'session') {
      const { sessions, live, select } = useSessions.getState();
      if (!sessions.has(link.sessionId) && !live.has(link.sessionId)) return set({ seq, error: { message: `No session ${link.sessionId} on this Mac.`, seq } });
      set({ seq, error: null });
      select(link.sessionId);
      return;
    }
    // A companion: found by id or name (here first, then on a paired computer), and opened as its rail face opens it.
    if (link.action === 'companion') {
      set({ seq, error: null });
      const why = await openCompanionTarget(await findCompanion(link), link.message);
      if (why) get().fail(why);
      return;
    }
    // A web page (a browser picker such as LinkLane sent it): a tab in the Browser view, the one already on that
    // address if any, or with `session` a tab in that session's Browser panel. Main checked the browser is on.
    if (link.action === 'open') {
      set({ seq, error: null });
      if (!link.sessionId) return openFavorite(link.url);
      const { sessions, live, select } = useSessions.getState();
      if (!sessions.has(link.sessionId) && !live.has(link.sessionId)) return set({ error: { message: `No session ${link.sessionId} on this Mac.`, seq } });
      select(link.sessionId);
      useWebPreview.getState().open(link.sessionId, link.url);
      return;
    }
    set({ seq, error: null, newSession: { ...link, seq }, tabDraft });
    useSessions.getState().openNewSession();
  },
  fail: (message, fix = {}) => set((s) => ({ seq: s.seq + 1, error: { message, seq: s.seq + 1, ...fix } })),
  take: () => {
    const link = get().newSession;
    if (link) set({ newSession: null });
    return link;
  },
  dismiss: () => set({ error: null }),
}));

/** Follows links opened while the app runs (and the one that launched it, which main kept until now). */
export function useLinksSync(): void {
  useEffect(
    () =>
      window.seshboard?.onDeepLink((message) => {
        if ('error' in message) useLinks.getState().fail(message.error, { blocked: message.blocked, refused: message.refused });
        else void useLinks.getState().open(message.link);
      }),
    [],
  );
}
