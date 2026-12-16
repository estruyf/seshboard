import { useMemo } from 'react';
import type { AvatarState, Computer } from '@seshboard/protocol/client';
import { companionAvatarState } from '../../state/companions.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { remoteCompanionEntries, remoteCompanionState } from '../../state/remoteCompanions.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import type { AvatarCompanion } from '../companions/CompanionAvatarView.tsx';
import { useAsksOf, useCompanionMotionMode, useStatusOf } from '../companions/useCompanionFace.ts';
import { companionReach, companionStateLine, type QuickCompanion } from './quickStartModel.ts';

/** How a companion's row draws its face: its look and its live state. */
export interface QuickCompanionFace {
  look: AvatarCompanion;
  face: AvatarState;
}

const NO_COMPUTERS: Computer[] = [];

/**
 * Quick start's companions (#424): this computer's, then those of the paired computers the sidebar follows, each with
 * its reach, state and face, as the sidebar's Companions section shows them. `faces` is keyed by `QuickCompanion.key`.
 */
export function useQuickCompanions(): { companions: QuickCompanion[]; faces: ReadonlyMap<string, QuickCompanionFace> } {
  const local = useCompanions((s) => s.companions);
  const starting = useCompanions((s) => s.starting);
  const statusOf = useStatusOf();
  const asksOf = useAsksOf();
  const projects = useProjects((s) => s.projects);
  const sessions = useSessions((s) => s.sessions);
  const computers = useComputers((s) => s.status?.computers ?? NO_COMPUTERS);
  const lists = useComputers((s) => s.lists);
  const hidden = useComputers((s) => s.hidden);
  const mode = useCompanionMotionMode();
  return useMemo(() => {
    const faces = new Map<string, QuickCompanionFace>();
    const nameOf = (root: string) => projects.get(root)?.name ?? root.split(/[\\/]/).filter(Boolean).pop() ?? root;
    const here = local.map((c): QuickCompanion => {
      const own = c.sessionId ? statusOf(c.sessionId) : undefined;
      const chat = c.sessionId ? sessions.get(c.sessionId) : undefined;
      const lastUsed = Math.max(chat?.viewedAt ?? 0, chat?.updatedAt ?? 0, ...c.started.map((s) => s.startedAt));
      const line = starting.has(c.id) ? { tone: 'working' as const, state: 'Starting…' } : companionStateLine({ own, hasSession: c.sessionId !== null, started: c.started.map((s) => statusOf(s.sessionId)), paused: c.paused, asks: asksOf(c) });
      faces.set(c.id, { look: c, face: companionAvatarState(c, statusOf, starting.has(c.id), asksOf(c)) });
      return { key: c.id, id: c.id, name: c.name, computerId: null, computerName: null, offline: false, reach: companionReach(c.projects, nameOf), ...line, lastUsed, chat: c.sessionId };
    });
    const remote = remoteCompanionEntries(computers, lists, hidden).map((entry): QuickCompanion => {
      faces.set(entry.key, { look: entry.look, face: entry.offline ? 'idle' : remoteCompanionState(entry, mode).face });
      const line = companionStateLine({ own: entry.own, hasSession: entry.rowId !== null, started: entry.started, paused: entry.paused, offline: entry.offline, asks: entry.asks });
      return { key: entry.key, id: entry.id, name: entry.name, computerId: entry.computerId, computerName: entry.computerName, offline: entry.offline, reach: null, ...line, lastUsed: 0, chat: entry.rowId };
    });
    return { companions: [...here, ...remote], faces };
  }, [local, starting, statusOf, asksOf, projects, sessions, computers, lists, hidden, mode]);
}
