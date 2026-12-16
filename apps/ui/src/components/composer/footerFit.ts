/**
 * How the message box's own row gives way in a narrow pane (a canvas's chat, a split, a pop-out, a companion's
 * thread), by the width of the box (`@container/box` on the composer's root), never the window's. The buttons that
 * send, ask or stop never shrink, so the rest makes room in this order:
 *
 * 1. under 480px the words go and their icons stay (Send as a paper plane, Stop, Queue or Steer, the mods' "checked"
 *    shield); the word stays for screen readers and the tooltip names it (Ask already keeps only its icon under 600px);
 * 2. under 320px the attach buttons (image, screenshot, context, @) fold into one "+" menu.
 *
 * Written out in full so Tailwind finds the class names.
 */

/** A word on a button or chip in the row that gives way to its icon in a narrow box. */
export const FOOTER_WORD = '@max-[480px]/box:sr-only';
/** The icon that stands in for that word: shown only in a narrow box. */
export const FOOTER_WORD_ICON = 'hidden @max-[480px]/box:inline-flex';
/** The attach buttons in a row, until the box is too narrow for them. */
export const ATTACH_INLINE = 'flex items-center gap-0.5 @max-[320px]/box:hidden';
/** The "+" that holds the attach buttons in a very narrow box. */
export const ATTACH_FOLDED = 'hidden @max-[320px]/box:flex';
