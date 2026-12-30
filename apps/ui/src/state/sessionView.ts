import type { SessionView } from '@seshboard/protocol/bridge';
import { useAgentsPanel } from './agentsPanelStore.ts';
import { useAsk } from './askStore.ts';
import { canvasProjectKey, useCanvasPanels } from './canvasPanelStore.ts';
import { useChangesPanel } from './changesPanelStore.ts';
import { useCommandsPanel } from './commandsPanelStore.ts';
import { useCompanionAnswers } from './companionAnswersStore.ts';
import { useCompanionReplies } from './companionReplyStore.ts';
import { useCompanionThread } from './companionThreadStore.ts';
import { useRightPanel } from './rightPanelStore.ts';
import { applyView, collectView, parseView, type ChatViewState, type SessionViewState, type ViewSlices } from './sessionViewState.ts';
import { useSimpleChat } from './simpleChatStore.ts';
import { useTerminals } from './terminalsStore.ts';
import { sessionWebs, useWebPreview } from './webPreviewStore.ts';

/** What a companion's chat has open and holds in this window. */
function readChat(sessionId: string): ChatViewState {
  const thread = useCompanionThread.getState();
  return {
    thread: thread.open[sessionId] ?? null,
    threadSession: thread.session[sessionId] ?? null,
    threadFull: thread.full[sessionId] ?? false,
    waiting: thread.waiting[sessionId] ?? null,
    replyTo: useCompanionReplies.getState().replyTo.get(sessionId) ?? null,
    details: useSimpleChat.getState().detailed.has(sessionId),
    answers: useCompanionAnswers.getState().answers.filter((a) => a.sessionId === sessionId),
  };
}

function writeChat(sessionId: string, chat: ChatViewState): void {
  const thread = useCompanionThread.getState();
  thread.setThread(sessionId, chat.thread);
  thread.setSession(sessionId, chat.threadSession);
  thread.setFull(sessionId, chat.threadFull);
  thread.setWaiting(sessionId, chat.waiting);
  useCompanionReplies.getState().setReplyTo(sessionId, chat.replyTo);
  useSimpleChat.getState().setDetailed(sessionId, chat.details);
  // Added, never taken away: a line folded here stays.
  for (const answer of chat.answers) useCompanionAnswers.getState().add(answer);
}

function readCanvases(sessionId: string): SessionViewState['canvases'] {
  const { open, folders, projects } = useCanvasPanels.getState();
  return { folder: folders.get(sessionId) ?? null, open: (open.get(sessionId) ?? []).map((id) => ({ id, project: projects.get(canvasProjectKey(sessionId, id)) ?? null })) };
}

function writeCanvases(sessionId: string, { folder, open }: SessionViewState['canvases']): void {
  const panels = useCanvasPanels.getState();
  for (const id of panels.open.get(sessionId) ?? []) if (!open.some((c) => c.id === id)) panels.setOpen(sessionId, id, false);
  for (const { id, project } of open) {
    panels.setProject(sessionId, id, project);
    panels.setOpen(sessionId, id, true, folder ?? undefined);
  }
}

/** The stores' state a session's view is made of (`sessionViewState.ts` does the work on it). */
function slices(sessionId: string): ViewSlices {
  const right = useRightPanel.getState();
  const terminals = useTerminals.getState();
  return {
    changes: useChangesPanel.getState().open,
    ask: useAsk.getState().sessions,
    agents: useAgentsPanel.getState().sessions,
    commands: useCommandsPanel.getState().sessions,
    tabs: right.tabs,
    tab: right.tab,
    terminalOpen: terminals.openFor,
    terminalMaximized: terminals.maximizedFor,
    terminalTab: terminals.active,
    web: sessionWebs(useWebPreview.getState()),
    chat: new Map([[sessionId, readChat(sessionId)]]),
    canvases: new Map([[sessionId, readCanvases(sessionId)]]),
  };
}

/** How this window has a session's panels now. */
export function readSessionView(sessionId: string): SessionViewState {
  return collectView(sessionId, slices(sessionId));
}

/** Puts a session's panels as another window had them. Only the stores whose part changes are touched. */
export function writeSessionView(sessionId: string, view: SessionViewState): void {
  const before = slices(sessionId);
  const after = applyView(sessionId, view, before);
  if (after.changes !== before.changes) useChangesPanel.setState({ open: after.changes as Set<string> });
  if (after.ask !== before.ask) useAsk.setState({ sessions: after.ask });
  if (after.agents !== before.agents) useAgentsPanel.setState({ sessions: after.agents });
  if (after.commands !== before.commands) useCommandsPanel.setState({ sessions: after.commands });
  if (after.chat !== before.chat) writeChat(sessionId, view.chat);
  if (after.canvases !== before.canvases) writeCanvases(sessionId, view.canvases);
  // Only the session's own pick: the window's default tab (for sessions that picked none) stays.
  if (after.tabs !== before.tabs) useRightPanel.setState({ tabs: after.tabs });
  if (after.web !== before.web) {
    const web = after.web.get(sessionId) ?? null;
    const was = before.web.get(sessionId) ?? null;
    if (web?.url !== was?.url || web?.phone !== was?.phone || web?.profileId !== was?.profileId || !web !== !was) useWebPreview.getState().handOver(sessionId, web);
  }
  if (after.terminalOpen !== before.terminalOpen || after.terminalMaximized !== before.terminalMaximized || after.terminalTab !== before.terminalTab) {
    useTerminals.setState({ openFor: after.terminalOpen as Set<string>, maximizedFor: after.terminalMaximized as Set<string>, active: after.terminalTab as Map<string, string> });
  }
}

/** A view from another window (checked first): puts it on the session. A view that isn't one changes nothing. */
export function receiveSessionView(sessionId: string, view: SessionView | null | undefined): void {
  const parsed = parseView(view);
  if (parsed) writeSessionView(sessionId, parsed);
}

/** The panels' stores each keep their state in a map or set; a change to any of them is a change to a view. */
export function subscribeSessionViews(listener: () => void): () => void {
  const offs = [
    useChangesPanel.subscribe(listener),
    useAsk.subscribe((state, previous) => state.sessions !== previous.sessions && listener()),
    useAgentsPanel.subscribe((state, previous) => state.sessions !== previous.sessions && listener()),
    useCommandsPanel.subscribe((state, previous) => state.sessions !== previous.sessions && listener()),
    useWebPreview.subscribe((state, previous) => (state.panels !== previous.panels || state.tabs !== previous.tabs || state.active !== previous.active) && listener()),
    useRightPanel.subscribe((state, previous) => (state.tabs !== previous.tabs || state.tab !== previous.tab) && listener()),
    useCompanionThread.subscribe(listener),
    useCompanionAnswers.subscribe(listener),
    useCompanionReplies.subscribe((state, previous) => state.replyTo !== previous.replyTo && listener()),
    useSimpleChat.subscribe((state, previous) => state.detailed !== previous.detailed && listener()),
    useCanvasPanels.subscribe(listener),
    useTerminals.subscribe((state, previous) => (state.openFor !== previous.openFor || state.maximizedFor !== previous.maximizedFor || state.active !== previous.active) && listener()),
  ];
  return () => offs.forEach((off) => off());
}
