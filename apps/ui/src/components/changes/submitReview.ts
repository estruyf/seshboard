import { joinPath, MAX_CONTEXT_ITEMS } from '@seshboard/protocol/client';
import { useDiffComments } from '../../state/diffCommentsStore.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { showMessageBox } from '../../state/showMessageBox.ts';
import { toast } from '../../state/toastStore.ts';
import { relativeTo } from '../composer/contextItems.ts';
import { fromFolder, reviewDraft } from './diffComments.ts';

/**
 * Submit in Changes (and the palette's Submit review comments): the session's comments go in its message box as one
 * item under a short prompt, and leave Changes. Nothing is sent: you read it and send it, and sending while Claude
 * works puts it in Up next like any message. False when there was nothing to submit or the box has no room.
 */
export function submitReview(sessionId: string, cwd: string | null): boolean {
  const comments = useDiffComments.getState().comments[sessionId] ?? [];
  if (comments.length === 0) return false;
  const drafts = useDrafts.getState();
  if ((drafts.drafts[sessionId]?.context?.length ?? 0) >= MAX_CONTEXT_ITEMS) {
    toast(`The message box holds up to ${MAX_CONTEXT_ITEMS} items. Remove one, then submit again.`, { tone: 'error' });
    return false;
  }
  const draft = reviewDraft(comments, (comment) => relativeTo(joinPath(comment.root, comment.path), cwd));
  showMessageBox(sessionId);
  drafts.addContext(sessionId, [draft.item]);
  drafts.requestQuote(sessionId, draft.text, { plain: true });
  useDiffComments.getState().clear(sessionId);
  return true;
}

/**
 * Submit for a session on another computer: its message box has no items, so the comments go in it as text, with
 * the files from the session's own `folder` in the checkout: as it is now, or as it was when the comment was written while
 * that isn't read yet. An older Seshboard doesn't say which it is.
 */
export function submitReviewThere(sessionId: string, draftKey: string, folder?: string): void {
  const comments = useDiffComments.getState().comments[sessionId] ?? [];
  if (comments.length === 0) return;
  const { text, item } = reviewDraft(comments, (comment) => fromFolder(comment.path, folder ?? comment.folder ?? ''));
  showMessageBox(sessionId);
  useDrafts.getState().requestQuote(draftKey, `${text}\n\n${item.text}`, { plain: true });
  useDiffComments.getState().clear(sessionId);
}
