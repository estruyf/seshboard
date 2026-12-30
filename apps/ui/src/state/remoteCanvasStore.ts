import { create } from 'zustand';
import { canvasProblem, type CanvasProblem, type Contract, type RemoteCanvas, type RpcClient } from '@seshboard/protocol/client';
import { CANVAS_PAGES_KEPT, canvasPageElement, canvasPageKey, dropCanvasPage } from '../components/canvas/canvasPages.ts';

/*
 * The canvases of other computers this window shows (docs/canvases.md, On another device). Which ones a session has
 * open is in `useCanvasPanels`, under its row's id and the canvas's key, as for a session here. This is the rest: what
 * each computer said it has, and the port each open one's page comes through.
 */

export interface RemoteCanvasView {
  computerId: string;
  /** What `computers.closeCanvas` closes; null while there is no port. */
  id: string | null;
  url: string | null;
  partition: string | null;
  opening: boolean;
  problem: CanvasProblem | null;
  /** That computer went away meanwhile: its port is gone, and it is opened again once the computer is back. */
  stale: boolean;
  usedAt: number;
}

export interface RemoteCanvasAsk {
  computerId: string;
  sessionId: string;
  /** The canvas's key in `canvases.list`. */
  canvas: string;
  name: string;
  /** That computer's name, for what to say. */
  computer: string;
}

interface RemoteCanvases {
  /** What a row's computer listed last: it stays while that computer is away. */
  lists: Map<string, RemoteCanvas[]>;
  views: Map<string, RemoteCanvasView>;
  /** Offers you put away, by row: each until the conversation opens or names a canvas again. */
  away: Map<string, string>;
  setList(rowId: string, canvases: RemoteCanvas[]): void;
  putAway(rowId: string, at: string): void;
}

type Client = Pick<RpcClient<Contract>, 'call'>;

export const useRemoteCanvasStore = create<RemoteCanvases>()((set) => ({
  lists: new Map(),
  views: new Map(),
  away: new Map(),
  setList: (rowId, canvases) => set((s) => ({ lists: new Map(s.lists).set(rowId, canvases) })),
  putAway: (rowId, at) => set((s) => ({ away: new Map(s.away).set(rowId, at) })),
}));

const { getState, setState } = useRemoteCanvasStore;
/** The last ask for each page: an answer to an older one is let go. */
const asks = new Map<string, symbol>();
/** The pages a panel shows now: never closed to make room. */
const showing = new Map<string, number>();

const put = (key: string, view: RemoteCanvasView | null) =>
  setState((s) => {
    const views = new Map(s.views);
    if (view) views.set(key, view);
    else views.delete(key);
    return { views };
  });

const closeThere = (client: Client, id: string | null) => (id ? client.call('computers.closeCanvas', { id }).then(() => {}, () => {}) : Promise.resolve());

/** Which pages to close when more than `kept` are open: the ones used longest ago that no panel shows. Pure, for its test. */
export function viewsToClose(views: ReadonlyArray<{ key: string; usedAt: number; shown: boolean }>, kept = CANVAS_PAGES_KEPT): string[] {
  const over = views.length - kept;
  return over <= 0 ? [] : views.filter((v) => !v.shown).sort((a, b) => a.usedAt - b.usedAt).slice(0, over).map((v) => v.key);
}

/**
 * Opens a canvas on its computer and a port to it here. Again for one that is open, it starts the canvas there when it
 * stopped and loads the page again; after that computer was away, the page stays when it is still at the same address.
 */
export async function openRemoteCanvas(client: Client, key: string, ask: RemoteCanvasAsk): Promise<void> {
  const mine = Symbol(key);
  asks.set(key, mine);
  const before = getState().views.get(key);
  const again = !!before?.id;
  put(key, { computerId: ask.computerId, id: null, url: before?.url ?? null, partition: before?.partition ?? null, opening: true, problem: null, stale: false, usedAt: Date.now() });
  await closeThere(client, before?.id ?? null);
  if (asks.get(key) !== mine) return;
  try {
    const opened = await client.call('computers.openCanvas', { computerId: ask.computerId, sessionId: ask.sessionId, canvas: ask.canvas });
    // Closed, or asked again, meanwhile.
    if (asks.get(key) !== mine) return void closeThere(client, opened.id);
    const same = before?.url === opened.url;
    put(key, { computerId: ask.computerId, id: opened.id, url: opened.url, partition: opened.partition, opening: false, problem: null, stale: false, usedAt: Date.now() });
    if (again && same) canvasPageElement(key)?.reload();
    const open = [...getState().views].map(([k, v]) => ({ key: k, usedAt: v.usedAt, shown: showing.has(k) || k === key }));
    for (const old of viewsToClose(open)) closeRemoteCanvas(client, old);
  } catch (e) {
    if (asks.get(key) !== mine) return;
    const error = e as Error & { code?: string };
    dropCanvasPage(key);
    put(key, { computerId: ask.computerId, id: null, url: null, partition: null, opening: false, problem: canvasProblem(error, ask.name, ask.computer), stale: false, usedAt: Date.now() });
  }
}

/** Its tab closed, or another page needs the room: its port here goes, and what it had open there. */
export function closeRemoteCanvas(client: Client | null, key: string): void {
  const view = getState().views.get(key);
  asks.delete(key);
  if (!view) return;
  put(key, null);
  dropCanvasPage(key);
  if (client) void closeThere(client, view.id);
}

/**
 * A session there went on under another id (/clear): its ports and its list are the new row's, so the pages stay as they
 * are. One still opening is left: its answer is for the old key, and the panel asks again under the new one.
 */
export function moveRemoteCanvases(from: string, to: string): void {
  const prefix = canvasPageKey(from, '');
  setState((s) => {
    const lists = new Map(s.lists);
    const list = lists.get(from);
    if (list) lists.set(to, list);
    lists.delete(from);
    const views = new Map([...s.views].map(([key, view]) => [key.startsWith(prefix) && !view.opening ? canvasPageKey(to, key.slice(prefix.length)) : key, view]));
    return { lists, views };
  });
}

/** Closes the ones no session here has open any more. */
export function keepRemoteCanvases(client: Client | null, open: ReadonlySet<string>): void {
  for (const key of getState().views.keys()) if (!open.has(key)) closeRemoteCanvas(client, key);
}

/** These computers went away (all of them without `gone`: the engine did), and every port to them with it. */
export function endRemoteCanvases(gone?: (computerId: string) => boolean): void {
  const { views } = getState();
  if (![...views.values()].some((v) => !v.stale && (gone?.(v.computerId) ?? true))) return;
  setState({
    views: new Map(
      [...views].map(([key, view]) => {
        if (gone && !gone(view.computerId)) return [key, view];
        asks.delete(key);
        return [key, { ...view, id: null, opening: false, problem: null, stale: true }];
      }),
    ),
  });
}

/** A panel shows this page now; returns what to call when it no longer does. */
export function showingRemoteCanvas(key: string): () => void {
  showing.set(key, (showing.get(key) ?? 0) + 1);
  return () => {
    const left = (showing.get(key) ?? 1) - 1;
    if (left > 0) showing.set(key, left);
    else showing.delete(key);
  };
}
