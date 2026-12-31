import { REMOTE_CANVAS_UPLOAD, type RemoteContract, type RpcClient } from '@seshboard/protocol/remote-client';
import type { AppSays, CanvasAsk } from '../canvasFrame/messages.ts';
import { fromBase64, toBase64 } from './canvases.ts';

/** The most answers of a canvas read at once; the rest wait their turn (the computer refuses more than 64). */
const AT_ONCE = 32;

type Asks = Pick<RpcClient<RemoteContract>, 'call'>;

/**
 * What the page of one canvas asks, taken to that canvas on its computer: the handle is added here, so a page can't
 * name another. After a reconnect `use` gives the new connection and handle, and the page goes on.
 */
export class CanvasLine {
  private to: { client: Asks; handle: string } | null = null;
  private readonly asks = new Map<string, { cancelled: boolean; end: (() => void) | null }>();
  private readonly waiting: Array<() => void> = [];
  private running = 0;

  constructor(
    private readonly say: (message: AppSays, transfer: Transferable[]) => void,
    /** What a request gets while the computer is away. */
    private readonly away: () => string,
    /** You tapped or typed in the page just now: the computer lets it send a message (`host.send`) for a moment. */
    private readonly tapped: () => boolean = () => false,
  ) {}

  /** Null while the computer is away. */
  use(to: { client: Asks; handle: string } | null): void {
    this.to = to;
  }

  async ask({ id, method, path, headers, body }: CanvasAsk): Promise<void> {
    if (this.asks.has(id)) return;
    // Now, not once it is its turn.
    const tapped = this.tapped();
    const mine: { cancelled: boolean; end: (() => void) | null } = { cancelled: false, end: null };
    this.asks.set(id, mine);
    if (this.running >= AT_ONCE) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.running++;
    const { to } = this;
    try {
      if (mine.cancelled) return;
      if (!to) throw new Error(this.away());
      if (body && body.byteLength > REMOTE_CANVAS_UPLOAD) throw new Error('That is too much to send to a canvas from a phone');
      const answer = await to.client.call('canvases.request', { handle: to.handle, method, path, headers, body: body ? toBase64(body) : '', ...(tapped ? { tapped } : {}) });
      mine.end = () => void to.client.call('canvases.cancel', { handle: to.handle, request: answer.request }).catch(() => {});
      if (mine.cancelled) return void (answer.more && mine.end());
      const first = fromBase64(answer.body);
      this.say({ type: 'answer', id, status: answer.status, statusText: answer.statusText, headers: answer.headers, path: answer.path, elsewhere: answer.elsewhere, body: first, more: answer.more }, [first]);
      let { more } = answer;
      while (more) {
        const piece = await to.client.call('canvases.read', { handle: to.handle, request: answer.request });
        if (mine.cancelled) return;
        ({ more } = piece);
        // A live answer with nothing new yet.
        if (more && !piece.body) continue;
        const bytes = fromBase64(piece.body);
        this.say({ type: 'piece', id, body: bytes, more }, [bytes]);
      }
    } catch (error) {
      if (!mine.cancelled) this.say({ type: 'fail', id, message: (error as Error).message }, []);
    } finally {
      this.asks.delete(id);
      this.running--;
      this.waiting.shift()?.();
    }
  }

  cancel(id: string): void {
    const mine = this.asks.get(id);
    if (!mine || mine.cancelled) return;
    mine.cancelled = true;
    mine.end?.();
  }

  /** The page is gone: nothing it asked is anybody's any more. */
  clear(): void {
    for (const id of [...this.asks.keys()]) this.cancel(id);
  }
}
