import { useEffect, useRef, useState } from 'react';
import { useEngineConnection } from '../engine/useEngine.ts';
import { moveCanvasPages } from '../components/canvas/canvasPages.ts';
import { moveAgentTabs } from '../components/webPreview/browserAgentTarget.ts';
import { moveCommits } from '../components/computers/changesThere.ts';
import { useCanvasPanels } from './canvasPanelStore.ts';
import { useCanvasView } from './canvasViewStore.ts';
import { useDiffComments } from './diffCommentsStore.ts';
import { usePanelDrafts } from './panelDraftsStore.ts';
import { popoutSessionMoved } from './popoutsStore.ts';
import { moveRemoteCanvases } from './remoteCanvasStore.ts';
import { moveRemoteCommit } from './remoteCommitsStore.ts';
import { remoteMoved } from './remoteSelection.ts';
import { readSessionView, writeSessionView } from './sessionView.ts';
import { useWebPreview } from './webPreviewStore.ts';

/**
 * A session went on under another id (/clear): what this window keeps for it by id (its panels, its terminal panel, its
 * browser tabs, its review comments, what you typed in its panels, its canvases, its place beside one) is the new id's. The pane, the hosts and the streams
 * follow in `useHostsSync`; main hears of it from the engine and keeps its pop-out and browser window under the new id.
 */
export function moveSessionState(from: string, to: string): void {
  popoutSessionMoved(from, to);
  // Read before the tabs move: a view without its browser panel would close the tabs under the new id.
  const view = readSessionView(from);
  useWebPreview.getState().moveOwner(from, to);
  moveAgentTabs(from, to);
  writeSessionView(to, view);
  useDiffComments.getState().moveSession(from, to);
  usePanelDrafts.getState().moveSession(from, to);
  // Before the panels move: what keeps pages then goes by the new id.
  moveCanvasPages(from, to);
  moveRemoteCanvases(from, to);
  useCanvasPanels.getState().moveSession(from, to);
  useCanvasView.getState().moveSession(from, to);
  moveCommits(from, to);
  moveRemoteCommit(from, to);
}

/** Calls `onMoved` when a session goes on under another id (/clear); one on another computer with its row ids. */
export function useSessionIdChanged(onMoved: (from: string, to: string) => void): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const latest = useRef(onMoved);
  latest.current = onMoved;
  useEffect(() => {
    if (!client) return;
    const offs = [client.on('session.idChanged', ({ from, to }) => latest.current(from, to)), client.on('computers.event', (event) => remoteMoved(event, (from, to) => latest.current(from, to)))];
    return () => offs.forEach((off) => off());
  }, [client]);
}

/** A window's session id, which follows the session when it goes on under another id (a pop-out, a browser window). */
export function useFollowedSessionId(initial: string): string {
  const [id, setId] = useState(initial);
  useSessionIdChanged((from, to) => setId((current) => (current === from ? to : current)));
  return id;
}
