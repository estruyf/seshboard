import { isAbsolutePath, type CanvasSettings, type SessionHostInfo } from '@seshboard/protocol/client';

/*
 * One of your canvases across the main area (docs/canvases.md, #384): which projects its picker offers and which one is
 * picked. Pure, for its tests.
 */

/** A project the picker offers: its folder and name. */
export interface PickerProject {
  root: string;
  name: string;
}

/**
 * A canvas's projects as the pickers read them: its list as the folders the engine found on this computer
 * (`projectFolders`: Sync's `seshboard-project:<id>` and remotes resolved), so a project linked here is offered.
 */
export function resolvedScope(canvas: { settings: { projects?: CanvasSettings['projects'] }; projectFolders?: readonly string[] } | null | undefined): CanvasSettings['projects'] | undefined {
  const scope = canvas?.settings.projects;
  if (!Array.isArray(scope) || !canvas?.projectFolders) return scope;
  const folders = canvas.projectFolders.map((folder) => ({ folder, remote: null }));
  // None here: the list as it is, so the view still says it needs a project (nothing absolute to offer).
  return folders.length ? (folders as Exclude<CanvasSettings['projects'], 'none' | undefined>) : scope;
}

/** The canvas's projects that are on this computer: one synced from another computer may not be here yet. */
const placed = (scope: Exclude<CanvasSettings['projects'], 'none' | undefined>) => scope.filter((p) => isAbsolutePath(p.folder));

/**
 * The projects the view's picker offers: the canvas's own list when it has several, every project you added when it
 * works on any, and none when it needs no pick (no project, or one).
 */

export function pickerProjects(scope: CanvasSettings['projects'], added: readonly PickerProject[]): PickerProject[] {
  if (scope === 'none') return [];
  if (Array.isArray(scope)) {
    const here = placed(scope);
    if (here.length < 2) return [];
    return here.map((p) => added.find((a) => a.root === p.folder) ?? { root: p.folder, name: p.folder.split(/[\\/]/).filter(Boolean).pop() ?? p.folder });
  }
  return [...added];
}

/**
 * The projects a session's panel offers for one of your canvases: its list, when it has several or the session's
 * project is not on it (the canvas can't run there). None for a canvas without a list: it runs on the session's project.
 */
export function panelProjects(scope: CanvasSettings['projects'] | undefined, added: readonly PickerProject[], sessionProject: string | null): PickerProject[] {
  if (!Array.isArray(scope)) return [];
  const here = placed(scope);
  if (here.length < 2 && here.some((p) => p.folder === sessionProject)) return [];
  return here.map((p) => added.find((a) => a.root === p.folder) ?? { root: p.folder, name: p.folder.split(/[\\/]/).filter(Boolean).pop() ?? p.folder });
}

/** The folder the view uses: the canvas's one project, the one picked (when still offered), else the first offered. */
export function pickedProject(scope: CanvasSettings['projects'], offered: readonly PickerProject[], picked: string | undefined): string | null {
  if (scope === 'none') return null;
  if (Array.isArray(scope) && placed(scope).length <= 1) return placed(scope)[0]?.folder ?? null;
  if (picked && offered.some((p) => p.root === picked)) return picked;
  return offered[0]?.root ?? null;
}

/** The key of the view's page for a canvas and project, apart from a session's pages. */
export const viewPageKey = (id: string, project: string | null): string => `view\n${id}\n${project ?? ''}`;

/** The line a canvas's first message starts with: which canvas is open, so the agent reads it with `canvas_action`. */
export function canvasLine(name: string, id: string, project: string | null): string {
  const where = project ? ` on ${project}` : '';
  return `(Seshboard: I have the canvas "${name}" (${id}) open${where}. Use canvas_action to read what I picked in it.)`;
}

/**
 * The line a session that changes a canvas starts with: which canvas, that its code is the session's folder, and that
 * the agent reads the guide first. The canvas's own instructions are for using it, so they are left out.
 */
export function canvasChangeLine(name: string, id: string): string {
  return `(Seshboard: I want to change the canvas "${name}" (${id}). Its code is in this folder. Call canvas_guide before you change it. When you are done, tell me to press Restart in the canvas's header. If canvas.mjs changed, I trust it again first.)`;
}

/** The first message of a session the canvas starts: the canvas's line, its instructions, then what you typed. */
export function canvasFirstMessage(line: string, instructions: string, typed: string): string {
  return [line, instructions.trim(), typed].filter(Boolean).join('\n\n');
}

/**
 * The sessions a canvas started for a project, newest first, that are still here and not done (archived): the pane's
 * session picker.
 */
export function canvasSessions(started: readonly string[] | undefined, here: (id: string) => { title: string; archivedAt: number | null } | undefined): Array<{ id: string; title: string }> {
  return [...(started ?? [])]
    .reverse()
    .flatMap((id) => {
      const session = here(id);
      return session && session.archivedAt === null ? [{ id, title: session.title }] : [];
    });
}

/** The pane's session picker on New session. */
export const NEW_CHAT = 'new';

/**
 * A session the list doesn't have. `starting`: its first message is on its way. `here`: it runs with no message yet
 * (after /clear), or failed to start, which its own view explains, with your message back in its box. `ended`: closed like that.
 */
export type UnlistedSession = 'starting' | 'here' | 'ended';

export function unlistedSession(starting: boolean, host: SessionHostInfo['state'] | undefined): UnlistedSession | null {
  if (starting) return 'starting';
  return host === undefined ? null : host === 'closed' ? 'ended' : 'here';
}

/**
 * What the pane beside a canvas offers and shows: the session picked while it is here, else the newest, else a new one.
 * One that isn't listed yet, or ended with no message, is a new one too: never an older conversation, which your next
 * message would go to.
 */
export function canvasChat(started: readonly string[] | undefined, picked: string | undefined, row: Parameters<typeof canvasSessions>[1], unlisted: (id: string) => UnlistedSession | null): { listed: Array<{ id: string; title: string }>; shown: string } {
  const listed = canvasSessions(started, (id) => row(id) ?? (unlisted(id) === 'here' ? { title: 'New conversation', archivedAt: null } : undefined));
  for (const id of [...(started ?? []), ...(picked ? [picked] : [])].reverse()) {
    const session = row(id);
    // Done, or gone: the next newest.
    if (session ? session.archivedAt !== null : id !== NEW_CHAT && !unlisted(id)) continue;
    return { listed, shown: session || unlisted(id) === 'here' ? id : NEW_CHAT };
  }
  return { listed, shown: NEW_CHAT };
}

/** The sessions a canvas started after one more, newest last, at most 20. */
export const withCanvasSession = (started: readonly string[] | undefined, id: string): string[] => [...(started ?? []).filter((other) => other !== id), id].slice(-20);

/** Where a canvas's composed message goes. */
export type ComposeRoute =
  /** The box beside it (the session's, or the pane's for its project). */
  | { kind: 'here' }
  /** A new session in another project of yours. */
  | { kind: 'project'; folder: string }
  /** A repository that is none of your projects: offer to clone it. */
  | { kind: 'clone'; repo: string }
  /** One of your companions: its chat, with the message in its box. */
  | { kind: 'companion'; id: string; name: string };

/**
 * Where `host.compose` with this target goes, from a box for `here` (null: no project yet). `hereCompanion` is the
 * companion whose chat the box is (its id), if any: a message for that companion stays in it.
 */
export function composeRoute(target: { folder: string | null; repo: string | null; companion?: { id: string; name: string } | null } | null | undefined, here: string | null, hereCompanion: string | null = null): ComposeRoute {
  if (!target) return { kind: 'here' };
  if (target.companion) return target.companion.id === hereCompanion ? { kind: 'here' } : { kind: 'companion', id: target.companion.id, name: target.companion.name };
  if (target.folder) return target.folder === here ? { kind: 'here' } : { kind: 'project', folder: target.folder };
  return target.repo ? { kind: 'clone', repo: target.repo } : { kind: 'here' };
}

/** The message box beside a canvas: its width at first, and the narrowest it goes (room for its chips). */
export const CHAT_PANE_WIDTH = 440;
export const CHAT_PANE_MIN_WIDTH = 320;
/** The most of the window it takes, so the canvas keeps room. */
export const CHAT_PANE_MAX_SHARE = 0.7;
/** How far one ← or → press moves its edge. */
export const CHAT_PANE_KEY_STEP = 24;

/** A dragged or stored width for the pane, rounded and kept between its limits; anything else is the default. */
export function clampChatWidth(width: number, windowWidth: number): number {
  const max = Math.max(CHAT_PANE_MIN_WIDTH, Math.floor(windowWidth * CHAT_PANE_MAX_SHARE));
  const value = Number.isFinite(width) && width > 0 ? width : CHAT_PANE_WIDTH;
  return Math.round(Math.min(Math.max(value, CHAT_PANE_MIN_WIDTH), max));
}

/** The width after a resize key: ← widens the pane (its edge is on the left), → narrows it. Null for other keys. */
export function chatWidthForKey(key: string, width: number, windowWidth: number): number | null {
  const step = key === 'ArrowLeft' ? CHAT_PANE_KEY_STEP : key === 'ArrowRight' ? -CHAT_PANE_KEY_STEP : null;
  return step === null ? null : clampChatWidth(width + step, windowWidth);
}
