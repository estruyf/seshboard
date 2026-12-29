import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { isActiveHost } from '@seshboard/protocol/client';
import { useCanvasView } from '../../state/canvasViewStore.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { canvasChat } from './canvasView.ts';

/**
 * The sessions the pane beside a canvas offers and the one it shows, by canvas and project (`canvasSessionKey`). After
 * /clear a session runs under a new id that is only listed from its first message: it counts while it runs. One that
 * just started waits until it is listed, as its first message is still on its way out of the New session box.
 */
export function useCanvasChat(key: string): ReturnType<typeof canvasChat> {
  const started = usePreferences((s) => s.prefs.canvasSessions[key]);
  const picked = useCanvasView((s) => s.chat.get(key));
  const sessions = useSessions((s) => s.sessions);
  const starting = useDrafts((s) => s.firstPrompts);
  const running = useHosts(useShallow((s) => [...(started ?? []), picked ?? ''].filter((id) => isActiveHost(s.hosts.get(id)))));
  return useMemo(
    () => canvasChat(started, picked, (id) => sessions.get(id) ?? (running.includes(id) && !starting[id] ? { title: 'New conversation', archivedAt: null } : undefined)),
    [started, picked, sessions, starting, running],
  );
}
