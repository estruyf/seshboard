import { REMOTE_FEATURE_FILES_BROWSE, type Computer } from '@seshboard/protocol/client';
import { useComputers } from '../../state/computersStore.ts';
import { remoteSessionDraftKey } from '../../state/remoteDrafts.ts';
import { parseRemoteRowId, type RemoteRef } from '../../state/remoteSelection.ts';
import { whyNotThere } from './terminalThere.ts';

/**
 * A session on another computer whose folder is browsed from here (#551). Files shows that folder as `/`: a tab's path is
 * `/src/a.ts`, and that computer is asked for `src/a.ts` (`pathThere`), never for a path outside the session's folder.
 */
export interface FilesThere extends RemoteRef {
  /** Its message box; null when it has none (a read-only session). */
  draftKey: string | null;
}

/** What the Files panel needs besides that. */
export interface FilesPanelThere extends FilesThere {
  /** That computer's name. */
  name: string;
  /** It gives its files now. While it is away the panel keeps what it read. */
  ready: boolean;
  /** Goes up when the files may have changed there: a turn ended, or it is connected again. */
  version: number;
  /** New session on that computer from text selected in a file. */
  newSession(text: string): void;
}

/** Whether a computer's files can be read now, and whether the session works on them. */
interface Reading {
  ready: boolean;
  working: boolean;
  version: number;
}

/** The next `version`: up when a turn ended, and when that computer is back, also while a turn runs. */
export function nextReading(before: Reading, ready: boolean, working: boolean): Reading {
  if (before.ready === ready && before.working === working) return before;
  return { ready, working, version: before.version + (ready && (!before.ready || (before.working && !working)) ? 1 : 0) };
}

type Access = Pick<Computer, 'state' | 'access' | 'features'>;

/** A computer whose sessions' folders can be browsed from here now. */
export const givesFiles = (computer: Access): boolean => computer.state === 'connected' && computer.access === 'full' && computer.features.includes(REMOTE_FEATURE_FILES_BROWSE);

/** A path of the panel as that computer takes it: from the session's folder. `./` before a folder called `~`, which is not the home folder. */
export const pathThere = (path: string): string => path.replace(/^\/(?=~)/, './').replace(/^\//, '');

/** The files of a remote row's session, or why they can't be browsed. Null for a session here. */
export function filesThereOf(rowId: string | null): { there: FilesThere } | { why: string } | null {
  const ref = rowId ? parseRemoteRowId(rowId) : null;
  if (!ref) return null;
  const { status, lists } = useComputers.getState();
  const computer = status?.computers.find((c) => c.id === ref.computerId);
  if (!computer) return { why: 'That computer is not paired any more.' };
  if (!givesFiles(computer)) return { why: whyNotThere(computer) };
  const readOnly = lists.get(ref.computerId)?.sessions.find((s) => s.id === ref.sessionId)?.readOnly;
  return { there: { ...ref, draftKey: readOnly ? null : remoteSessionDraftKey(ref.computerId, ref.sessionId) } };
}
