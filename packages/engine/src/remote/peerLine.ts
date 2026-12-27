/**
 * Control characters, line and paragraph separators, and the invisible ones that reorder or hide text (bidi marks,
 * zero-width space, word joiner). The joiners (U+200C, U+200D) stay: emoji and some scripts need them, and they move nothing.
 */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
/** Half of a surrogate pair without its other half. */
const LONE_HALF = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/**
 * Text from another computer (its name, an error it sent) on one line of this computer's log or screen: hidden
 * characters become spaces, so it can't start a line of its own, send escape codes to a terminal or reorder the
 * line, and it is cut at `max` characters (never inside a pair), with … when cut.
 */
export function peerLine(text: string, max = 200): string {
  if (max < 1) return '';
  const long = text.length > max;
  // Cut first: the text may be megabytes, and each replacement keeps the length.
  let kept = long ? text.slice(0, max - 1) : text;
  if (long && /[\ud800-\udbff]$/.test(kept)) kept = kept.slice(0, -1);
  const flat = kept.replace(HIDDEN, ' ').replace(LONE_HALF, '\ufffd');
  return long ? `${flat}…` : flat;
}
