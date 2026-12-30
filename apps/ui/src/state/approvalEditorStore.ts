import { create } from 'zustand';
import type { ApprovalEditor } from '@seshboard/protocol/client';
import { showInMain } from './popoutsStore.ts';

/**
 * Open in editor on an approval card (docs/seshboard-tools.md): which card's draft is open in which editor. Saving
 * there answers the card with what was saved; closing it without saving denies it (`ApprovalEditorHost`).
 */
export interface ApprovalEditorRequest {
  requestId: string;
  sessionId: string;
  editor: ApprovalEditor;
  /** The card's draft: `{ root, isNew, value }`, `value` as the editor reads a saved one. */
  draft: unknown;
}

export const useApprovalEditor = create<{ open: ApprovalEditorRequest | null }>(() => ({ open: null }));

/** The editors are the main window's: from a session's own window, the draft opens there. */
export function openApprovalEditor(request: ApprovalEditorRequest): void {
  if (showInMain({ kind: 'approval-editor', request })) return;
  useApprovalEditor.setState({ open: request });
}

export function closeApprovalEditor(): void {
  useApprovalEditor.setState({ open: null });
}
