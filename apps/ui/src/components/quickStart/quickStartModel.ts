import type { ProjectInfo, ProjectOrder } from '@seshboard/protocol/client';
import { fuzzyScore } from '../../lib/fuzzy.ts';
import { addedProjects } from '../../state/projectList.ts';
import type { Choices } from '../newSession/choices.ts';
import { filterFolders, folderScore, orderProjects, tileStatus, type ProjectActivity, type TileTone } from '../newSession/projectTiles.ts';
import type { MenuBarRow } from '../menuBar/menuBarModel.ts';

/**
 * Quick start (the panel the global shortcut opens, and the menu bar's new work): which projects it lists and in what
 * order, what the field holds, which options differ from the project's defaults, and what a failed start says. Pure,
 * for testing; `QuickStartPanel` draws it.
 */

/** One of your projects in the list, in New session's order, with its branch and what is going on in it. */
export interface QuickProject {
  root: string;
  name: string;
  /** The branch its latest session had checked out, or null (not a repository, or no session yet). */
  branch: string | null;
  tone: TileTone;
  /** What is going on in it: "1 working", "Idle · 2h". */
  label: string;
  /** "main · 1 working", "dev · Idle · 2h". */
  meta: string;
  /** How well it matches what was typed (higher is better), so Quick start can rank it against its actions. */
  score?: number;
}

/**
 * Your projects (added, and still there) in the order New session lists them (Settings › Projects and sessions' order), filtered
 * by what was typed as New session's full list filters (`filterFolders`): the best matches first.
 */
export function quickStartProjects(input: {
  projects: Map<string, ProjectInfo>;
  activity: ReadonlyMap<string, ProjectActivity>;
  branches: ReadonlyMap<string, string | null>;
  order: ProjectOrder;
  filter: string;
  home: string | null;
  now: number;
}): QuickProject[] {
  const { projects, activity, branches } = input;
  const folders = addedProjects(projects)
    .filter((p) => p.exists)
    .map((p) => p.root);
  const ordered = orderProjects(folders, input.order, (root) => Math.max(projects.get(root)?.lastActivity ?? 0, activity.get(root)?.lastActivity ?? 0) || null);
  const nameOf = (root: string) => projects.get(root)?.name ?? root;
  const typed = input.filter.trim();
  return filterFolders(ordered, input.filter, nameOf, input.home).map((root) => {
    const status = tileStatus(activity.get(root), projects.get(root)?.lastActivity ?? null, input.now);
    const branch = branches.get(root) ?? null;
    const project: QuickProject = { root, name: nameOf(root), branch, tone: status.tone, label: status.label, meta: [branch, status.label].filter(Boolean).join(' · ') };
    if (typed) project.score = folderScore(input.filter, root, project.name, input.home) ?? undefined;
    return project;
  });
}

/** What the quick question row is called, and what Find matches it by. */
export const QUESTION_ROW = { label: 'Quick question', detail: 'Ask without a project' } as const;

/** Something the first screen does before a project is picked. Its result waits in the draft for the project. */
export interface QuickAction {
  id: 'finder' | 'screenshot' | 'clear-images' | 'open-app' | 'last-session' | 'working' | 'review';
  label: string;
  detail: string;
  /** Open the last session: the session it opens. */
  sessionId?: string;
  /** Open Finder folder: the folder New session opens in. */
  folder?: string;
}

/** The sessions an action lists in the panel: the ones that work, or the finished ones not read yet. */
export type QuickList = 'working' | 'review';

/** A session as the sidebar lists it, as much as the last session needs. */
export interface QuickSessionRow {
  id: string;
  title: string;
  projectRoot: string;
  updatedAt: number;
  archivedAt: number | null;
  remote?: unknown;
}

/** The last session: the one on this computer that changed most recently, not in Done. */
export function lastSession<T extends QuickSessionRow>(rows: readonly T[]): T | null {
  let last: T | null = null;
  for (const row of rows) if (!row.remote && row.archivedAt === null && (!last || row.updatedAt > last.updatedAt)) last = row;
  return last;
}

const sessionsLabel = (count: number, what: string) => `${count} ${what}`;

/**
 * The first screen's actions. With nothing attached: Open Finder folder (when the shortcut was pressed over Finder, first,
 * so ↩ opens it), then Take a screenshot, Open Seshboard, Open the last session, and the Working and To review lists when
 * they have sessions, in the order you use them (`scores`, their frecency; a tie keeps this order). Once images are attached, only what works on
 * them: Take another screenshot and Remove all images, so several can go with one task and the draft can start again.
 */
export function quickActions(input: {
  canShoot: boolean;
  attached: number;
  last?: { id: string; title: string; project: string } | null;
  working?: number;
  review?: number;
  /** The folder Finder showed at the press, as it is shown (`~/…`) and as it is. */
  finder?: { path: string; shown: string } | null;
  /** Each action's frecency score by id (how often and how recently it was used); none keeps the order above. */
  scores?: Readonly<Record<string, number>>;
}): QuickAction[] {
  const actions: QuickAction[] = [];
  if (input.attached) {
    if (input.canShoot) actions.push({ id: 'screenshot', label: 'Take another screenshot', detail: 'Add it to the others' });
    actions.push({ id: 'clear-images', label: 'Remove all images', detail: sessionsLabel(input.attached, 'attached') });
    return actions;
  }
  if (input.canShoot) actions.push({ id: 'screenshot', label: 'Take a screenshot', detail: 'Attach it, then pick a project' });
  actions.push({ id: 'open-app', label: 'Open Seshboard', detail: 'Bring its window to the front' });
  if (input.last) actions.push({ id: 'last-session', label: 'Open the last session', detail: [input.last.title || 'Untitled session', input.last.project].filter(Boolean).join(' · '), sessionId: input.last.id });
  if (input.working) actions.push({ id: 'working', label: 'Working sessions', detail: sessionsLabel(input.working, 'working') });
  if (input.review) actions.push({ id: 'review', label: 'Sessions to review', detail: sessionsLabel(input.review, 'to review') });
  const ranked = byUse(actions, input.scores);
  // What you are looking at beats habit: Open Finder folder stays on top while Finder is in front.
  return input.finder ? [{ id: 'finder', label: 'Open Finder folder', detail: input.finder.shown, folder: input.finder.path }, ...ranked] : ranked;
}

/** Actions with the most used first by frecency score. The sort is stable, so a tie (or no score) keeps the given order. */
export function byUse(actions: readonly QuickAction[], scores: Readonly<Record<string, number>> | undefined): QuickAction[] {
  if (!scores) return [...actions];
  return [...actions].sort((a, b) => (scores[b.id] ?? 0) - (scores[a.id] ?? 0));
}

/** A list's heading, and what its field says. */
export const LIST_TITLES: Record<QuickList, { title: string; placeholder: string }> = {
  working: { title: 'Working', placeholder: 'Find a working session…' },
  review: { title: 'To review', placeholder: 'Find a session to review…' },
};

/** The sessions of a list (Working, To review), filtered by what was typed, best matches first. */
export function quickListSection(list: QuickList, sessions: readonly MenuBarRow[], filter: string): QuickSection[] {
  const typed = filter.trim();
  const shown = typed
    ? sessions
        .map((session) => ({ session, score: fuzzyScore(typed, session.title) }))
        .filter((s): s is { session: MenuBarRow; score: number } => s.score !== null)
        .sort((a, b) => b.score - a.score)
        .map((s) => s.session)
    : [...sessions];
  return shown.length ? [{ id: list, title: LIST_TITLES[list].title, rows: shown.map((session) => ({ kind: 'session', id: `session:${session.id}`, session })) }] : [];
}

/** How a companion's row says how it is: its colour and its words. */
export type CompanionTone = 'needs-you' | 'working' | 'idle';

/** A companion in Quick start: one here, or another paired computer's ("on involv-elio"). */
export interface QuickCompanion {
  /** Its id here; `computerId:id` for another computer's. */
  key: string;
  id: string;
  name: string;
  /** The paired computer it runs on; null for one here. */
  computerId: string | null;
  computerName: string | null;
  /** Its computer is offline: dimmed, and picking it says so. */
  offline: boolean;
  /** What it reaches: "Seshboard", "3 projects", "All projects". Null for another computer's (that computer knows). */
  reach: string | null;
  tone: CompanionTone;
  /** "Working · 2 running", "Needs you", "Idle". */
  state: string;
  /** When it was last used (its chat or a session it started), for the order; 0 when unknown. */
  lastUsed: number;
  /** Its chat: the session here, or its row id on the other computer (`remoteRowId`); null when it has none yet. */
  chat: string | null;
}

/** What a companion reaches, short: its one project's name, how many projects, or all of them. */
export function companionReach(projects: readonly string[] | null, nameOf: (root: string) => string): string {
  if (projects === null) return 'All projects';
  if (!projects.length) return 'No projects';
  return projects.length === 1 ? nameOf(projects[0]!) : `${projects.length} projects`;
}

/**
 * A companion's state for its row: Needs you (it, or a session it started, waits on you), Working with how many of its
 * sessions run, New reply, Not started or Idle; Paused before it, and Offline for an offline computer's.
 */
export function companionStateLine(input: { own: string | null | undefined; hasSession: boolean; started: ReadonlyArray<string | null | undefined>; paused: boolean; offline?: boolean; asks?: boolean }): { tone: CompanionTone; state: string } {
  if (input.offline) return { tone: 'idle', state: 'Offline' };
  const running = input.started.filter((s) => s === 'running' || s === 'background').length;
  const paused = (line: string) => (input.paused ? `Paused · ${line}` : line);
  if (input.asks || input.own === 'needs-you' || input.started.includes('needs-you')) return { tone: 'needs-you', state: paused('Needs you') };
  const runningWord = running ? `${running} running` : null;
  if (input.own === 'running') return { tone: 'working', state: paused(['Working', runningWord].filter(Boolean).join(' · ')) };
  if (running) return { tone: 'working', state: paused(runningWord!) };
  if (!input.hasSession) return { tone: 'idle', state: paused('Not started') };
  return { tone: 'idle', state: paused(input.own === 'unread' ? 'New reply' : 'Idle') };
}

/** How many companions the first screen lists; typing finds the rest. */
export const COMPANIONS_SHOWN = 5;

const TONE_RANK: Record<CompanionTone, number> = { 'needs-you': 0, working: 1, idle: 2 };

/** Companions in the order Quick start lists them: needs you first, then working, then the most recently used. Offline last. */
export function orderCompanions<T extends QuickCompanion>(companions: readonly T[]): T[] {
  return [...companions].sort((a, b) => Number(a.offline) - Number(b.offline) || TONE_RANK[a.tone] - TONE_RANK[b.tone] || b.lastUsed - a.lastUsed);
}

export type QuickRow =
  | { kind: 'action'; id: string; action: QuickAction }
  | { kind: 'companion'; id: string; companion: QuickCompanion }
  | { kind: 'needs-you'; id: string; session: MenuBarRow }
  /** A session in a list an action opened (Working, To review). */
  | { kind: 'session'; id: string; session: MenuBarRow }
  | { kind: 'project'; id: string; project: QuickProject; /** 1–9: ⌘1–⌘9 picks it. */ number: number | null }
  | { kind: 'question'; id: string };

export interface QuickSection {
  id: 'actions' | 'companions' | 'needs-you' | 'projects' | 'more' | 'results' | QuickList;
  title: string;
  rows: QuickRow[];
}

/**
 * The companions Quick start can offer for what is in the draft: all of them, or with pictures attached only the ones
 * here, since a companion on another computer takes text alone.
 */
export function companionsFor<T extends Pick<QuickCompanion, 'computerId'>>(companions: readonly T[], attached: boolean): T[] {
  return attached ? companions.filter((c) => c.computerId === null) : [...companions];
}

/**
 * The first screen's sections. With nothing typed: Actions, Companions (the first `COMPANIONS_SHOWN` in
 * `orderCompanions`' order), Needs you (when shown), Projects (⌘1–⌘9 on the first nine), and More with Quick question
 * (when there is a questions folder). While typing, as in Raycast: one Results section with every action, companion,
 * project and Quick question that matches, the best match first, whatever kind it is. Empty sections are left out.
 */
export function quickStartSections(input: { actions?: readonly QuickAction[]; companions?: readonly QuickCompanion[]; needsYou: readonly MenuBarRow[]; showNeedsYou: boolean; projects: readonly QuickProject[]; filter: string; questions: boolean }): QuickSection[] {
  const typed = input.filter.trim();
  if (typed) return quickResults(input, typed);
  const sections: QuickSection[] = [];
  const actions = input.actions ?? [];
  if (actions.length) sections.push({ id: 'actions', title: 'Actions', rows: actions.map((action) => ({ kind: 'action', id: `action:${action.id}`, action })) });
  const companions = orderCompanions(input.companions ?? []).slice(0, COMPANIONS_SHOWN);
  if (companions.length) sections.push({ id: 'companions', title: 'Companions', rows: companions.map(companionRow) });
  const waiting = input.showNeedsYou ? input.needsYou.filter((row) => row.section === 'needs-you') : [];
  if (waiting.length) sections.push({ id: 'needs-you', title: 'Needs you', rows: waiting.map((session) => ({ kind: 'needs-you', id: `session:${session.id}`, session })) });
  if (input.projects.length) sections.push({ id: 'projects', title: 'Projects', rows: numberProjects(input.projects.map((project) => ({ kind: 'project', id: `project:${project.root}`, project, number: null }))) });
  if (input.questions) sections.push({ id: 'more', title: 'More', rows: [{ kind: 'question', id: 'question' }] });
  return sections;
}

/**
 * What was typed matched against everything on the first screen, in one list: best score first, and on a tie the
 * first screen's order (actions, companions, projects, Quick question). Quick question matches by its name or by what it does.
 */
function quickResults(input: { actions?: readonly QuickAction[]; companions?: readonly QuickCompanion[]; projects: readonly QuickProject[]; questions: boolean }, typed: string): QuickSection[] {
  const scored: Array<{ row: QuickRow; score: number }> = [];
  for (const action of input.actions ?? []) {
    const score = fuzzyScore(typed, action.label);
    if (score !== null) scored.push({ row: { kind: 'action', id: `action:${action.id}`, action }, score });
  }
  for (const companion of orderCompanions(input.companions ?? [])) {
    const score = fuzzyScore(typed, companion.name);
    if (score !== null) scored.push({ row: companionRow(companion), score });
  }
  for (const project of input.projects) scored.push({ row: { kind: 'project', id: `project:${project.root}`, project, number: null }, score: project.score ?? 0 });
  if (input.questions) {
    const score = Math.max(fuzzyScore(typed, QUESTION_ROW.label) ?? -Infinity, (fuzzyScore(typed, QUESTION_ROW.detail) ?? -Infinity) - 2);
    if (score > -Infinity) scored.push({ row: { kind: 'question', id: 'question' }, score });
  }
  if (!scored.length) return [];
  // Array.prototype.sort is stable, so a tie keeps the first screen's order.
  const rows = scored.sort((a, b) => b.score - a.score).map((s) => s.row);
  return [{ id: 'results', title: 'Results', rows: numberProjects(rows) }];
}

const companionRow = (companion: QuickCompanion): QuickRow => ({ kind: 'companion', id: `companion:${companion.key}`, companion });

/** ⌘1–⌘9 on the first nine projects, in the order they are listed. */
function numberProjects(rows: QuickRow[]): QuickRow[] {
  let next = 1;
  return rows.map((row) => (row.kind === 'project' ? { ...row, number: next <= 9 ? next++ : null } : row));
}

/**
 * The row the list starts on: the first one. While typing that is the best match. Once something is attached (a
 * screenshot taken) and nothing is typed, the first project instead, since a project is what is wanted next.
 */
export function firstActive(rows: readonly QuickRow[], input: { typed: boolean; attached: boolean }): number {
  if (input.typed || !input.attached) return 0;
  const project = rows.findIndex((row) => row.kind === 'project');
  return project >= 0 ? project : 0;
}

/** Where the pointer is on the screen. */
export interface PointerAt {
  x: number;
  y: number;
}

/**
 * Whether the pointer moved, so the row under it is meant. The panel can open, or its list change, under a pointer that
 * rests: Chromium then sends a move as well, and ↩ would take that row instead of the first one. The first move since
 * the panel showed (`before` is null) only says where the pointer is.
 */
export const pointerMoved = (before: PointerAt | null, now: PointerAt): boolean => before !== null && (before.x !== now.x || before.y !== now.y);

/** The row ↑ and ↓ move to, staying at the ends; Home and End go to the first and last. */
export function moveActive(count: number, current: number, key: string): number {
  if (count === 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return current;
  return Math.max(0, Math.min(count - 1, current + (key === 'ArrowDown' ? 1 : -1)));
}

/**
 * What the field holds. With no project picked it finds one (`query`); once one is picked, it is a token at the
 * start of the field and the field takes the task. The task stays when the token goes, so picking again brings it back.
 */
export interface QuickField {
  /** The picked project's root (the questions folder for a quick question), or null. */
  project: string | null;
  /** The picked companion's `QuickCompanion.key`, or null. Never with a project. */
  companion: string | null;
  query: string;
  task: string;
}

export const EMPTY_FIELD: QuickField = { project: null, companion: null, query: '', task: '' };

/** Picking a project: it becomes the token, and the field takes the task. */
export const pickProject = (field: QuickField, root: string): QuickField => ({ ...field, project: root, companion: null, query: '' });

/** Picking a companion: it becomes the token (by its `QuickCompanion.key`), and the field takes the message. */
export const pickCompanion = (field: QuickField, key: string): QuickField => ({ ...field, project: null, companion: key, query: '' });

/** A project or a companion is the token: the field takes a task or a message. */
export const picked = (field: QuickField): boolean => !!field.project || !!field.companion;

/** The token taken away (⌫ at the start, Esc on an empty field): back to the list, with `query` typed in it. */
export const unpicked = (field: QuickField, query = ''): QuickField => ({ ...field, project: null, companion: null, query });

/** ⌫ with the caret at the start of the task takes the token away and goes back to the list; null otherwise. */
export function backspaceAtStart(field: QuickField, caret: { start: number; end: number }): QuickField | null {
  if (!picked(field) || caret.start !== 0 || caret.end !== 0) return null;
  return unpicked(field);
}

/**
 * What Esc does, one step back at a time as in a launcher: the task, then out of the project or a list, then the typed
 * text, then the panel.
 */
export type EscapeStep = 'close' | 'clear-task' | 'unpick' | 'leave-list' | 'clear-query';

export function escapeStep(state: { done: boolean; list: boolean; field: QuickField }): EscapeStep {
  if (state.done) return 'close';
  if (picked(state.field)) return state.field.task ? 'clear-task' : 'unpick';
  if (state.list) return 'leave-list';
  if (state.field.query) return 'clear-query';
  return 'close';
}

/** How the token is announced. */
export const tokenLabel = (name: string): string => `Project: ${name}. Backspace to change.`;

/** The options under the field: who runs it, on what model and effort, in which mode, and where. */
export interface QuickOptions {
  profileId: string;
  model: string;
  effort: Choices['effort'];
  permissionMode: Choices['permissionMode'];
  workspace: Choices['workspace'];
}

const OPTION_KEYS = ['profileId', 'model', 'effort', 'permissionMode', 'workspace'] as const;

/** The options picked for this session that differ from what the project starts with. */
export function changedOptions(defaults: QuickOptions, current: QuickOptions): Array<keyof QuickOptions> {
  return OPTION_KEYS.filter((key) => defaults[key] !== current[key]);
}

/** The line on the right of the options: where they come from. */
export const optionsSource = (changed: boolean, projectName: string): string => (changed ? 'Changed for this session' : `From ${projectName}’s defaults`);

/** The "where" chip: the branch in this folder, or a new worktree. */
export function whereLabel(workspace: Choices['workspace'], branch: string | null): string {
  if (workspace === 'worktree') return 'New worktree';
  return branch ? `${branch}, this folder` : 'This folder';
}

/** The task's first line for the confirmation, cut at `max` characters. */
export function firstLine(task: string, max = 60): string {
  const line = task.trim().split('\n')[0]!.trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** Why a start can't go ahead, and what fixes it. */
export interface StartProblem {
  message: string;
  fix: 'sign-in' | 'pick-project' | null;
}

/**
 * What a failed start says under the field (the draft stays): the folder is gone (pick another project), the profile
 * isn't signed in (Sign in), or the engine's own message.
 */
export function startProblem(input: { folderExists: boolean; projectName: string; signedIn: boolean; profileName: string; error?: string | null }): StartProblem | null {
  if (!input.folderExists) return { message: `${input.projectName}’s folder is gone.`, fix: 'pick-project' };
  if (!input.signedIn) return { message: `${input.profileName} isn’t signed in to Claude Code.`, fix: 'sign-in' };
  if (input.error) return { message: `Couldn’t start: ${input.error}`, fix: null };
  return null;
}

/** How the companion token is announced. */
export const companionTokenLabel = (companion: Pick<QuickCompanion, 'name' | 'computerName'>): string =>
  `Companion: ${companion.name}${companion.computerName ? ` on ${companion.computerName}` : ''}. Backspace to change.`;

/** What the field says once a companion is picked. */
export const companionPlaceholder = (name: string): string => `Message ${name}…`;

/**
 * What Send (`open: false`) or Send and open (`open: true`) does for a companion: send the message (and open its chat
 * after), only open it (Send and open with nothing typed), nothing (Send with nothing typed), or why it can't (its
 * computer is offline, it has no chat there yet, pictures for another computer).
 */
export type CompanionSend = { kind: 'send'; text: string; open: boolean } | { kind: 'open' } | { kind: 'none' } | { kind: 'blocked'; message: string };

export function companionSend(companion: Pick<QuickCompanion, 'name' | 'computerId' | 'computerName' | 'offline' | 'chat'>, input: { text: string; attachments: number; open: boolean }): CompanionSend {
  const text = input.text.trim();
  if (companion.offline) return { kind: 'blocked', message: `${companion.computerName} is offline. Message ${companion.name} once it is back.` };
  if (!text && !input.attachments) return input.open ? { kind: 'open' } : { kind: 'none' };
  if (companion.computerId) {
    if (!companion.chat) return { kind: 'blocked', message: `${companion.name} has no chat on ${companion.computerName} yet.` };
    if (input.attachments) return { kind: 'blocked', message: `Pictures can't go to a companion on another computer. Send the text alone to ${companion.name}.` };
  }
  return { kind: 'send', text, open: input.open };
}

/** The confirmation after a send: "Sent to Nova", and the line under it. */
export function sentLine(name: string, text: string, attachments: number): { title: string; detail: string } {
  const what = text.trim() ? `“${firstLine(text)}”` : attachments === 1 ? 'The picture' : 'The pictures';
  return { title: `Sent to ${name}`, detail: `${what} went to its chat.` };
}
