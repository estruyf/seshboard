import { useEffect } from 'react';
import { useCompanionThread } from './companionThreadStore.ts';
import { followToolPicks } from './companionToolsStore.ts';
import { usePopouts } from './popoutsStore.ts';
import { useSessions } from './sessionsStore.ts';

/**
 * Follows which sessions have a window of their own; in the main window, a session that pops out leaves its pane. In
 * both, a companion's thread that another window asked for opens here.
 */
export function usePopoutsSync(): void {
  useEffect(followToolPicks, []);
  useEffect(() => {
    const bridge = window.seshboard;
    if (!bridge) return;
    const close = (ids: readonly string[]) => {
      if (!bridge.popout && ids.length > 0) useSessions.getState().closeSessions(ids);
    };
    close([...usePopouts.getState().ids]);
    const offThread = bridge.onThreadOpened(({ chat, job, ask }) => useCompanionThread.getState().want(chat, job, ask));
    const offPopouts = bridge.onPopoutsChanged((ids) => {
      const before = usePopouts.getState().ids;
      usePopouts.getState().setIds(ids);
      close(ids.filter((id) => !before.has(id)));
    });
    return () => (offThread(), offPopouts());
  }, []);
}
