import type { Duplex } from 'node:stream';
import type { Contract, HandlerContext, RemoteStreamRequest } from '@seshboard/protocol';
import { parseRemoteKey } from '../orchestrator/remoteStart.ts';

export type Viewer = Pick<HandlerContext<Contract>, 'emit' | 'onDispose'>;

/** A window that shows something there. `stream` is null while it is being opened (again). */
export interface View {
  stream: Duplex | null;
  closed: boolean;
  /** Ends the wait before the next try. */
  wake?: () => void;
  /** Something was typed in the terminal and nothing came back since, so a cut now can have lost it. */
  typed?: boolean;
}

export interface StreamViewsOptions {
  /** A stream to that computer. Rejects with its reason. */
  open(computerId: string, request: RemoteStreamRequest): Promise<Duplex>;
  /** How long to wait before a stream that was cut off is opened again (default 2 s). */
  retryMs?: number;
}

/** That computer said no for good: what it showed or its session is gone, Full access is, it doesn't know the request, or it sends what this version can't read. */
export const ENDED = new Set(['NOT_FOUND', 'FORBIDDEN', 'INVALID_PARAMS', 'UNREADABLE']);

/** What this computer's windows show of other computers over a stream each (#551), by `remote:<computer>:<id there>`. */
export class StreamViews {
  protected readonly views = new Map<Viewer, Map<string, View>>();

  constructor(protected readonly options: StreamViewsOptions) {}

  detach(key: string, viewer: Viewer): void {
    const shown = this.views.get(viewer);
    const view = shown?.get(key);
    if (!view) return;
    shown!.delete(key);
    close(view);
  }

  /** Ends the views of a computer that was removed here. */
  end(computerId: string): void {
    for (const [viewer, shown] of this.views) for (const key of [...shown.keys()]) if (parseRemoteKey(key)?.computerId === computerId) this.detach(key, viewer);
  }

  /** That computer can be asked again (it is back, or gives Full access): the views that wait try now. */
  retry(computerId: string): void {
    for (const shown of this.views.values()) for (const [key, view] of shown) if (parseRemoteKey(key)?.computerId === computerId) view.wake?.();
  }

  stop(): void {
    for (const shown of this.views.values()) for (const view of shown.values()) close(view);
    this.views.clear();
  }

  /** A new view for the window, in place of the one it had; it ends with the window. */
  protected add(key: string, viewer: Viewer): View {
    this.detach(key, viewer);
    let shown = this.views.get(viewer);
    if (!shown) {
      this.views.set(viewer, (shown = new Map()));
      viewer.onDispose(() => {
        for (const view of this.views.get(viewer)?.values() ?? []) close(view);
        this.views.delete(viewer);
      });
    }
    const view: View = { stream: null, closed: false };
    shown.set(key, view);
    return view;
  }

  /** Waits before the next try, until `retry` or the view closes. */
  protected pause(view: View): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, this.options.retryMs ?? 2_000);
      timer.unref();
      view.wake = () => (clearTimeout(timer), resolve());
    });
  }
}

export function close(view: View): void {
  view.closed = true;
  view.wake?.();
  view.stream?.destroy();
  view.stream = null;
}
