import type { AppSays, CanvasAsk } from './messages.ts';

/** An answer of the canvas, its body as it comes in. */
export interface CanvasAnswer {
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  /** Where it ended, after the canvas's own redirects. */
  path: string;
  /** It leads somewhere that isn't the canvas; nothing went there. */
  elsewhere: string | null;
  body: ReadableStream<Uint8Array>;
}

export type Send = (message: ({ type: 'ask' } & CanvasAsk) | { type: 'cancel'; id: string }) => void;

/** Requests to the canvas as messages, and their answers put together again. */
export function createBridge(send: Send, prefix: string) {
  let last = 0;
  interface Waiting {
    resolve(answer: CanvasAnswer): void;
    reject(error: Error): void;
    body: ReadableStreamDefaultController<Uint8Array> | null;
  }
  const waiting = new Map<string, Waiting>();

  const add = (id: string, one: Waiting, bytes: ArrayBuffer, more: boolean) => {
    if (bytes.byteLength) one.body?.enqueue(new Uint8Array(bytes));
    if (more) return;
    waiting.delete(id);
    one.body?.close();
  };

  return {
    ask(asked: Omit<CanvasAsk, 'id'>, signal?: AbortSignal | null): Promise<CanvasAnswer> {
      const id = `${prefix}${++last}`;
      return new Promise((resolve, reject) => {
        const stop = () => {
          const one = waiting.get(id);
          if (!one) return;
          waiting.delete(id);
          send({ type: 'cancel', id });
          const error = new DOMException('The operation was aborted.', 'AbortError');
          one.reject(error);
          one.body?.error(error);
        };
        if (signal?.aborted) return reject(new DOMException('The operation was aborted.', 'AbortError'));
        signal?.addEventListener('abort', stop, { once: true });
        waiting.set(id, { resolve, reject, body: null });
        send({ type: 'ask', id, ...asked });
      });
    },
    /** Takes a message of the app's that is about one of these; false for any other. */
    take(message: AppSays): boolean {
      if (!('id' in message)) return false;
      const one = waiting.get(message.id);
      if (!one) return message.id.startsWith(prefix);
      if (message.type === 'fail') {
        waiting.delete(message.id);
        const error = new TypeError(message.message);
        one.reject(error);
        one.body?.error(error);
      } else if (message.type === 'piece') add(message.id, one, message.body, message.more);
      else {
        const { id } = message;
        const body = new ReadableStream<Uint8Array>({
          start: (controller) => void (one.body = controller),
          cancel: () => {
            if (waiting.delete(id)) send({ type: 'cancel', id });
          },
        });
        one.resolve({ status: message.status, statusText: message.statusText, headers: message.headers, path: message.path, elsewhere: message.elsewhere, body });
        add(id, one, message.body, message.more);
      }
      return true;
    },
  };
}

export const bytesOf = async (body: ReadableStream<Uint8Array>): Promise<ArrayBuffer> => new Response(body).arrayBuffer();
export const typeOf = (answer: Pick<CanvasAnswer, 'headers'>): string => answer.headers.find(([name]) => name === 'content-type')?.[1] ?? '';
