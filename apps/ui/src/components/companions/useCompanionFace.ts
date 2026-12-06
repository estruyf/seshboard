import { useEffect, useMemo, useRef } from 'react';
import type { AvatarState, NamedCompanion } from '@seshboard/protocol/client';
import type { Moment } from './companionMotion.ts';
import { companionAvatarState } from '../../state/companions.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { rowStatus, type RowStatus } from '../../state/sidebarRows.ts';

/**
 * Each session's status, by id, for the faces: its sidebar row's, or for one the list leaves out (a companion's own
 * chat) the same from its host, its open cards and whether it is read.
 */
export function useStatusOf(): (sessionId: string) => RowStatus | undefined {
  const rows = useRows((s) => s.rows);
  const hosts = useHosts((s) => s.hosts);
  const permissions = useHosts((s) => s.permissions);
  const sessions = useSessions((s) => s.sessions);
  return useMemo(() => {
    const map = new Map<string, RowStatus>();
    for (const row of rows) map.set(row.id, rowStatus(row));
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
  }, [rows, hosts, permissions, sessions]);
}

/** A companion's face now (`companionAvatarState`). */
export function useAvatarState(companion: NamedCompanion | null): AvatarState {
  const statusOf = useStatusOf();
  const starting = useCompanions((s) => (companion ? s.starting.has(companion.id) : false));
  return useMemo(() => (companion ? companionAvatarState(companion, statusOf, starting) : 'idle'), [companion, statusOf, starting]);
}

/** Away this long, coming back is a stretch. */
const LONG_BREAK_MS = 15 * 60_000;

/**
 * Its little moments on its own page: a stretch when you come back to the window after a long break, a hop when a
 * session it started finishes (`finished`, their count), looking away at Never for this (asked through the store).
 */
export function useCompanionMoment(companion: NamedCompanion, finished: number): Moment | null {
  const asked = useCompanions((s) => s.moments.get(companion.id) ?? null);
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
