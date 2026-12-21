import { useEffect, useMemo, useRef } from 'react';
import { companionAsks, waitingCount, waitingList, type AvatarState, type NamedCompanion } from '@seshboard/protocol/client';
import { companionPace, motionMode, SLOW_AFTER_MS, type Moment } from './companionMotion.ts';
import { companionIndicator, indicatorSignals, type CompanionIndicator } from './companionIndicator.ts';
import { useReducedMotion } from '../../lib/useMedia.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { companionAvatarState } from '../../state/companions.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useRemoteRowSplit } from '../../state/useRemoteRows.ts';
import { useComputers } from '../../state/computersStore.ts';
import { jobAsk } from './jobAsk.ts';
import { countedJobs, ownRequests } from './waiting.ts';
import { rowStatus, type RowStatus } from '../../state/sidebarRows.ts';

/**
 * Each session's status, by id, for the faces: its sidebar row's, or for one the list leaves out (a companion's own
 * chat) the same from its host, its open cards and whether it is read. A session on a paired computer (a companion's
 * start there) goes by its remote row, whatever that computer's Mine / All filter, so the rings and counts include it.
 */
export function useStatusOf(): (sessionId: string) => RowStatus | undefined {
  const rows = useRows((s) => s.rows);
  const hosts = useHosts((s) => s.hosts);
  const permissions = useHosts((s) => s.permissions);
  const sessions = useSessions((s) => s.sessions);
  const remote = useRemoteRowSplit();
  return useMemo(() => {
    const map = new Map<string, RowStatus>();
    for (const row of rows) map.set(row.id, rowStatus(row));
    for (const row of [...remote.shown, ...remote.hidden]) map.set(row.id, rowStatus(row));
    const asking = new Set([...permissions.values()].map((p) => p.sessionId));
    return (id: string) => {
      // An open card asks whatever the row says yet (a companion's own start asks on its chat's card).
      if (asking.has(id)) return 'needs-you';
      if (map.has(id)) return map.get(id);
      const host = hosts.get(id);
      if (host?.state === 'needs-you') return 'needs-you';
      if (host?.state === 'running' || host?.state === 'starting') return 'running';
      if (host?.state === 'error') return 'error';
      if (sessions.get(id)?.unread) return 'unread';
      return host ? 'idle' : undefined;
    };
  }, [rows, hosts, permissions, sessions, remote]);
}

/** Whether a companion waits for your answer itself (`companionAsks`): an open question, or a card to decide on. */
export function useAsksOf(): (companion: Pick<NamedCompanion, 'questions' | 'decides' | 'later'>) => boolean {
  return useMemo(() => (companion) => companionAsks(companion), []);
}

/**
 * How many things wait on you in a companion's chat: its questions, its cards to decide on, its own requests and its
 * sessions that need you, less what you put off. The number on its Waiting on you tab, its rail face and its row.
 */
export function useWaitsOf(): (companion: Pick<NamedCompanion, 'sessionId' | 'started' | 'questions' | 'decides' | 'later'>, statusOf: (sessionId: string) => RowStatus | undefined) => number {
  const permissions = useHosts((s) => s.permissions);
  const lists = useComputers((s) => s.lists);
  const computers = useComputers((s) => s.status?.computers);
  return useMemo(() => {
    const known = (computers ?? []).map((c) => ({ id: c.id, name: c.name, connected: c.state === 'connected' }));
    return (companion, statusOf) =>
      waitingCount(
        waitingList(
          {
            questions: companion.questions,
            cards: companion.decides ?? [],
            later: companion.later ?? [],
            own: ownRequests(permissions.values(), companion.sessionId),
            jobs: countedJobs(companion.started, statusOf, (id) => jobAsk(id, permissions.values(), lists, known, true)),
          },
          Date.now(),
        ),
      );
  }, [permissions, lists, computers]);
}

/** A companion's face now (`companionAvatarState`). */
export function useAvatarState(companion: NamedCompanion | null): AvatarState {
  const statusOf = useStatusOf();
  const asksOf = useAsksOf();
  const starting = useCompanions((s) => (companion ? s.starting.has(companion.id) : false));
  return useMemo(() => (companion ? companionAvatarState(companion, statusOf, starting, asksOf(companion)) : 'idle'), [companion, statusOf, starting, asksOf]);
}

/** Every companion's face now, by id. */
export function useCompanionFaces(): ReadonlyMap<string, AvatarState> {
  const companions = useCompanions((s) => s.companions);
  const starting = useCompanions((s) => s.starting);
  const statusOf = useStatusOf();
  const asksOf = useAsksOf();
  return useMemo(() => new Map(companions.map((c) => [c.id, companionAvatarState(c, statusOf, starting.has(c.id), asksOf(c))])), [companions, starting, statusOf, asksOf]);
}

/** The motion the faces and their rings have now: Settings › Companions › Animations, Off with Reduce motion. */
export function useCompanionMotionMode() {
  return motionMode(usePreferences((s) => s.prefs.companionAnimations), useReducedMotion());
}

/** A companion's state at a glance (`companionIndicator`): the ring, the count and the unread dot, and its words. */
export function useCompanionIndicator(companion: NamedCompanion, statusOf: (sessionId: string) => RowStatus | undefined): CompanionIndicator {
  const starting = useCompanions((s) => s.starting.has(companion.id));
  const waits = useWaitsOf()(companion, statusOf);
  const mode = useCompanionMotionMode();
  return useMemo(() => companionIndicator(indicatorSignals(companion, statusOf, starting, waits), mode), [companion, statusOf, starting, waits, mode]);
}

/**
 * How many of the sessions a companion started are done (not working, waiting, failed or in review): one more is a hop.
 * A job in review isn't done until you read it, so the hop plays then (board 16).
 */
export function useFinishedCount(companion: NamedCompanion): number {
  const statusOf = useStatusOf();
  return useMemo(() => companion.started.filter((s) => !['running', 'background', 'needs-you', 'error', 'unread'].includes(statusOf(s.sessionId) ?? '')).length, [companion.started, statusOf]);
}

/** Away this long, coming back is a stretch. */
const LONG_BREAK_MS = 15 * 60_000;

/**
 * Its little moments (its own page and the rail): a stretch when you come back to the window after a long break, a hop
 * when a session it started finishes, looking away at Never for this (asked through the store). The face's scheduler
 * plays at most one every few minutes.
 */
export function useCompanionMoment(companion: NamedCompanion): Moment | null {
  const asked = useCompanions((s) => s.moments.get(companion.id) ?? null);
  const finished = useFinishedCount(companion);
  const before = useRef(finished);
  useEffect(() => {
    if (finished > before.current) useCompanions.getState().moment(companion.id, 'hop');
    before.current = finished;
  }, [finished, companion.id]);
  useEffect(() => {
    let leftAt: number | null = null;
    const blur = () => (leftAt = Date.now());
    const focus = () => {
      if (leftAt !== null && Date.now() - leftAt >= LONG_BREAK_MS) useCompanions.getState().moment(companion.id, 'stretch');
      leftAt = null;
    };
    window.addEventListener('blur', blur);
    window.addEventListener('focus', focus);
    return () => (window.removeEventListener('blur', blur), window.removeEventListener('focus', focus));
  }, [companion.id]);
  return asked;
}

/**
 * The pace of the faces' loops, on the root as `data-companion-pace` (styles.css): paused while the window isn't
 * focused, slower after 30 seconds without input. Once, in the app.
 */
export function useCompanionPace(): void {
  useEffect(() => {
    const root = document.documentElement;
    let lastInputAt = Date.now();
    let slowTimer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => {
      const pace = companionPace({ focused: document.hasFocus(), lastInputAt, now: Date.now() });
      if (root.dataset.companionPace !== pace) root.dataset.companionPace = pace;
      clearTimeout(slowTimer);
      if (pace === 'normal') slowTimer = setTimeout(apply, SLOW_AFTER_MS - (Date.now() - lastInputAt) + 50);
    };
    // Input wakes them; a pointer move is checked at most once a second.
    const input = () => {
      const was = lastInputAt;
      lastInputAt = Date.now();
      if (root.dataset.companionPace !== 'normal' || lastInputAt - was > 1_000) apply();
    };
    apply();
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
    for (const event of events) window.addEventListener(event, input, { passive: true, capture: true });
    window.addEventListener('focus', apply);
    window.addEventListener('blur', apply);
    return () => {
      clearTimeout(slowTimer);
      for (const event of events) window.removeEventListener(event, input, { capture: true });
      window.removeEventListener('focus', apply);
      window.removeEventListener('blur', apply);
      delete root.dataset.companionPace;
    };
  }, []);
}
