import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { isActiveHost } from '@seshboard/protocol/client';
import { useCanvasView } from '../../state/canvasViewStore.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { canvasChat } from './canvasView.ts';

/** The sessions the pane beside a canvas offers and the one it shows (`canvasChat`), by canvas and project (`canvasSessionKey`). */
export function useCanvasChat(key: string): ReturnType<typeof canvasChat> {
  const started = usePreferences((s) => s.prefs.canvasSessions[key]);
  const picked = useCanvasView((s) => s.chat.get(key));
  const sessions = useSessions((s) => s.sessions);
  const starting = useDrafts((s) => s.firstPrompts);
  const ids = useMemo(() => [...(started ?? []), ...(picked ? [picked] : [])], [started, picked]);
  const hosts = useHosts(useShallow((s) => ids.map((id) => (s.hosts.has(id) ? (isActiveHost(s.hosts.get(id)) ? 'running' : 'ended') : null))));
  return useMemo(
    () => canvasChat(started, picked, (id) => sessions.get(id), (id) => (starting[id] ? 'starting' : (hosts[ids.indexOf(id)] ?? null))),
    [started, picked, sessions, starting, ids, hosts],
  );
}
