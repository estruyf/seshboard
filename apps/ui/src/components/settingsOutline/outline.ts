/**
 * The outline of a Settings page: its sections, listed under the page in the list on the left, with the one on screen
 * marked. Pure, for testing; `useSettingsOutline` reads the page and `PageOutline` draws it.
 */

/** How far below the top of the scroll area a section's heading may be and still count as the one being read. */
export const READING_LINE = 96;

/**
 * The section being read: the last one whose heading has passed the reading line. At the very bottom of the page,
 * the last section, which may be too short ever to reach the line. Before the first heading, the first.
 */
export function activeSection(tops: readonly number[], atBottom: boolean): number {
  if (!tops.length) return -1;
  if (atBottom) return tops.length - 1;
  let current = 0;
  tops.forEach((top, i) => {
    if (top <= READING_LINE) current = i;
  });
  return current;
}

/** An outline shows only for a page with more than one section. */
export const showsOutline = (count: number): boolean => count > 1;
