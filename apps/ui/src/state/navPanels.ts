import { canvasOfTab, rightPanel, type RightTab } from '../components/ask/askWidth.ts';
import { isAgentsOpen, useAgentsPanel } from './agentsPanelStore.ts';
import { closeAsk, isAskOpen, openAskThrough, useAsk } from './askStore.ts';
import { useCanvasPanels } from './canvasPanelStore.ts';
import { isChangesOpen, useChangesPanel } from './changesPanelStore.ts';
import { isCommandsOpen, useCommandsPanel } from './commandsPanelStore.ts';
import { useFilesPanel } from './filesPanelStore.ts';
import type { PanePanels } from './navHistory.ts';
import { isNoteOpen, useNotePanel } from './notePanelStore.ts';
import { browserElsewhere } from './popoutsStore.ts';
import { frontTab, useRightPanel } from './rightPanelStore.ts';
import { useTerminals } from './terminalsStore.ts';
import { useWebPreview } from './webPreviewStore.ts';

/*
 * A session's panels as back and forward step through them. Read from the stores, not from the view: a pane that back
 * just put on screen isn't drawn yet. A mod's pane (Claude Code opens those) and Agent's page aren't in it.
 */

/** The panels a session has open, and the one in front on the right side. */
export function panelsOf(sessionId: string): PanePanels {
  const isOpen = {
    changes: isChangesOpen(sessionId),
    ask: isAskOpen(sessionId),
    agents: isAgentsOpen(sessionId),
    commands: isCommandsOpen(sessionId),
    note: isNoteOpen(sessionId),
    files: useFilesPanel.getState().get(sessionId).open,
    web: useWebPreview.getState().panels.has(sessionId),
    terminal: useTerminals.getState().openFor.has(sessionId),
  };
  const tab = frontTab(sessionId);
  const canvases = useCanvasPanels.getState().open.get(sessionId);
  const { open } = rightPanel(isOpen, tab, [], canvases);
  // A terminal docked below is open too, but never in front on the right.
  const onRight = isOpen.terminal && useTerminals.getState().dock === 'right';
  return { open, front: rightPanel({ ...isOpen, terminal: onRight }, tab, [], canvases).tab };
}

function setPanel(sessionId: string, tab: RightTab, on: boolean): void {
  const canvas = canvasOfTab(tab);
  if (canvas !== null) return useCanvasPanels.getState().setOpen(sessionId, canvas, on);
  switch (tab) {
    case 'changes':
      return useChangesPanel.getState().set(sessionId, on);
    case 'ask':
      return on ? void openAskThrough(null, sessionId, false) : closeAsk(sessionId);
    case 'agents':
      return useAgentsPanel.getState().update(sessionId, { open: on });
    case 'commands':
      return useCommandsPanel.getState().update(sessionId, { open: on });
    case 'note':
      return useNotePanel.getState().set(sessionId, on);
    case 'files':
      return useFilesPanel.getState().setOpen(sessionId, on);
    case 'web':
      // Its tabs stay when it closes. In a window of its own meanwhile, it stays there.
      if (!on) return useWebPreview.getState().hide(sessionId);
      return browserElsewhere(sessionId) ? undefined : useWebPreview.getState().open(sessionId);
    case 'terminal':
      return useTerminals.getState().togglePanel(sessionId, on);
  }
}

/** Puts a session's panels as they were: opens and closes only what differs. */
export function showPanels(sessionId: string, { open, front }: PanePanels): void {
  const now = panelsOf(sessionId).open;
  for (const tab of now) if (!open.includes(tab)) setPanel(sessionId, tab, false);
  for (const tab of open) if (!now.includes(tab)) setPanel(sessionId, tab, true);
  // Only the session's own pick: the window's default tab (for sessions that picked none) stays.
  if (front) useRightPanel.setState((s) => ({ tabs: new Map(s.tabs).set(sessionId, front) }));
}

/** Tells `listener` about every change of the stores the panels are in; returns what stops it. */
export function subscribePanels(listener: () => void): () => void {
  const stops = [useAgentsPanel, useAsk, useCanvasPanels, useChangesPanel, useCommandsPanel, useFilesPanel, useNotePanel, useRightPanel, useTerminals, useWebPreview].map((store) => store.subscribe(listener));
  return () => stops.forEach((stop) => stop());
}
