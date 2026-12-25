import { useChangesLayout } from '../components/changes/changesLayout.ts';
import { useFilesPanel } from './filesPanelStore.ts';
import { frontTab, useRightPanel } from './rightPanelStore.ts';
import { useTerminals } from './terminalsStore.ts';
import { useWebPreview } from './webPreviewStore.ts';

/**
 * Brings a session's message box back on screen before something is put in it: a panel at Full goes back to the side, and
 * a terminal that fills the view to its own size. Panels stay open, so in a pane too narrow for both the panel still covers it.
 */
export function showMessageBox(sessionId: string): void {
  useTerminals.getState().setMaximized(sessionId, false);
  // Changes' Full is the window's, not a session's: that of another session, in a split view, stays.
  if (frontTab(sessionId) === 'changes') useChangesLayout.getState().toggleExpanded(false);
  useRightPanel.getState().setFull(sessionId, false);
  if (useFilesPanel.getState().sessions.get(sessionId)?.full) useFilesPanel.getState().setFull(sessionId, false);
  if (useWebPreview.getState().full.has(sessionId)) useWebPreview.getState().setFull(sessionId, false);
}
