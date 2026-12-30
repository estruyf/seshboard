import type { RemoteCanvas } from '@seshboard/protocol/remote-client';
import type { CanvasNotice } from '../canvasFrame/messages.ts';

/*
 * What the phone says about the canvases of a computer (docs/canvases.md, On a phone). Pure, with tests.
 */

export interface CanvasProblem {
  title: string;
  line: string;
  /** Whether asking again from here can help; else it is done on the computer. */
  retry: boolean;
}

/** Why a canvas doesn't open, by what its computer answered. */
export function canvasProblem(error: { code?: string; message: string }, name: string, computer: string): CanvasProblem {
  switch (error.code) {
    case 'UNTRUSTED':
      return { title: `Trust ${name} on ${computer} first`, line: `A canvas is code that runs on ${computer}. Open it in Seshboard there, look at it and choose Trust. Then it opens here too.`, retry: false };
    case 'HELD':
      return { title: `${name} is stopped`, line: `It was stopped on ${computer}. Start it again in Seshboard there.`, retry: false };
    case 'NEEDS_PROJECT':
      return { title: `${name} needs a project`, line: `Open it in Seshboard on ${computer} and pick the project it works on.`, retry: false };
    case 'NOT_FOUND':
      return { title: `${name} isn’t there any more`, line: `It was removed on ${computer}, or this chat no longer has it.`, retry: true };
    case 'METHOD_NOT_FOUND':
      return { title: `Update Seshboard on ${computer}`, line: 'The version there can’t show its canvases on another device yet.', retry: false };
    default:
      return { title: `${name} didn’t open`, line: error.message, retry: true };
  }
}

/** A canvas that ended while it was open, from the computer's list; null while it runs. */
export function canvasEnded(canvas: RemoteCanvas | null, computer: string): { line: string; retry: boolean } | null {
  if (!canvas) return { line: `This canvas was removed on ${computer}.`, retry: false };
  if (canvas.held) return { line: `This canvas was stopped on ${computer}. Start it again there.`, retry: false };
  if (!canvas.trusted) return { line: `This canvas changed. Trust it again on ${computer}.`, retry: false };
  if (canvas.state === 'failed') return { line: `This canvas stopped on ${computer}${canvas.error ? `: ${canvas.error.split('\n')[0]}` : ' because of an error'}.`.replace(/\.\.$/, '.'), retry: true };
  if (canvas.state === 'stopped') return { line: `This canvas stopped on ${computer}.`, retry: true };
  return null;
}

/** The line under a canvas's name in the list. */
export function canvasRowLine(canvas: RemoteCanvas, computer: string): string {
  if (canvas.needsProject) return `Pick its project on ${computer} first`;
  if (!canvas.trusted) return `Trust it on ${computer} first`;
  if (canvas.held) return `Stopped on ${computer}`;
  return [canvas.project, canvas.description].filter(Boolean).join(' · ') || `On ${computer}`;
}

/** Something a canvas tried that a phone doesn't give, in words. */
export function canvasNoticeLine(notice: CanvasNotice, detail: string, computer: string): string {
  switch (notice) {
    case 'live':
      return 'This canvas’s live updates don’t work on a phone. Reload to see what changed.';
    case 'dialog':
      return detail ? `This canvas asks in a way a phone can’t show: “${detail}” Do that on ${computer}.` : `This canvas asks in a way a phone can’t show. Do that on ${computer}.`;
    case 'frame':
      return `A part of this canvas is a page of its own, which only shows on ${computer}.`;
    case 'worker':
      return `A part of this canvas works in the background, which only runs on ${computer}.`;
    case 'download':
      return `Downloads of a canvas only work on ${computer}.`;
    case 'elsewhere':
      return `This canvas loads something from another site, which only works on ${computer}.`;
    case 'error':
      return `Something in this canvas went wrong: ${detail}`;
  }
}

/**
 * A link a canvas asked to open, for a line with a button, or null for one this app doesn't offer: its own site, where
 * an address could pair or open something.
 */
export function canvasLink(url: string, site: string): { url: string; label: string } | null {
  let to: URL;
  try {
    to = new URL(url);
  } catch {
    return null;
  }
  if (to.origin === site) return null;
  return { url: to.href, label: to.protocol === 'mailto:' || to.protocol === 'tel:' ? to.pathname : to.host };
}

export function toBase64(bytes: ArrayBuffer): string {
  const all = new Uint8Array(bytes);
  let binary = '';
  // In parts: a call takes only so many arguments.
  for (let i = 0; i < all.length; i += 0x8000) binary += String.fromCharCode(...all.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function fromBase64(text: string): ArrayBuffer {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
