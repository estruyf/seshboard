import type { DebuggedPage, PageDebuggers } from './pageDebugger.ts';
import { PageDrag } from './pageDrag.ts';

/** The slice of a page's `WebContents` this needs. */
export interface StreamedPage extends DebuggedPage {
  isCrashed(): boolean;
  readonly debugger: DebuggedPage['debugger'] & {
    sendCommand(method: string, params?: object): Promise<unknown>;
    on(event: 'message', listener: (event: unknown, method: string, params: unknown) => void): unknown;
    off(event: 'message', listener: (event: unknown, method: string, params: unknown) => void): unknown;
    off(event: 'detach', listener: () => void): unknown;
  };
}

/** The same size and quality as the agent's screenshots, about. */
const CAST = { format: 'jpeg', quality: 70, maxWidth: 1280, maxHeight: 1280 };

/**
 * A page's pictures as it changes, for someone who watches it from another computer (docs/browser.md, Watching a page
 * that isn't on screen). Chromium makes a few and waits until they are acknowledged, which `more` does once the last
 * one was taken: a page that moves all the time costs no more than its reader can use.
 */
export class PageStream {
  /** False once it stopped, or something else cut it off. */
  live = true;
  /** The connection is there, also once the pictures stopped: dragging has to be given back then. */
  private attached = true;
  /** The page's own size in the last picture, which is smaller for a large page. */
  view = { width: 0, height: 0 };
  /** What the page drags for someone who took it over. */
  readonly drag = new PageDrag((method, params) => this.send(method, params));
  /** The pictures that came since the last `more`, by Chromium's number. */
  private waiting: number[] = [];

  /** Starts at once. Null while something else holds the page's DevTools connection. */
  static start(page: StreamedPage, debuggers: PageDebuggers, onPicture: (jpeg: string) => void): PageStream | null {
    const release = debuggers.take(page);
    return release && new PageStream(page, release, onPicture);
  }

  private constructor(
    readonly page: StreamedPage,
    private readonly release: () => void,
    private readonly onPicture: (jpeg: string) => void,
  ) {
    page.debugger.on('message', this.onMessage);
    page.debugger.once('detach', this.onDetach);
    this.send('Page.startScreencast', CAST);
  }

  /** The last picture was taken: the next one may come, as soon as the page changes. */
  more(): void {
    const taken = this.waiting;
    this.waiting = [];
    for (const sessionId of taken) this.send('Page.screencastFrameAck', { sessionId });
    // Chromium drops what changes while several wait, also the last change before the page stands still. Starting again
    // gives the page as it is now. Not without the stop: then now and then nothing comes.
    if (taken.length < 2) return;
    this.send('Page.stopScreencast');
    this.send('Page.startScreencast', CAST);
  }

  stop(): void {
    this.drag.end();
    this.send('Page.stopScreencast');
    this.live = this.attached = false;
    if (!this.page.isDestroyed()) {
      this.page.debugger.off('message', this.onMessage);
      this.page.debugger.off('detach', this.onDetach);
    }
    this.release();
  }

  private readonly onDetach = () => {
    this.live = this.attached = false;
  };

  private readonly onMessage = (_event: unknown, method: string, params: unknown) => {
    if (method === 'Input.dragIntercepted') return this.drag.started((params as { data: object }).data);
    if (method !== 'Page.screencastFrame') return;
    const { data, sessionId, metadata } = params as { data: string; sessionId: number; metadata: { deviceWidth: number; deviceHeight: number } };
    this.view = { width: metadata.deviceWidth, height: metadata.deviceHeight };
    this.waiting.push(sessionId);
    this.onPicture(data);
  };

  /**
   * A page that goes away fails its commands: the stream ends by `live` then. So it does when Chromium refuses the start,
   * as it does while the page moves to another site: no picture would come any more, and only a new stream brings them back.
   */
  private async send(method: string, params?: object): Promise<void> {
    if (!this.attached || this.page.isDestroyed()) return;
    await this.page.debugger.sendCommand(method, params).catch(() => {
      if (method === 'Page.startScreencast') this.live = false;
    });
  }
}
