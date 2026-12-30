import type { CanvasNotice } from '../canvasFrame/messages.ts';

/*
 * What the phone says about a canvas's page (docs/canvases.md, On a phone); what every device says of a canvas on another
 * computer is `remoteCanvases.ts` in the protocol. Pure, with tests.
 */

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
