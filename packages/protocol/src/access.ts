import { z } from 'zod';

/** A folder outside the session's own that its file tools may use. */
export const AccessFolder = z.object({
  /** `ANY_FOLDER` for every folder on the computer. */
  path: z.string(),
  /**
   * `folder`: treated as the session's own folder (an added directory). `read` and `edit`: a rule lets it read, or
   * change, files there without asking. `asks` and `blocked`: you added it in the panel, but a rule makes the agent ask
   * first, or keeps it out.
   */
  can: z.enum(['folder', 'read', 'edit', 'asks', 'blocked']),
  /** Who gave it: you on a card in this session, your own settings, the project's (shared, or just yours), your organisation, or you in the panel. */
  from: z.enum(['session', 'user', 'project', 'local', 'managed', 'added']),
  /** You added it in the panel, for this session or its whole project, so it can be removed there (also when another source gives more). */
  added: z.enum(['session', 'project']).optional(),
});
export type AccessFolder = z.infer<typeof AccessFolder>;

/** One permission rule of Claude Code's: what goes without asking, asks first or is blocked. */
export const AccessRule = z.object({
  /** As it is written, such as `Bash(npm test:*)`. May hold invisible characters: escape them where it shows. */
  rule: z.string(),
  behavior: z.enum(['allow', 'ask', 'deny']),
  /** As a folder's. `seshboard`: Seshboard starts the session with it, for its own tools. `claude`: Claude Code's own. */
  from: z.enum(['session', 'user', 'project', 'local', 'managed', 'seshboard', 'claude']),
  /** Your organisation allows only its own rules, so this one does nothing. */
  ignored: z.boolean(),
});
export type AccessRule = z.infer<typeof AccessRule>;

/** A web site the browser tools use without asking (docs/browser.md). */
export const AccessSite = z.object({
  /** An origin, a wildcard origin, or `*` for any site. */
  site: z.string(),
  /** `scripts`: it may also run scripts there and read its network. */
  kind: z.enum(['site', 'scripts']),
  /** For this session only, or always in its project. */
  from: z.enum(['session', 'project']),
});
export type AccessSite = z.infer<typeof AccessSite>;

/**
 * What a session may reach without asking, for the Access panel (docs/ui-patterns.md, The Access panel). Only what
 * Seshboard can know: a shell command reaches whatever your account does, unless a sandbox holds it.
 */
export const SessionAccess = z.object({
  /** Null when the agent keeps its own list, which Seshboard can't read (every provider but Claude Code). */
  folders: z.array(AccessFolder).nullable(),
  /** Every permission rule, null as `folders`. */
  rules: z.array(AccessRule).nullable(),
  /** The rules come from the running Claude Code, managed settings included. Otherwise from the settings files Seshboard can read. */
  live: z.boolean(),
  /** The session is in an added project, so a folder can be added for all its sessions. */
  inProject: z.boolean(),
  sites: z.array(AccessSite),
  /** The session has the browser tools. */
  browser: z.boolean(),
  /** Claude Code's sandbox is on in the settings the session reads. Null when Seshboard can't tell. */
  sandbox: z.boolean().nullable(),
});
export type SessionAccess = z.infer<typeof SessionAccess>;
