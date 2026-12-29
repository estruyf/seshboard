import { z } from 'zod';

/** A folder outside the session's own that its file tools may use. */
export const AccessFolder = z.object({
  /** `ANY_FOLDER` for every folder on the computer. */
  path: z.string(),
  /** `folder`: treated as the session's own folder (an added directory). `read` and `edit`: a rule lets it read, or change, files there without asking. */
  can: z.enum(['folder', 'read', 'edit']),
  /** Who gave it: you on a card in this session, your own settings, or the project's (shared, or just yours). */
  from: z.enum(['session', 'user', 'project', 'local']),
});
export type AccessFolder = z.infer<typeof AccessFolder>;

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
  /** Null when the agent keeps its own list, which Seshboard can't read (every provider but Claude Code). Without managed settings, which Seshboard doesn't read. */
  folders: z.array(AccessFolder).nullable(),
  sites: z.array(AccessSite),
  /** The session has the browser tools. */
  browser: z.boolean(),
  /** Claude Code's sandbox is on in the settings the session reads. Null when Seshboard can't tell. */
  sandbox: z.boolean().nullable(),
});
export type SessionAccess = z.infer<typeof SessionAccess>;
