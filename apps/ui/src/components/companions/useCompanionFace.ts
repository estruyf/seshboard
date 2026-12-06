import { useEffect, useMemo, useRef } from 'react';
import type { AvatarState, NamedCompanion } from '@seshboard/protocol/client';
import type { Moment } from './companionMotion.ts';
import { companionAvatarState } from '../../state/companions.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import { rowStatus, type RowStatus } from '../../state/sidebarRows.ts';

/** Each session's row status, by id (what the sidebar shows), for the faces. */
export function useStatusOf(): (sessionId: string) => RowStatus | undefined {
  const rows = useRows((s) => s.rows);
  return useMemo(() => {
    const map = new Map<string, RowStatus>();
    for (const row of rows) map.set(row.id, rowStatus(row));
    return (id: string) => map.get(id);
  }, [rows]);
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
