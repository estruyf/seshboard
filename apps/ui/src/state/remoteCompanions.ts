import { avatarState, computerSlug, namedApart, waitingCount, waitingList, type RemoteCompanion, isCompanionBody, isCompanionColor, remotePinKey, remotePinSlot, type CompanionAppearance, type CompanionBody, type CompanionAnimations, type AvatarState, type CompanionColor, type RemotePinComputer, type RemoteRailPin, type RemoteSessions } from '@seshboard/protocol/client';
import { remoteRowId } from './remoteSelection.ts';
import { remoteRowStatus, type RowComputer } from './remoteRows.ts';
import type { RowStatus } from './sidebarRows.ts';
import { companionRowState, type CompanionRowState } from './companions.ts';
import { companionIndicator, type CompanionIndicator } from '../components/companions/companionIndicator.ts';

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
  /** Its computer in a mention (`@Nova@mystic`): with its id behind the name when another paired computer's name makes the same mention. */
  mentionComputer: string;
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
  /** It waits for your answer itself, on a card there (`RemoteCompanion.asks`). */
  asks?: boolean;
  /** How many things wait on you there: its questions and cards to decide on, its own requests, and its sessions that need you. */
  waits: number;
}

/** The count as that computer's own rail has it (`waitingCount`); one from before `decides` says only that it asks. */
function waitsThere(c: RemoteCompanion, own: RowStatus | undefined): number {
  const itself = c.questions || c.decides ? waitingCount(waitingList({ questions: (c.questions ?? []).map((q) => ({ ...q, state: q.later ? 'later' : 'open' })), jobs: [], cards: c.decides ?? [], later: c.later ?? [] }, Date.now())) : 0;
  const parked = new Set((c.later ?? []).filter((item) => (item.until ?? Infinity) > Date.now()).map((item) => item.item.slice(0, item.item.lastIndexOf(':'))));
  const putOff = [...c.started].filter((id) => parked.has(id)).length;
  return (itself || (c.asks ? 1 : 0)) + Math.max(0, c.needsYou - putOff) + (own === 'needs-you' ? 1 : 0);
}

/**
 * The companions of the computers the sidebar follows (paired, not left out by the Computers filter, `hidden`), in
 * the order the computers were paired, each in its computer's order. An offline computer keeps its last list, so its
 * companions stay, dimmed. A computer from before companions sends none.
 */
export function remoteCompanionEntries(computers: readonly RowComputer[], lists: ReadonlyMap<string, Pick<RemoteSessions, 'sessions' | 'prompts' | 'companions'>>, hidden: ReadonlySet<string> = new Set()): RemoteCompanionEntry[] {
  // Against every paired computer, also one with no companions here: its name mustn't lead to another's.
  const slugs = computers.map((c) => ({ id: c.id, name: computerSlug(c.name) }));
  const shared = new Set(namedApart(slugs).filter((c, i) => c !== slugs[i]).map((c) => c.id));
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
        mentionComputer: shared.has(computer.id) ? `${computer.name} (${computer.id})` : computer.name,
        offline: computer.state !== 'connected',
        paused: c.paused,
        look: { name: c.name, appearance: c.appearance ?? 'initial', body: isCompanionBody(c.body) ? c.body : 'blob', color: isCompanionColor(c.color) ? c.color : 'violet' },
        rowId: c.sessionId ? remoteRowId({ computerId: computer.id, sessionId: c.sessionId }) : null,
        own,
        started: [...Array<RowStatus>(c.working).fill('running'), ...Array<RowStatus>(c.needsYou).fill('needs-you')],
        asks: c.asks === true,
        waits: waitsThere(c, own),
      };
    });
  });
}

/** A remote companion pinned to the rail, as its face there draws: what its computer says now, or its pin while offline. */
export interface RailRemoteCompanion {
  /** Its place on the rail (`@computerId:companionId`). */
  slot: `@${string}`;
  /** Its pin key (`computerId:companionId`), for Unpin. */
  key: string;
  pin: RemoteRailPin;
  /** Its computer's live entry (as the sidebar's row has it); null while the computer's list isn't here (offline after a restart). */
  entry: RemoteCompanionEntry | null;
  /** The computer is not connected: the face dims and a click says so. */
  offline: boolean;
  /** The computer's name now (the pin's while it isn't known). */
  computerName: string;
}

/**
 * The remote pins as the rail draws them, in pin order, each with its live entry. Not left out by the Computers filter
 * (a pin is your choice to see it). A pin whose computer isn't in `computers` is left out (it goes at the next
 * `reconcileRemotePins`).
 */
export function railRemoteCompanions(pins: readonly RemoteRailPin[], computers: readonly RowComputer[], lists: ReadonlyMap<string, Pick<RemoteSessions, 'sessions' | 'prompts' | 'companions'>>): RailRemoteCompanion[] {
  const entries = remoteCompanionEntries(computers, lists);
  return pins.flatMap((pin) => {
    const computer = computers.find((c) => c.id === pin.computerId);
    if (!computer) return [];
    const key = remotePinKey(pin);
    const offline = computer.state !== 'connected';
    return [{ slot: remotePinSlot(pin), key, pin, entry: entries.find((e) => e.key === key) ?? null, offline, computerName: computer.name || pin.computerName }];
  });
}

/** What `reconcileRemotePins` needs of the paired computers: connected or not, and their companions once a list came. */
export function pinComputers(computers: readonly RowComputer[], lists: ReadonlyMap<string, Pick<RemoteSessions, 'companions'>>): RemotePinComputer[] {
  return computers.map((c) => {
    const list = lists.get(c.id);
    // A list from a computer before companions has none: its pins stay rather than vanish.
    const companions = list?.companions?.map((r) => ({ id: r.id, name: r.name, appearance: r.appearance, body: isCompanionBody(r.body) ? r.body : undefined, color: isCompanionColor(r.color) ? r.color : undefined }));
    return { id: c.id, name: c.name, connected: c.state === 'connected', companions };
  });
}

/**
 * A remote companion's state as its row and its rail face show it: the ring and words (`companionIndicator`), its face,
 * and its row's line. An offline computer's companion keeps its last state, still.
 */
export function remoteCompanionState(entry: RemoteCompanionEntry, mode: CompanionAnimations): { indicator: CompanionIndicator; face: AvatarState; state: CompanionRowState } {
  const indicator = companionIndicator({ own: entry.own, started: entry.started, waits: entry.waits }, entry.offline ? 'off' : mode);
  const state = companionRowState(entry.own, entry.rowId !== null, entry.started.map((status, i) => ({ sessionId: String(i), title: '', status })), entry.asks);
  const face = avatarState({ question: state.status === 'needs-you', error: entry.own === 'error', working: state.status === 'running' || indicator.running > 0, looking: false, done: entry.own === 'unread', sleeping: entry.paused });
  return { indicator, face, state };
}

/** A remote companion's pin, from its sidebar entry: its key, name and look. */
export const pinOf = (entry: RemoteCompanionEntry): RemoteRailPin => ({ computerId: entry.computerId, id: entry.id, name: entry.name, computerName: entry.computerName, appearance: entry.look.appearance, body: entry.look.body, color: entry.look.color });
