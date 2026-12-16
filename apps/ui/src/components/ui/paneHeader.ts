/** The 52px row of a pane header: the title and its controls, without the line under it. */
export const PANE_HEADER_ROW = 'flex h-13 shrink-0 items-center gap-3 overflow-hidden px-6 @max-[860px]:gap-2 @max-[860px]:px-4';

/**
 * The 52px header over a session, a remote session, a computer, a project or a view, with a line under it always, as the
 * browser's toolbar has: under the title bar it marks where the page starts. Shared so the headers stay in step.
 */
export const PANE_HEADER = `drag ${PANE_HEADER_ROW} border-b border-border`;

/**
 * A view header's second row (`ViewHeader`'s `toolbar`): its filters, under the title row and inside the same header,
 * the line under both. 28px controls (`SegmentedControl` md, `Select`, chips at `h-7`), the same side padding as the
 * title row, and they wrap in a narrow view. Not a drag handle, so the gaps between controls take clicks too.
 */
export const PANE_TOOLBAR = 'no-drag flex flex-wrap items-center gap-2 px-6 pb-3 @max-[860px]:px-4';
