import { z } from 'zod';
import { Effort, PermissionMode } from './host.ts';
import { CANVAS_ICONS } from './canvasIcon.ts';
import { CANVAS_MESSAGE_MAX } from './canvasMessage.ts';

/** How a canvas's icon is drawn (`canvasIcon.ts`): a named lucide icon, its checked `icon.svg`, or null for its letter. */
export const CanvasIcon = z.union([z.object({ kind: z.literal('lucide'), name: z.enum(CANVAS_ICONS) }), z.object({ kind: z.literal('svg'), svg: z.string().max(16_384) })]).nullable();

/** What a canvas is doing: not started, starting (its process or its page), showing its page, or its last run failed. */
export const CanvasState = z.enum(['stopped', 'starting', 'running', 'failed']);
export type CanvasState = z.infer<typeof CanvasState>;

/** A line of a canvas's log: what the canvas wrote (stdout, stderr, `host.log`), or what Seshboard did with it. */
export const CanvasLogLine = z.object({
  at: z.number(),
  level: z.enum(['info', 'warn', 'error']),
  from: z.enum(['canvas', 'seshboard']),
  text: z.string(),
});
export type CanvasLogLine = z.infer<typeof CanvasLogLine>;

/**
 * A canvas as a session's rail lists it (docs/canvases.md): a project's, from `.seshboard/canvases` in its checkout, or
 * one of yours, from your canvases folder (`~` before its id).
 */
export const CanvasListed = z.object({
  /** Its folder's name, with `~` before it for one of yours (`CANVAS_ID`). */
  id: z.string(),
  /** A project's (it follows the branch), or one of yours (it lives in your canvases folder). */
  source: z.enum(['project', 'user']),
  /** The folder it runs in for this session (`ctx.folder`), or null when it needs a project picked first. */
  folder: z.string().nullable(),
  /** The canvas's own name once it ran, its folder's name in words before. */
  name: z.string(),
  description: z.string().nullable(),
  /** Its folder, for the trust question. */
  dir: z.string(),
  /** Its `canvas.mjs` now: what you trust, and what `canvases.trust` checks you saw. */
  hash: z.string(),
  /** It runs only after you said yes to this exact file. */
  trusted: z.boolean(),
  state: CanvasState,
  /** You stopped it: it stays stopped until you start it again. */
  held: z.boolean(),
  /** Its page, on this computer, while it runs. */
  url: z.string().nullable(),
  /** The page's own title for the panel, when the canvas gave one. */
  title: z.string().nullable(),
  /** The partition its page lives in (`isCanvasPartition`). */
  partition: z.string(),
  /** Its icon, or null for its letter. */
  icon: CanvasIcon,
  /** Why its last run ended, while `failed`. */
  error: z.string().nullable(),
  /** It runs, and its code changed since it started: Restart runs the new version (after trust, when that changed). */
  newer: z.boolean().default(false),
  /** What the canvas put on its icon (`host.badge`): a count or a short word, while it runs. */
  badge: z.string().max(12).nullable().default(null),
});
export type CanvasListed = z.infer<typeof CanvasListed>;

/** A permission mode a canvas's sessions may start in: never Bypass permissions, as with pipelines and triggers. */
export const CanvasPermissionMode = PermissionMode.exclude(['bypassPermissions']);

/** A project one of your canvases works on: its folder here, and its git remote, which finds it on another computer. */
export const CanvasProject = z.object({
  folder: z.string().min(1).max(1024),
  /** `github.com/owner/name`, or null for a project without a remote. */
  remote: z.string().max(300).nullable().default(null),
});
export type CanvasProject = z.infer<typeof CanvasProject>;

/**
 * One of your canvases' `settings.json` (#384): which projects it works on, what the sessions it starts run with, and
 * the canvas's own settings. Data, not code: a change to it does not ask for trust again.
 */
export const CanvasSettings = z.object({
  version: z.literal(1).default(1),
  /**
   * `none`: it works on no project, and runs in its own folder. A list: it works on those projects, one process each.
   * Left out (a canvas without settings): it works on whichever project you open it on.
   */
  projects: z.union([z.literal('none'), z.array(CanvasProject).min(1).max(20)]).optional(),
  /** What the sessions it starts run with. Left out: the project's defaults. */
  session: z
    .object({
      /** A Claude profile or another provider's profile (Copilot, Codex). */
      profileId: z.string().max(200).nullable().default(null),
      model: z.string().max(200).nullable().default(null),
      effort: Effort.nullable().default(null),
      workspace: z.enum(['current', 'worktree']).nullable().default(null),
      permissionMode: CanvasPermissionMode.nullable().default(null),
      /** Sent with the first message of every session it starts. */
      instructions: z.string().max(4000).default(''),
    })
    .default({ profileId: null, model: null, effort: null, workspace: null, permissionMode: null, instructions: '' }),
  /**
   * The companions it works with, by name (#424): the message box beside it offers their chats next to its projects, and
   * `host.compose` can hand work to them (`host.companions()` lists the ones on this computer). Names, not ids, so the
   * file means the same on every computer.
   */
  companions: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  /** A lucide icon by name, in place of the one in its definition (`CANVAS_ICONS`). An `icon.svg` in its folder wins. */
  icon: z.enum(CANVAS_ICONS).optional(),
  /** The canvas's own settings, as its `settings` schema describes them (`ctx.settings`). */
  values: z.record(z.string(), z.unknown()).default({}),
});
export type CanvasSettings = z.infer<typeof CanvasSettings>;
export type CanvasSettingsInput = z.input<typeof CanvasSettings>;

/** The question before a canvas sends a message (`host.send`): which canvas, to whom, and the text as it goes out. */
export const CanvasSendQuestion = z.object({
  canvas: z.object({ id: z.string().max(60), name: z.string().max(100), /** The project of a project's canvas. */ project: z.string().max(300).nullable() }),
  target: z.object({ kind: z.enum(['companion', 'session']), id: z.string().max(200), name: z.string().max(2_000), /** The companion is paused. */ paused: z.boolean() }),
  text: z.string().max(CANVAS_MESSAGE_MAX * 2),
  /** Always allow is offered. */
  always: z.boolean(),
});
export type CanvasSendQuestion = z.infer<typeof CanvasSendQuestion>;
/** Send this one, send every one from this canvas to this target, or don't send. */
export const CanvasSendChoice = z.enum(['once', 'always', 'no']);
export type CanvasSendChoice = z.infer<typeof CanvasSendChoice>;

/** Whom a canvas may message (`host.send`), for its settings. */
export const CanvasSending = z.object({
  /** A project's canvas: the companions it has, by id. Null for one of yours, whose settings.json names them. */
  companions: z.array(z.string()).nullable(),
  /** You picked them; else they are the ones that work in its project. */
  picked: z.boolean(),
  /** Always allow, given for these. */
  allowed: z.array(z.object({ kind: z.enum(['companion', 'session']), targetId: z.string(), name: z.string(), /** Its code changed since: it asks again. */ changed: z.boolean() })),
});
export type CanvasSending = z.infer<typeof CanvasSending>;

/** One of your canvases as Settings › Canvases and the activity bar list it. */
export const MyCanvas = z.object({
  /** `~` and its folder's name. */
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  dir: z.string(),
  hash: z.string(),
  trusted: z.boolean(),
  /** It runs somewhere now. */
  running: z.boolean(),
  /** What it put on its icon (`host.badge`) where it runs, while it runs. */
  badge: z.string().max(12).nullable().default(null),
  settings: CanvasSettings,
  /** What is wrong with its settings.json, when it can't be read. */
  settingsError: z.string().nullable(),
  /** The JSON Schema of its own settings, from its last run; null before it ran or without one. */
  schema: z.unknown().nullable(),
  /** The folder it runs in when it needs no project picked: no project, or one. Null otherwise. */
  folder: z.string().nullable(),
  /** The partition its page lives in. */
  partition: z.string(),
  /** Its icon, or null for its letter. */
  icon: CanvasIcon,
  /** The folders on this computer of the projects in its settings, in their order: Sync's ids and remotes resolved. */
  projectFolders: z.array(z.string()).default([]),
  /** Projects in its settings that are not on this computer (synced from another one), by git remote or sync's id. */
  projectsNotHere: z.array(z.string()).default([]),
});
export type MyCanvas = z.infer<typeof MyCanvas>;
