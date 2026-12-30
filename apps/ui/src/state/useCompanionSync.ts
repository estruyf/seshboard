import { useEffect } from 'react';
import type { Contract, EventPayload } from '@seshboard/protocol/client';
import { useEngineConnection } from '../engine/useEngine.ts';
import { newDraftKey } from './drafts.ts';
import { useDrafts } from './draftsStore.ts';
import { fillBox } from './fillBox.ts';
import { useLinks } from './linksStore.ts';
import { shownElsewhere } from './popoutsStore.ts';
import { usePreferences } from './preferencesStore.ts';
import { localSessionId } from './remoteSelection.ts';
import { useSessions } from './sessionsStore.ts';

/** Context from the editor or the browser extension: into the box of its session, or of New session on its folder. */
export function takeContext({ target, items, images, reveal }: Pick<EventPayload<Contract, 'companion.context'>, 'target' | 'items' | 'images' | 'reveal'>): void {
  // A session in a window of its own gets it all there: its box is the one to write its draft.
  if (target.kind === 'session' && shownElsewhere(target.sessionId)) return fillBox(target.sessionId, { text: '', items, images }, true, reveal);
  const key = target.kind === 'session' ? target.sessionId : newDraftKey(target.cwd);
  if (items.length) useDrafts.getState().addContext(key, items);
  // Pictures (the browser extension's screenshot) go to the box as Attach images adds them, once it is on screen.
  if (images?.length) useDrafts.getState().requestImages(key, images);
  if (!reveal) return;
  if (target.kind === 'session') {
    useSessions.getState().select(target.sessionId);
    useDrafts.getState().requestFocus(target.sessionId);
  } else {
    // New session on that folder, as a link would open it; the chips are already in its box.
    void useLinks.getState().open({ action: 'new-session', cwd: target.cwd, prompt: null, project: null, repo: null, autostart: false, question: false });
  }
  window.seshboard?.focusWindow();
}

/**
 * The VS Code companion, window side: tells the engine which session is on screen (context goes there first) and
 * which sessions the sidebar lists (the editor lists the same), adds
 * the context the editor sends as chips (to a session, or New session on a folder), and shows a session when asked.
 * Nothing is ever sent to Claude from here: the chips wait in the message box until you send.
 */
export function useCompanionSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const view = useSessions((s) => s.view);
  const selectedId = useSessions((s) => s.selectedId);
  const focused = view === 'session' ? localSessionId(selectedId) : null;
  const scope = usePreferences((s) => s.prefs.sessionScope);

  useEffect(() => {
    if (client) void client.call('companion.focus', { sessionId: focused, scope }).catch(() => {});
  }, [client, focused, scope]);

  useEffect(() => {
    if (!client) return;
    const offs = [
      client.on('companion.tabDraft', (draft) => {
        if (!draft) return useLinks.setState({ tabDraft: null });
        void useLinks.getState().open({ action: 'new-session', cwd: draft.cwd, prompt: null, project: null, repo: null, autostart: false, question: false }, draft);
        window.seshboard?.focusWindow();
      }),
      client.on('companion.context', ({ deliveryId, target, items, images, reveal }) => {
        let error: string | null = null;
        try {
          takeContext({ target, items, images, reveal });
        } catch (e) {
          error = e instanceof Error ? e.message : String(e);
        }
        void client.call('companion.received', { deliveryId, error }).catch(() => {});
      }),
      client.on('companion.reveal', ({ sessionId }) => {
        useSessions.getState().select(sessionId);
        window.seshboard?.focusWindow();
      }),
    ];
    return () => {
      offs.forEach((off) => off());
      useLinks.setState({ tabDraft: null });
    };
  }, [client]);
}
