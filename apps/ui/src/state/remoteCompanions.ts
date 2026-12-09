import { isCompanionBody, isCompanionColor, type CompanionAppearance, type CompanionBody, type CompanionColor, type RemoteSessions } from '@seshboard/protocol/client';
import { remoteRowId } from './remoteSelection.ts';
import { remoteRowStatus, type RowComputer } from './remoteRows.ts';
import type { RowStatus } from './sidebarRows.ts';

/*
 * Other computers' companions in the sidebar's Companions section (#424), under this computer's: each marked with its
 * computer ("on involv-elio"), its chat opened by its remote row. Pure, so tests import it.
 */

/** A companion on another computer, as the Companions section lists it. */
export interface RemoteCompanionEntry {
  /** The computer's id and the companion's: unique across computers. */
  key: string;
  id: string;
  name: string;
  computerId: string;
  computerName: string;
  /** The computer is not connected: the entry shows its last known state, dimmed. */
  offline: boolean;
  paused: boolean;
  /** How its face looks; a computer from before faces sends none, and it draws the initial. */
  look: { name: string; appearance: CompanionAppearance; body: CompanionBody; color: CompanionColor };
  /** Its chat's sidebar row (`remoteRowId`), which a click opens; null until it has a chat. */
  rowId: string | null;
  /** Its own chat's state, from that computer's list; undefined when the list doesn't have it. */
  own: RowStatus | undefined;
  /** The states of the sessions it started, as far as its counts say: one `running` per working, one `needs-you` per waiting. */
  started: RowStatus[];
}

/**
 * The companions of the computers the sidebar follows (paired, not left out by the Computers filter, `hidden`), in
 * the order the computers were paired, each in its computer's order. An offline computer keeps its last list, so its
 * companions stay, dimmed. A computer from before companions sends none.
 */
export function remoteCompanionEntries(computers: readonly RowComputer[], lists: ReadonlyMap<string, Pick<RemoteSessions, 'sessions' | 'prompts' | 'companions'>>, hidden: ReadonlySet<string> = new Set()): RemoteCompanionEntry[] {
  return computers.flatMap((computer) => {
    if (hidden.has(computer.id)) return [];
    const list = lists.get(computer.id);
    if (!list?.companions?.length) return [];
    return list.companions.map((c): RemoteCompanionEntry => {
      const chat = c.sessionId ? list.sessions.find((s) => s.id === c.sessionId) : undefined;
      const own = chat ? remoteRowStatus(chat, list.prompts.some((p) => p.sessionId === chat.id)) : c.sessionId ? (c.state === 'working' ? 'running' : c.state === 'needs-you' && c.needsYou === 0 ? 'needs-you' : null) : undefined;
      return {
        key: `${computer.id}:${c.id}`,
        id: c.id,
        name: c.name,
        computerId: computer.id,
        computerName: computer.name,
        offline: computer.state !== 'connected',
        paused: c.paused,
        look: { name: c.name, appearance: c.appearance ?? 'initial', body: isCompanionBody(c.body) ? c.body : 'blob', color: isCompanionColor(c.color) ? c.color : 'violet' },
        rowId: c.sessionId ? remoteRowId({ computerId: computer.id, sessionId: c.sessionId }) : null,
        own,
        started: [...Array<RowStatus>(c.working).fill('running'), ...Array<RowStatus>(c.needsYou).fill('needs-you')],
      };
    });
  });
}
