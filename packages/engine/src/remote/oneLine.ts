/** Control characters, line and paragraph separators, and the invisible ones that reorder or hide text (bidi, zero-width). */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g;
/** Half of a surrogate pair without its other half. */
const LONE_HALF = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/**
 * Text from another computer (its name, an error it sent) on one line of this computer's log or screen: hidden
 * characters become spaces, so it can't start a line of its own, send escape codes to a terminal or reorder the
 * line, and it is cut at `max` characters (never inside a pair), with … when cut.
 */
export function oneLine(text: string, max = 200): string {
  const long = text.length > max;
  // Cut first: the text may be megabytes, and each replacement keeps the length.
  let kept = long ? text.slice(0, max - 1) : text;
  if (long && /[\ud800-\udbff]$/.test(kept)) kept = kept.slice(0, -1);
  const flat = kept.replace(HIDDEN, ' ').replace(LONE_HALF, '\ufffd');
  return long ? `${flat}…` : flat;
}
