import { createHash, randomUUID } from 'node:crypto';
import type { Duplex } from 'node:stream';
import { keptPort, localPreviewUrl, remoteCanvasPartition, RpcError, type Contract, type ParamsOf, type RemoteContract, type ResultOf } from '@seshboard/protocol';
import { openPort, type LocalPort } from './portForwards.ts';

type Method = 'canvases.open' | 'canvases.close';

export interface RemoteCanvasViewsOptions {
  ask<M extends Method>(computerId: string, method: M, params: ParamsOf<RemoteContract, M>): Promise<ResultOf<RemoteContract, M>>;
  /** A connection to an open canvas's page there. */
  stream(computerId: string, handle: string): Promise<Duplex>;
  /** A port this computer needs itself: never opened for a canvas. */
  ownPort?(): number | null;
  log(message: string): void;
  nameOf(computerId: string): string;
}

/** The most canvases of other computers open here at once: more than fit on a screen. */
const MAX_VIEWS = 16;

interface View {
  computerId: string;
  handle: string;
  port: LocalPort;
}

/**
 * The canvases of other computers that windows here show (docs/canvases.md, On another device). Each runs on its own
 * computer. Here it is one port on loopback, whose connections go to that canvas's page and nowhere else, open while a
 * window shows it.
 */
export class RemoteCanvasViews {
  private readonly views = new Map<string, View>();
  private readonly windows = new WeakMap<object, Set<string>>();
  /** The port each canvas had here last, and the one it had there then: opened again, its page finds the same address. */
  private readonly had = new Map<string, { here: number; there: number }>();

  constructor(private readonly options: RemoteCanvasViewsOptions) {}

  async open(computerId: string, sessionId: string, canvas: string, window: { onDispose(cleanup: () => void): void }): Promise<ResultOf<Contract, 'computers.openCanvas'>> {
    if (this.views.size >= MAX_VIEWS) throw new RpcError('UNAVAILABLE', 'Close a canvas of another computer first: too many are open');
    const opened = await this.options.ask(computerId, 'canvases.open', { sessionId, canvas });
    const there = localPreviewUrl(`${opened.origin}/`);
    const wanted = there ? Number(new URL(there).port) : 0;
    const which = `${computerId}\0${canvas}`;
    const had = this.had.get(which);
    const first = had?.there === wanted ? had.here : wanted;
    try {
      // The port it had here last, or else the port it has there, when it is free here: a page that names its own address in full then still finds it.
      const local = await openPort(!first || keptPort(first) || first === this.options.ownPort?.() ? 0 : first, () => this.options.stream(computerId, opened.handle));
      const id = randomUUID();
      this.had.set(which, { here: local.port, there: wanted });
      this.views.set(id, { computerId, handle: opened.handle, port: local });
      let mine = this.windows.get(window);
      if (!mine) {
        this.windows.set(window, (mine = new Set()));
        const all = mine;
        window.onDispose(() => all.forEach((view) => this.close(view)));
      }
      mine.add(id);
      this.options.log(`opened port ${local.port} here for the canvas "${opened.canvas.name}" on ${this.options.nameOf(computerId)}`);
      // Set part by part: the path is that computer's, and must not become another address.
      const url = new URL(`http://127.0.0.1:${local.port}`);
      const page = new URL(opened.path.startsWith('/') ? `http://canvas.invalid${opened.path}` : 'http://canvas.invalid/');
      url.pathname = page.pathname;
      url.search = page.search;
      url.hash = page.hash;
      return { id, url: url.href, title: opened.title, partition: remoteCanvasPartition(createHash('sha256').update(which).digest('hex').slice(0, 32)), canvas: opened.canvas };
    } catch (error) {
      void this.options.ask(computerId, 'canvases.close', { handle: opened.handle }).catch(() => {});
      throw error;
    }
  }

  close(id: string): void {
    const view = this.views.get(id);
    if (!view) return;
    this.views.delete(id);
    view.port.close();
    void this.options.ask(view.computerId, 'canvases.close', { handle: view.handle }).catch(() => {});
  }

  /** That computer went away, or no longer knows this one: what it had open is gone there too. */
  end(computerId: string): void {
    for (const [id, view] of this.views) {
      if (view.computerId !== computerId) continue;
      this.views.delete(id);
      view.port.close();
    }
  }

  stop(): void {
    for (const view of this.views.values()) view.port.close();
    this.views.clear();
  }
}
