import type { SelectionOrigin } from '@seshboard/protocol/bridge';
import { MAX_CONTEXT_ITEMS } from '@seshboard/protocol/client';
import { create } from 'zustand';
import { chipsForText, sameItem } from '../components/composer/contextItems.ts';
import { selectionStart, type SelectionFacts, type SelectionStart } from '../components/newSession/fromSelection.ts';
import { isQuestionsFolder } from '../lib/questions.ts';
import { companionOfFolder } from './companions.ts';
import { newDraftKey } from './drafts.ts';
import { useDrafts } from './draftsStore.ts';
import { popoutSession, showInMain } from './popoutsStore.ts';
import { useProjects } from './projectsStore.ts';
import { useSessions } from './sessionsStore.ts';
import { toast } from './toastStore.ts';

/**
 * New session from selection (the toolbar over a selection, the message menu, the terminal's and the Files viewer's
 * menus, ⌥⌘N): New session opens on the session's project with the text quoted in the box, the line that says where it
 * came from, and the session it goes under once started. Nothing starts until you press Start.
 */
export type StartUnderRequest = SelectionStart & { seq: number };

interface StartUnderState {
  request: StartUnderRequest | null;
  seq: number;
  /** New session took the request; returns it. */
  take(): StartUnderRequest | null;
}

export const useStartUnder = create<StartUnderState>()((set, get) => ({
  request: null,
  seq: 0,
  take: () => {
    const request = get().request;
    if (request) set({ request: null });
    return request;
  },
}));

/** What the stores know of the session `sessionId`, over what the caller knows already (the session view's own title and project). */
export function selectionFacts(sessionId: string, known: Partial<SelectionFacts> = {}): SelectionFacts {
  const summary = useSessions.getState().sessions.get(sessionId);
  const live = useSessions.getState().live.get(sessionId);
  const { questionsDirs, companionFolders } = useProjects.getState();
  const projectRoot = known.projectRoot ?? summary?.projectRoot ?? live?.projectRoot ?? summary?.cwd ?? live?.cwd ?? null;
  const cwd = known.cwd ?? summary?.cwd ?? live?.cwd ?? null;
  return {
    title: known.title ?? summary?.title ?? live?.name ?? 'This session',
    projectRoot,
    cwd,
    question: known.question ?? isQuestionsFolder(projectRoot ?? cwd, questionsDirs),
    companion: known.companion ?? companionOfFolder(projectRoot ?? cwd, companionFolders)?.name ?? null,
    ...(known.language ? { language: known.language } : {}),
  };
}

/**
 * Opens New session with `text`, selected where `origin` says. In a pop-out (which has no New session), the main window
 * does it. A selection too long for the box goes in as Pasted text, and a toast says so. A box with no room for its
 * items keeps what it has, and a toast says why: the tag would go out without its text.
 */
export function startFromSelection(text: string, origin: SelectionOrigin, known?: Partial<SelectionFacts>): void {
  if (popoutSession && showInMain({ kind: 'new-session-from', text, origin })) return;
  const start = selectionStart(text, origin, selectionFacts(origin.sessionId, known));
  if (!start) return;
  const draft = useDrafts.getState().drafts[newDraftKey(start.root)];
  const chips = chipsForText(draft?.context ?? [], draft?.text ?? '', start.prompt, start.context, start.root);
  if (!start.context.every((item) => chips.some((chip) => sameItem(chip, item)))) {
    toast(`New session’s message box holds up to ${MAX_CONTEXT_ITEMS} items. Remove one, then try again.`, { tone: 'error' });
    return;
  }
  const seq = useStartUnder.getState().seq + 1;
  useStartUnder.setState({ seq, request: { ...start, seq } });
  // The project as its defaults say (a worktree only when they do), as the + on a session's row starts.
  useProjects.getState().startIn(start.root);
  useSessions.getState().openNewSession();
  if (start.long) toast('The selection is long, so it is in the message as Pasted text.');
}
