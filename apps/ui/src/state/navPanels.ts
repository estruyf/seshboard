import { canvasOfTab, rightPanel, type PanelTab, type RightTab } from '../components/ask/askWidth.ts';
import { isAccessOpen, useAccessPanel } from './accessPanelStore.ts';
import { isAgentsOpen, useAgentsPanel } from './agentsPanelStore.ts';
import { closeAsk, isAskOpen, openAskThrough, useAsk } from './askStore.ts';
import { useCanvasPanels } from './canvasPanelStore.ts';
import { isChangesOpen, useChangesPanel } from './changesPanelStore.ts';
import { isCommandsOpen, useCommandsPanel } from './commandsPanelStore.ts';
import { useFilesPanel } from './filesPanelStore.ts';
import type { PanePanels } from './navHistory.ts';
import { isNoteOpen, useNotePanel } from './notePanelStore.ts';
import { browserElsewhere } from './popoutsStore.ts';
import { frontTab, isViewTab, keepFront, restoreFront, useRightPanel } from './rightPanelStore.ts';
import { useTerminals } from './terminalsStore.ts';
import { browserOn, useWebPreview } from './webPreviewStore.ts';
import { useWhy } from './whyStore.ts';
import { ownerTabs } from '../components/webPreview/browserTabs.ts';

/*
 * A session's panels as back and forward step through them. Read from the stores, not from the view: a pane that back
 * just put on screen isn't drawn yet. A mod's pane (Claude Code opens those) and Agent's page can be in
 * front again, but aren't opened or closed.
 */

/** The panels a session has open, and the one in front on the right side. */
export function panelsOf(sessionId: string): PanePanels {
  const isOpen = {
    changes: isChangesOpen(sessionId),
    ask: isAskOpen(sessionId),
    agents: isAgentsOpen(sessionId),
    commands: isCommandsOpen(sessionId),
    access: isAccessOpen(sessionId),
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
  const front = rightPanel({ ...isOpen, terminal: onRight }, tab, [], canvases).tab;
  // A mod's pane or Agent's page picked in this session is in front while its view has it open, or until that view says so.
  const { tabs, viewTabs } = useRightPanel.getState();
  const inView = isViewTab(tab) && (viewTabs.get(sessionId)?.includes(tab) ?? tabs.has(sessionId));
  return { open, front: inView ? tab : front };
}

/** Opens or closes one panel, by its tab: a new panel in the side has to be here too. */
const SET: Record<PanelTab, (sessionId: string, on: boolean) => void> = {
  changes: (id, on) => useChangesPanel.getState().set(id, on),
  ask: (id, on) => (on ? void openAskThrough(null, id, false) : closeAsk(id)),
  agents: (id, on) => useAgentsPanel.getState().update(id, { open: on }),
  commands: (id, on) => useCommandsPanel.getState().update(id, { open: on }),
  access: (id, on) => useAccessPanel.getState().set(id, on),
  note: (id, on) => useNotePanel.getState().set(id, on),
  files: (id, on) => useFilesPanel.getState().setOpen(id, on),
  web: (id, on) => {
    const web = useWebPreview.getState();
    if (!on) return web.hide(id);
    // In a window of its own meanwhile, it stays there.
    if (browserElsewhere(id)) return;
    // Closed with its ×, its tabs went: the last one comes back, not an empty tab.
    if (browserOn() && ownerTabs(web, id).length === 0) web.reopenTab(id);
    web.open(id);
  },
  terminal: (id, on) => useTerminals.getState().togglePanel(id, on),
};

function setPanel(sessionId: string, tab: RightTab, on: boolean): void {
  const canvas = canvasOfTab(tab);
  if (canvas !== null) useCanvasPanels.getState().setOpen(sessionId, canvas, on);
  else SET[tab as PanelTab]?.(sessionId, on);
}

/** Puts a session's panels as they were: opens and closes only what differs. */
export function showPanels(sessionId: string, { open, front }: PanePanels): void {
  const now = panelsOf(sessionId);
  const closing = now.open.filter((tab) => !open.includes(tab));
  const opening = open.filter((tab) => !now.open.includes(tab));
  for (const tab of closing) setPanel(sessionId, tab, false);
  for (const tab of opening) setPanel(sessionId, tab, true);
  if (front) restoreFront(sessionId, front);
  // Opened here, no longer maximized or with room on the right again: the terminal would come to the front by itself.
  if (open.includes('terminal')) keepFront(sessionId);
  if (!closing.length && !opening.length && (!front || front === now.front)) return;
  // Under a terminal that fills the view, or Why is Claude asking?, the change would be out of sight.
  useTerminals.getState().setMaximized(sessionId, false);
  if (useWhy.getState().open?.sessionId === sessionId) useWhy.getState().close();
}

/** Tells `listener` about every change of the stores the panels are in; returns what stops it. */
export function subscribePanels(listener: () => void): () => void {
  const stops = [useAccessPanel, useAgentsPanel, useAsk, useCanvasPanels, useChangesPanel, useCommandsPanel, useFilesPanel, useNotePanel, useRightPanel, useTerminals, useWebPreview].map((store) => store.subscribe(listener));
  return () => stops.forEach((stop) => stop());
}
