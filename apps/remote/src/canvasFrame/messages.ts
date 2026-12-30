/*
 * What the app and the frame of a canvas say to each other. The frame's side is the canvas's: code an agent wrote,
 * which can send anything. So the app reads each message through `saidByFrame`, and all it does for one is ask that same
 * canvas for a path, show a line, or offer a link you then tap in the app itself.
 */

/** One request, as `canvases.request` takes it, with an id of the frame's own. */
export interface CanvasAsk {
  id: string;
  method: string;
  path: string;
  headers: Array<[string, string]>;
  body: ArrayBuffer | null;
}

/** Something the canvas tried that a phone doesn't give. */
export const CANVAS_NOTICES = ['live', 'dialog', 'frame', 'worker', 'download', 'elsewhere', 'error'] as const;
export type CanvasNotice = (typeof CANVAS_NOTICES)[number];

export type FrameSays =
  | { type: 'ready' }
  | ({ type: 'ask' } & CanvasAsk)
  | { type: 'cancel'; id: string }
  /** The page is there to look at. */
  | { type: 'shown' }
  /** The page couldn't be had. */
  | { type: 'failed'; message: string }
  | { type: 'link'; url: string }
  | { type: 'notice'; notice: CanvasNotice; detail: string };

export type AppSays =
  | { type: 'start'; origin: string; path: string; css: string; dark: boolean }
  | { type: 'theme'; css: string; dark: boolean }
  | { type: 'answer'; id: string; status: number; statusText: string; headers: Array<[string, string]>; path: string; elsewhere: string | null; body: ArrayBuffer; more: boolean }
  | { type: 'piece'; id: string; body: ArrayBuffer; more: boolean }
  | { type: 'fail'; id: string; message: string };

const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;

/** A message from the frame, or null for one that isn't. */
export function saidByFrame(data: unknown): FrameSays | null {
  if (typeof data !== 'object' || data === null) return null;
  const m = data as Record<string, unknown>;
  switch (m.type) {
    case 'ready':
    case 'shown':
      return { type: m.type };
    case 'failed':
      return isText(m.message, 100_000) ? { type: 'failed', message: m.message.slice(0, 300) } : null;
    case 'cancel':
      return isText(m.id, 100) ? { type: 'cancel', id: m.id } : null;
    case 'link': {
      if (!isText(m.url, 8_192)) return null;
      try {
        const url = new URL(m.url);
        return ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol) ? { type: 'link', url: url.href } : null;
      } catch {
        return null;
      }
    }
    case 'notice':
      return (CANVAS_NOTICES as readonly unknown[]).includes(m.notice) && isText(m.detail, 100_000) ? { type: 'notice', notice: m.notice as CanvasNotice, detail: m.detail.slice(0, 200) } : null;
    case 'ask': {
      if (!isText(m.id, 100) || !isText(m.method, 20) || !isText(m.path, 8_192) || !(m.body === null || m.body instanceof ArrayBuffer)) return null;
      if (!Array.isArray(m.headers) || m.headers.length > 100 || !m.headers.every((h) => Array.isArray(h) && h.length === 2 && isText(h[0], 200) && isText(h[1], 8_192))) return null;
      return { type: 'ask', id: m.id, method: m.method, path: m.path, headers: m.headers as Array<[string, string]>, body: m.body };
    }
    default:
      return null;
  }
}
