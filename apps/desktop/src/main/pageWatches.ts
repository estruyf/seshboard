import type { BrowserToolResult } from '@seshboard/protocol/bridge';
import type { PageDebuggers } from './pageDebugger.ts';
import { PageStream, type StreamedPage } from './pageStream.ts';

/** How often the agent's page is looked up again, and kept drawn. */
const FOLLOW_MS = 2_000;
/** How long a page may take to draw its first picture. */
const DRAW_MS = 5_000;
/** How long to wait for the page to change before saying nothing did, and how long after the last question to stop. */
const NEXT_MS = 10_000;
/** How long something done in the page may wait for a look. */
const LOOK_MS = 1_000;

export const NOT_DRAWN = 'The page did not draw a picture. Its window can be minimized, or that computer locked.';

export const OFF = 'The browser is off there.';

export const CRASHED = 'The page crashed there.';

const fail = (text: string): BrowserToolResult => ({ text, error: true });

/** A page someone watches from another computer. */
interface Live {
  /** The number of `last`, 0 before the first. */
  frame: number;
  last: BrowserToolResult;
  /** Questions waiting for an answer now. */
  asking: number;
  stream: PageStream | null;
  startedAt: number;
  /** The stream gave a picture. */
  drew: boolean;
  /** Where the page was when the last look found it the agent's. */
  at: string | null;
  /** A picture of the page somewhere else, until the next look. */
  held: string | null;
  /** Looks now. */
  look: () => void;
  /** Called at each new picture or reason. */
  heard: Set<() => void>;
  idle?: ReturnType<typeof setTimeout>;
}

export interface PageWatchesDeps {
  /** The browser, and agents in it, are on in the settings. */
  enabled(): boolean;
  /** The page a session's agent works in, drawn; or what someone who looks from another computer is told. */
  find(sessionId: string): Promise<{ page: StreamedPage } | BrowserToolResult>;
  debuggers: PageDebuggers;
  addressOf(page: StreamedPage): string;
}

/** The pages watched live from other computers, by session: whoever watches the same one shares its pictures. */
export class PageWatches {
  private readonly lives = new Map<string, Live>();
  /** Numbers every picture and reason, so a reader's `after` stays right when watching starts over. */
  private frames = 0;

  constructor(private readonly deps: PageWatchesDeps) {}

  /** The pictures of a session's page now, null while there are none. */
  stream(sessionId: string): PageStream | null {
    return this.lives.get(sessionId)?.stream ?? null;
  }

  /** Whether that page is where a look found it the agent's, as its pictures are. When it went on, a look says so first. */
  async agents(sessionId: string): Promise<boolean> {
    const until = Date.now() + LOOK_MS;
    for (;;) {
      const it = this.lives.get(sessionId);
      if (!it?.stream || it.stream.page.isDestroyed()) return false;
      if (this.deps.addressOf(it.stream.page) === it.at) return true;
      if (Date.now() >= until) return false;
      it.look();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  /** The next picture of that page (`WatchNext`), or the last one again when nothing changed for a while. */
  async next(sessionId: string, after: number): Promise<BrowserToolResult> {
    const it = this.lives.get(sessionId) ?? this.begin(sessionId);
    clearTimeout(it.idle);
    it.asking++;
    try {
      if (it.frame <= after) {
        let hear = () => {};
        const next = new Promise<void>((resolve) => it.heard.add((hear = resolve)));
        it.stream?.more();
        const late = setTimeout(hear, NEXT_MS);
        await next;
        clearTimeout(late);
        it.heard.delete(hear);
      }
      if (this.deps.enabled()) return { ...it.last, frame: it.frame || after };
      // Turned off since the last look: no picture goes out, and one comes by itself when it is on again.
      drop(it);
      return { ...fail(OFF), frame: it.frame || after };
    } finally {
      it.asking--;
      if (!it.asking && this.lives.get(sessionId) === it) {
        it.idle = setTimeout(() => {
          this.lives.delete(sessionId);
          // Now, not at the next look: by then someone can watch the page again, over the same connection.
          drop(it);
        }, NEXT_MS);
      }
    }
  }

  /** Watches a session's agent's page until nobody asks any more: the tab it works in now, wherever it goes. */
  private begin(sessionId: string): Live {
    const it: Live = { frame: 0, last: { text: '' }, asking: 0, stream: null, startedAt: 0, drew: false, at: null, held: null, look: () => {}, heard: new Set() };
    this.lives.set(sessionId, it);
    const say = (result: BrowserToolResult) => {
      it.last = result;
      it.frame = ++this.frames;
      for (const hear of it.heard) hear();
    };
    /** Something other than a picture, said once. */
    const sayOnce = (result: BrowserToolResult) => {
      if (!it.frame || it.last.image || it.last.text !== result.text) say(result);
    };
    const show = (page: StreamedPage, data: string) => {
      it.drew = true;
      // Older than this one, or the same.
      it.held = null;
      say({ text: '', image: { data, mimeType: 'image/jpeg' }, url: this.deps.addressOf(page) });
    };
    const follow = async () => {
      // Read before the look: an address typed in the tab makes it the person's own before the page is there.
      const before = it.stream && !it.stream.page.isDestroyed() ? this.deps.addressOf(it.stream.page) : null;
      const found = await this.deps.find(sessionId);
      if (this.lives.get(sessionId) !== it) return;
      if (!('page' in found)) return drop(it), sayOnce(found);
      const { page } = found;
      it.at = it.stream?.page === page ? before : this.deps.addressOf(page);
      // Its last picture would pass for live. Seshboard reloads a crashed page a few times, and then this goes on.
      if (page.isCrashed()) return drop(it), sayOnce(fail(CRASHED));
      if (it.stream?.page !== page || !it.stream.live) {
        // After /clear the page is watched under the session's new id too: the old watching, ending later, would stop this picture.
        const again = it.stream?.page === page && !it.drew;
        for (const other of this.lives.values()) if (other === it || other.stream?.page === page) drop(other);
        // Every start refused is one long wait for a picture, not a new one each time.
        if (!again) it.startedAt = Date.now();
        it.drew = false;
        it.stream = PageStream.start(page, this.deps.debuggers, (data) => {
          if (this.deps.addressOf(page) === it.at) return show(page, data);
          // Somewhere else: it can be the person's own tab now, so nothing goes out before the next look.
          it.held = data;
          it.look();
        });
      }
      if (it.held && this.deps.addressOf(page) === it.at) {
        show(page, it.held);
      }
      if (!it.stream) sayOnce(fail('The page’s developer tools are open there.'));
      else if (!it.drew && Date.now() - it.startedAt > DRAW_MS) sayOnce(fail(NOT_DRAWN));
    };
    void (async () => {
      while (this.lives.get(sessionId) === it) {
        const asked = new Promise<void>((resolve) => (it.look = resolve));
        await follow().catch((error: Error) => {
          if (this.lives.get(sessionId) !== it) return;
          drop(it);
          sayOnce(fail(`The page can’t be watched: ${error.message}`));
        });
        let due: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([asked, new Promise((resolve) => (due = setTimeout(resolve, FOLLOW_MS)))]);
        clearTimeout(due);
      }
    })();
    return it;
  }
}

function drop(it: Live): void {
  it.stream?.stop();
  it.stream = null;
  it.held = null;
}
