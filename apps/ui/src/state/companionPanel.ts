import { AVATAR_STATE_WORDS, type AvatarState, type NamedCompanion } from '@seshboard/protocol/client';
import type { RowStatus } from './sidebarRows.ts';

/*
 * The panel of a companion's view (#424, board 8): its header lines, and its world in sections (what needs you, what
 * runs, what finished today). Pure, so tests import it.
 */

/** A question or an approval waiting in the companion's own chat (its card is inline there). */
export interface OwnRequest {
  requestId: string;
  sessionId: string;
  /** Its first line, in plain words. */
  text: string;
  at: number;
}

/** A session it started, as a section of the panel lists it. */
export interface PanelSession {
  sessionId: string;
  title: string;
  projectRoot: string;
  status: RowStatus | undefined;
  /** When something last happened in it (its row's), or when it was started. */
  at: number;
}

export interface CompanionPanelSections {
  /** Its own open questions and approvals, oldest first. */
  own: OwnRequest[];
  /** Sessions it started that wait for you: an approval or a question, a finished turn to review, a failure. */
  needs: PanelSession[];
  /** Sessions it started that run now, newest first. */
  running: PanelSession[];
  /** Sessions it started that finished today and that you have read, newest first. */
  doneToday: PanelSession[];
}

/** A request as the panel reads it (`PermissionRequest`'s fields it needs). */
export interface RequestLike {
  requestId: string;
  sessionId: string;
  toolName: string;
  title?: string | null;
  input: unknown;
  createdAt: number;
}

/** A request's question in one line: AskUserQuestion's own question, else its title, else what it asks to use. */
export function requestLine(request: Pick<RequestLike, 'toolName' | 'title' | 'input'>): string {
  const asked = (request.input as { questions?: Array<{ question?: unknown }> } | null)?.questions?.[0]?.question;
  const text = typeof asked === 'string' && asked.trim() ? asked : (request.title ?? `It asks to use ${request.toolName}`);
  return text.split('\n')[0]!.trim();
}

/** The start of the local day `now` is in: Done today lists what finished after it. */
export function startOfDay(now: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/**
 * The companion's world in the panel's sections. `statusOf` gives each session's state as its sidebar row does;
 * `updatedAtOf` when something last happened in it (null when it isn't listed yet).
 */
export function companionPanel(
  companion: Pick<NamedCompanion, 'sessionId' | 'started'>,
  statusOf: (sessionId: string) => RowStatus | undefined,
  updatedAtOf: (sessionId: string) => number | null,
  requests: Iterable<RequestLike>,
  now: number,
): CompanionPanelSections {
  const own: OwnRequest[] = [];
  const asking = new Set<string>();
  for (const r of requests) {
    asking.add(r.sessionId);
    if (companion.sessionId && r.sessionId === companion.sessionId) own.push({ requestId: r.requestId, sessionId: r.sessionId, text: requestLine(r), at: r.createdAt });
  }
  own.sort((a, b) => a.at - b.at);
  const day = startOfDay(now);
  const needs: PanelSession[] = [];
  const running: PanelSession[] = [];
  const doneToday: PanelSession[] = [];
  for (const s of companion.started) {
    // An open card asks whatever its row says yet.
    const status = asking.has(s.sessionId) ? 'needs-you' : statusOf(s.sessionId);
    const entry: PanelSession = { sessionId: s.sessionId, title: s.title, projectRoot: s.projectRoot, status, at: updatedAtOf(s.sessionId) ?? s.startedAt };
    if (status === 'needs-you' || status === 'unread' || status === 'error') needs.push(entry);
    else if (status === 'running' || status === 'background') running.push(entry);
    else if (entry.at >= day) doneToday.push(entry);
  }
  // What waits longest first; the rest newest first.
  needs.sort((a, b) => a.at - b.at);
  running.sort((a, b) => b.at - a.at);
  doneToday.sort((a, b) => b.at - a.at);
  return { own, needs, running, doneToday };
}

/** "Working · 2 running", "Has a question", "Paused": the header's first line. */
export function panelStateLine(face: AvatarState, running: number, paused: boolean): string {
  if (paused) return running ? `Paused · ${running} running` : 'Paused';
  const word = AVATAR_STATE_WORDS[face];
  const state = word.charAt(0).toUpperCase() + word.slice(1);
  return running ? `${state} · ${running} running` : state;
}

/** "3 projects", "1 project" or "All projects": the header's second line, its reach. */
export function reachLine(projects: readonly string[] | null): string {
  if (projects === null) return 'All projects';
  if (!projects.length) return 'No projects';
  return `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`;
}

/** How many wait for you in the panel's Needs you: its own requests and its sessions that wait. */
export const needsCount = (sections: CompanionPanelSections): number => sections.own.length + sections.needs.length;
