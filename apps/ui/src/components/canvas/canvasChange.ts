import { canvasSessionKey, type ContextItem } from '@seshboard/protocol/client';
import { openCanvasView, useCanvasView } from '../../state/canvasViewStore.ts';
import { newDraftKey } from '../../state/drafts.ts';
import { useDrafts } from '../../state/draftsStore.ts';

/**
 * Change one of your canvases with an agent (docs/canvases.md): the canvas across the main area, and the message box
 * beside it on a new session in the canvas's own folder, with `items` as chips and `text` in the box. Nothing is sent.
 * From Settings › Canvases too (Ask the agent to merge), so it opens the canvas first.
 */
export function openCanvasChange(canvas: { id: string; dir: string }, items: readonly ContextItem[], text?: string): void {
  openCanvasView(canvas.id);
  const view = useCanvasView.getState();
  view.setPaneHidden(canvas.id, false);
  view.setPaneProject(canvas.id, canvas.dir);
  view.setChat(canvasSessionKey(canvas.id, canvas.dir), 'new');
  const key = newDraftKey(canvas.dir);
  // The session works in that folder, so the folder's own chip says nothing more.
  const chips = items.filter((item) => !(item.kind === 'file' && item.path === canvas.dir));
  if (chips.length) useDrafts.getState().addContext(key, chips);
  if (text?.trim()) useDrafts.getState().requestQuote(key, text, { plain: true });
  else useDrafts.getState().requestFocus(key);
}

/** The first words of a merge: the other version's folder is a chip, and the agent says when to keep the result. */
export const mergeText = (name: string, device: string): string =>
  `Merge the version of the canvas "${name}" from ${device} (the folder in the chip) into this one. Keep what each version changed. When you are done, tell me to choose Keep this one in the canvas's sync notice.`;
