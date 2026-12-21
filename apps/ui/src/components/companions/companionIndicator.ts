import { needsYouLabel, panelStateLine, type CompanionAnimations, type NamedCompanion } from '@seshboard/protocol/client';
import type { RowStatus } from '../../state/sidebarRows.ts';

/*
 * A companion's state at a glance (the rail's faces and the sidebar's rows): a ring around its face while it or a
 * session it started works, the attention ring while something waits on you, how many things do (else how many
 * sessions it runs), and the unread dot for a new reply. The face's own loop moves 1 or 2px at 32px; this is what says the state. Pure, so tests
 * import it; `CompanionIndicatorView` draws it.
 */

/** The ring around the face: none (idle, done, failed), working, or needs you (louder). */
export type IndicatorRing = 'none' | 'working' | 'needs-you';

/** How the ring moves: turns (working), turns slowly (Calm), pulses (needs you, Lively), or stays still. */
export type IndicatorMotion = 'spin' | 'spin-slow' | 'pulse' | 'still';

export interface CompanionIndicator {
  ring: IndicatorRing;
  /** `still` with Animations Off or Reduce motion: the ring stays, only its motion stops. */
  motion: IndicatorMotion;
  /** What waits on you, on a badge in the attention colour; else the sessions it runs, from two (one is the ring alone); null below. */
  count: number | null;
  /** How many of the sessions it started run now (for the words). */
  running: number;
  /** Its own chat has a reply you haven't read. */
  unread: boolean;
  /** Its state in words, for the tooltip ("working · 2 sessions running") and the label (with commas). */
  words: string[];
}

export interface IndicatorSignals {
  /** Its own chat's status (`useStatusOf`). */
  own: RowStatus | undefined;
  /** The statuses of the sessions it started. */
  started: ReadonlyArray<RowStatus | undefined>;
  /** How many things wait on you (`waitingCount`), as Needs your call lists them; missing: only what the statuses say. */
  waits?: number;
  /** Its session is starting. */
  starting?: boolean;
  /** Its background look runs now. */
  looking?: boolean;
  /** Its last look failed. */
  failed?: boolean;
}

/** A companion's signals, from its sessions' statuses (`useStatusOf`). */
export function indicatorSignals(companion: Pick<NamedCompanion, 'sessionId' | 'started' | 'looking' | 'looks'>, statusOf: (sessionId: string) => RowStatus | undefined, starting = false, waits?: number): IndicatorSignals {
  return {
    own: companion.sessionId ? statusOf(companion.sessionId) : undefined,
    started: companion.started.map((s) => statusOf(s.sessionId)),
    ...(waits === undefined ? {} : { waits }),
    starting,
    looking: companion.looking,
    failed: !!companion.looks[0]?.error,
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The indicator for a companion's signals, moving as `mode` (Settings › Companions › Animations, Off with Reduce motion) says. */
export function companionIndicator(signals: IndicatorSignals, mode: CompanionAnimations): CompanionIndicator {
  const running = signals.started.filter((s) => s === 'running' || s === 'background').length;
  const waits = signals.waits ?? signals.started.filter((s) => s === 'needs-you').length + (signals.own === 'needs-you' ? 1 : 0);
  const needsYou = waits > 0;
  const working = !needsYou && (!!signals.starting || signals.own === 'running' || running > 0 || !!signals.looking);
  const unread = signals.own === 'unread';
  const ring: IndicatorRing = needsYou ? 'needs-you' : working ? 'working' : 'none';
  const motion: IndicatorMotion = ring === 'none' || mode === 'off' ? 'still' : ring === 'needs-you' ? (mode === 'lively' ? 'pulse' : 'still') : mode === 'lively' ? 'spin' : 'spin-slow';

  const words: string[] = [];
  if (needsYou) {
    words.push(panelStateLine('question', 0, false));
    if (waits > 1) words.push(needsYouLabel(waits));
  } else if (signals.own === 'error' || signals.failed) words.push(panelStateLine('error', 0, false));
  else if (working) words.push(panelStateLine(signals.looking && !signals.starting && signals.own !== 'running' && !running ? 'looking' : 'working', 0, false));
  if (running > 0) words.push(`${plural(running, 'session', 'sessions')} running`);
  if (unread) words.push('new reply');
  if (!words.length) words.push(panelStateLine('idle', 0, false));
  return { ring, motion, count: needsYou ? waits : running >= 2 ? running : null, running, unread, words };
}

/** "Nova · working · 2 sessions running": the tooltip. */
export const indicatorTip = (name: string, indicator: Pick<CompanionIndicator, 'words'>): string => [name, ...indicator.words].join(' · ');

/** "Nova, working, 2 sessions running": the button's accessible name. */
export const indicatorLabel = (name: string, indicator: Pick<CompanionIndicator, 'words'>): string => [name, ...indicator.words].join(', ');
