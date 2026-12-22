import type { HighlightColour } from '@seshboard/protocol/client';

/**
 * Each colour's text class, for a block's title, a chip or a swatch. Theme tokens only, so a block reads in light and
 * dark and in every theme. Written out, so Tailwind finds every class.
 */
export const HIGHLIGHT_TEXT: Record<HighlightColour, string> = {
  link: 'text-link',
  ok: 'text-ok',
  caution: 'text-caution',
  warn: 'text-warn',
  error: 'text-error',
  decision: 'text-decision',
  muted: 'text-muted',
};

/** A colour's swatch (the colour picker in New block) and the bar of a chip. */
export const HIGHLIGHT_FILL: Record<HighlightColour, string> = {
  link: 'bg-link',
  ok: 'bg-ok',
  caution: 'bg-caution',
  warn: 'bg-warn',
  error: 'bg-error',
  decision: 'bg-decision',
  muted: 'bg-muted',
};

/** A chip's tint (Settings' list of blocks). */
export const HIGHLIGHT_TINT: Record<HighlightColour, string> = {
  link: 'bg-link/10',
  ok: 'bg-ok/10',
  caution: 'bg-caution/10',
  warn: 'bg-warn/10',
  error: 'bg-error/10',
  decision: 'bg-decision/10',
  muted: 'bg-text/6',
};

/** The colours in the order New block offers them, with their names for screen readers. */
export const COLOUR_NAMES: Record<HighlightColour, string> = {
  caution: 'Orange',
  decision: 'Purple',
  link: 'Blue',
  ok: 'Green',
  muted: 'Grey',
  error: 'Red',
  warn: 'Pink',
};
