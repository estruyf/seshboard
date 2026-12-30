import { useEffect, useMemo } from 'react';
import { offeredCanvas, REMOTE_FEATURE_CANVASES, sameCanvasName, type Computer, type Contract, type RemoteCanvas, type RemoteMessage, type RpcClient } from '@seshboard/protocol/client';
import { useCanvasPanels, useOpenCanvases } from '../../state/canvasPanelStore.ts';
import { useRemoteCanvasStore } from '../../state/remoteCanvasStore.ts';
import { useRightPanel } from '../../state/rightPanelStore.ts';
import { canvasTab } from '../ask/askWidth.ts';
import { callComputer, onComputerEvent } from './callComputer.ts';

const NONE: RemoteCanvas[] = [];

/** The canvases of a session on another computer (docs/canvases.md, On another device), and how to show one here. */
export interface RemoteCanvasesHere {
  /** The companion's own first, then as that computer lists them. Empty where it can't show them here. */
  list: RemoteCanvas[];
  /** The keys of the open ones, in the order they were opened. */
  open: string[];
  find(canvas: string, project?: string | null): RemoteCanvas | null;
  /** In front on the right side. */
  show(key: string): void;
  close(key: string): void;
  /** One the conversation opened or named since your last message, to open here if you want it. */
  offer: { canvas: RemoteCanvas; dismiss(): void } | null;
}

export function useRemoteCanvases({ client, computer, sessionId, rowId, messages, onShow }: {
  client: RpcClient<Contract>;
  computer: Computer;
  sessionId: string;
  rowId: string;
  messages: readonly RemoteMessage[];
  /** Before one shows: what covers the side makes room. */
  onShow(): void;
}): RemoteCanvasesHere {
  const id = computer.id;
  const on = computer.features.includes(REMOTE_FEATURE_CANVASES);
  const connected = computer.state === 'connected';
  const listed = useRemoteCanvasStore((s) => (on ? (s.lists.get(rowId) ?? NONE) : NONE));
  const list = useMemo(() => [...listed].sort((a, b) => Number(b.own) - Number(a.own)), [listed]);
  const open = useOpenCanvases(rowId);
  const away = useRemoteCanvasStore((s) => s.away.get(rowId));
  useEffect(() => {
    if (!on || !connected) return;
    let live = true;
    const set = (canvases: RemoteCanvas[]) => useRemoteCanvasStore.getState().setList(rowId, canvases);
    const off = onComputerEvent(client, id, 'canvases.changed', (event) => event.sessionId === sessionId && set(event.canvases));
    void callComputer(client, id, 'canvases.list', { sessionId }).then((r) => live && set(r.canvases), () => {});
    return () => {
      live = false;
      off();
    };
  }, [client, id, on, connected, sessionId, rowId]);
  const offered = useMemo(() => offeredCanvas(messages, list), [messages, list]);
  return {
    list,
    open,
    find: (canvas, project) => list.find((c) => (sameCanvasName(canvas, c.id) || sameCanvasName(canvas, c.name)) && (!project || !c.project || sameCanvasName(project, c.project))) ?? null,
    show: (key) => {
      onShow();
      useCanvasPanels.getState().setOpen(rowId, key, true);
      useRightPanel.getState().setTab(rowId, canvasTab(key));
    },
    close: (key) => useCanvasPanels.getState().setOpen(rowId, key, false),
    offer: offered && away !== offered.at ? { canvas: offered.canvas, dismiss: () => useRemoteCanvasStore.getState().putAway(rowId, offered.at) } : null,
  };
}
