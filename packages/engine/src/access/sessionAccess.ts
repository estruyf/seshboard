import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, normalize, posix, resolve, win32 } from 'node:path';
import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import { ANY_FOLDER, isSameOrInside, trimTrailingSeparators, type AccessFolder, type AccessRule } from '@seshboard/protocol';
import { repositoryOf } from '../host/folderMove.ts';

/** Tools whose rule on a path opens that path, and what it lets them do. Claude Code applies an Edit rule to every tool that changes files, and a Read rule to every one that reads. */
const CAN = new Map<string, AccessFolder['can']>([['Read', 'read'], ['Edit', 'edit']]);
/** The other file tools count only without a path: Claude Code never matches a file against `Write(path)` or `Grep(path)`. */
const CAN_ALONE = new Map<string, AccessFolder['can']>([['Write', 'edit'], ['NotebookEdit', 'edit'], ['MultiEdit', 'edit'], ['Grep', 'read'], ['Glob', 'read']]);

type Settings = Record<string, unknown>;
const record = (value: unknown): Settings | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Settings) : null);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.trim() !== '') : []);

const readSettings = (path: string): Settings | null => {
  try {
    return record(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return null;
  }
};

/** Where a rule's path starts: `cwd` for a plain one, `source` (the folder its settings file belongs to) for one with a single slash. */
export interface RuleBase {
  cwd: string;
  source: string;
  home: string;
  platform?: string;
}

/** A path without `..`, doubled or trailing separators, so one folder is one row. The disk's root is every folder. */
const tidy = (path: string): string => {
  const clean = trimTrailingSeparators((/^[A-Za-z]:/.test(path) ? win32 : path.startsWith('/') ? posix : { normalize }).normalize(path));
  return clean === '/' ? ANY_FOLDER : clean;
};

/**
 * The folder (or file) a permission rule such as `Read(//Users/me/docs/**)` opens, `ANY_FOLDER` for the whole disk. As
 * Claude Code reads them: a tool alone counts everywhere, `//` starts at the disk's root, `~/` at the home folder, `/`
 * at the settings' own folder and anything else at the session's. A `/**` or `/*` at the end is dropped, another
 * pattern stays as it is written.
 */
export function rulePath(content: string | undefined, { cwd, source, home, platform = process.platform }: RuleBase): string {
  const text = content?.trim();
  if (!text) return ANY_FOLDER;
  const bare = text.replace(/(?:\/\*{1,2})+\/?$/, '');
  if (text.startsWith('//')) {
    if (bare.length <= 1) return ANY_FOLDER;
    // On Windows the drive is the first folder: `//c/Users/me`.
    const drive = platform === 'win32' ? /^\/\/([A-Za-z])(?:\/(.*))?$/.exec(bare) : null;
    return tidy(drive ? `${drive[1]!.toUpperCase()}:\\${(drive[2] ?? '').replaceAll('/', '\\')}` : bare.slice(1));
  }
  if (bare === '~' || bare.startsWith('~/')) return tidy(join(home, bare.slice(1)));
  if (text.startsWith('/')) return tidy(join(source, bare));
  if (bare === '**' || bare === '*') return tidy(cwd);
  return tidy(resolve(cwd, bare));
}

/** `Read(//a/b/**)` as its tool and what is between the brackets. */
function parseRule(rule: string): { toolName: string; ruleContent?: string } {
  const match = /^([^()]+)\(([\s\S]*)\)$/.exec(rule.trim());
  return match ? { toolName: match[1]!, ruleContent: match[2]! } : { toolName: rule.trim() };
}

type Rule = { toolName: string; ruleContent?: string };

/** A rule as a settings file writes it. */
const ruleText = ({ toolName, ruleContent }: Rule): string => (ruleContent === undefined ? toolName : `${toolName}(${ruleContent})`);

/** Where Claude Code says a rule comes from (`SDKPermissionRuleEntry.source`). Any other source is Claude Code's own. */
const LIVE_FROM = new Map<string, AccessRule['from']>([
  ['userSettings', 'user'],
  ['projectSettings', 'project'],
  ['localSettings', 'local'],
  ['policySettings', 'managed'],
  ['session', 'session'],
  ['command', 'session'],
  // Seshboard starts Claude Code, so what is on its command line and in its flag settings is Seshboard's.
  ['cliArg', 'seshboard'],
  ['flagSettings', 'seshboard'],
]);
const BEHAVIORS = ['allow', 'ask', 'deny'] as const;

/** What a running Claude Code says about its own permissions. */
export interface LiveAccess {
  rules: AccessRule[];
  /** Directories your organisation's managed settings add. */
  managedDirectories: string[];
  /** Your organisation allows only its own rules: the settings files' and the cards' do nothing. */
  managedOnly: boolean;
  /** Settings files it couldn't read, and so left out whole. */
  skipped: string[];
}

/** Claude Code's answer to `list_permission_rules`, which the SDK leaves out of its types: null when it isn't one. */
export function parseLiveAccess(answer: unknown): LiveAccess | null {
  const state = record(record(answer)?.state);
  if (!state || !Array.isArray(state.rules)) return null;
  const rules = state.rules.flatMap((entry: unknown): AccessRule[] => {
    const { rule, behavior, source, notInEffect } = record(entry) ?? {};
    const known = BEHAVIORS.find((b) => b === behavior);
    return typeof rule === 'string' && known ? [{ rule, behavior: known, from: LIVE_FROM.get(String(source)) ?? 'claude', ignored: notInEffect === true }] : [];
  });
  const directories = Array.isArray(state.workspaceDirectories) ? state.workspaceDirectories.map(record) : [];
  return {
    rules,
    managedDirectories: strings(directories.filter((d) => d?.source === 'policySettings').map((d) => d?.path)),
    managedOnly: state.managedOnly === true,
    skipped: Array.isArray(state.errors) ? strings(state.errors.map((e) => record(e)?.file)) : [],
  };
}

/** The folders some rules on reading and editing are about. */
function ruled(rules: readonly Rule[], from: AccessFolder['from'], base: RuleBase): AccessFolder[] {
  return rules.flatMap((rule): AccessFolder[] => {
    const can = CAN.get(rule.toolName);
    return can ? [{ path: rulePath(rule.ruleContent, base), can, from }] : [];
  });
}

/** Any folder, for each other file tool allowed alone. Denied, Read and Edit still do the same, so those block nothing here. */
const anywhere = (rules: readonly Rule[], from: AccessFolder['from']): AccessFolder[] =>
  rules.flatMap((rule) => {
    const can = rule.ruleContent?.trim() ? undefined : CAN_ALONE.get(rule.toolName);
    return can ? [{ path: ANY_FOLDER, can, from }] : [];
  });

/** The folders added as the session's own. */
const added = (directories: readonly string[], from: AccessFolder['from'], base: RuleBase): AccessFolder[] =>
  directories.map((dir) => {
    const path = dir.trim();
    return { path: tidy(path === '~' || /^~[\\/]/.test(path) ? join(base.home, path.slice(1)) : isAbsolute(path) ? path : resolve(base.source, path)), can: 'folder', from };
  });

/**
 * What is left of a folder once the deny and ask rules had their say (Claude Code reads them before the allow ones).
 * Reading denied blocks editing too. An added folder that only asks before it reads keeps its row, as edits there may
 * still go without asking. So does a folder with a rule on a part of it.
 */
function afterBlocks(folder: AccessFolder, denied: readonly AccessFolder[], asks: readonly AccessFolder[]): AccessFolder[] {
  const covered = (can: AccessFolder['can'], rules: readonly AccessFolder[]) => rules.some((r) => r.can === can && (r.path === ANY_FOLDER || (folder.path !== ANY_FOLDER && isSameOrInside(folder.path, r.path))));
  const noEdits = covered('edit', denied) || covered('edit', asks);
  // One you added keeps its row, so you see why the agent still can't use it, and can remove it.
  const gone: AccessFolder[] = folder.added ? [{ ...folder, can: covered('read', denied) ? 'blocked' : 'asks' }] : [];
  if (covered('read', denied) || (folder.can === 'read' && covered('read', asks)) || (folder.can === 'edit' && noEdits)) return gone;
  if (folder.can !== 'folder' || !noEdits) return [folder];
  return covered('read', asks) ? gone : [{ ...folder, can: 'read' }];
}

const MOST: Record<AccessFolder['can'], number> = { blocked: -2, asks: -1, read: 0, folder: 1, edit: 2 };

/** Each folder once, with the most it allows, without the ones the session's own folder already covers. Any folder comes first. */
function distinct(folders: readonly AccessFolder[], cwd: string): AccessFolder[] {
  const byPath = new Map<string, AccessFolder>();
  for (const folder of folders) {
    if (folder.path !== ANY_FOLDER && isSameOrInside(folder.path, cwd)) continue;
    const seen = byPath.get(folder.path);
    const most = !seen || MOST[folder.can] > MOST[seen.can] ? folder : seen;
    const added = seen?.added ?? folder.added;
    byPath.set(folder.path, added ? { ...most, added } : most);
  }
  return [...byPath.values()].sort((a, b) => Number(b.path === ANY_FOLDER) - Number(a.path === ANY_FOLDER) || a.path.localeCompare(b.path));
}

export interface FolderAccessInput {
  /** The profile's config folder (`~/.claude`). */
  configDir: string;
  /**
   * The session's folder. Claude Code reads the shared `.claude/settings.json` there, and `settings.local.json` in the
   * repository's main checkout, also for a worktree and a folder inside it.
   */
  cwd: string;
  /** What you allowed on this session's cards for the session only (`SessionHost.granted`). */
  granted: readonly PermissionUpdate[];
  /** What you added in the panel (`AddedFolders`). */
  added?: { session: readonly string[]; project: readonly string[] };
  /** What the running Claude Code says; without it the rules are the settings files' and the cards'. */
  live?: LiveAccess | null;
  home?: string;
  platform?: string;
}

/**
 * The folders outside its own a Claude Code session may use, from the settings it reads, from what you allowed for the
 * session and from what you added in the panel, its permission rules, and whether its sandbox is on. Read-only: Claude
 * Code stays the one that decides. An organisation's managed settings come only from a running Claude Code (`live`).
 */
export function readFolderAccess({ configDir, cwd, granted, added: own, live, home = homedir(), platform = process.platform }: FolderAccessInput): { folders: AccessFolder[]; rules: AccessRule[]; sandbox: boolean } {
  // Not on Windows, where Claude Code keeps to the session's folder. An older file in the session's own folder counts
  // too, before the main checkout's.
  const main = platform === 'win32' ? cwd : repositoryOf(cwd, home);
  const locals = main === home || main === resolve(cwd) ? [cwd] : [cwd, main];
  const settingsIn = (path: string) => (live?.skipped.includes(path) ? null : readSettings(path));
  const sources = [
    { from: 'user' as const, source: configDir, settings: settingsIn(join(configDir, 'settings.json')) },
    { from: 'project' as const, source: cwd, settings: settingsIn(join(cwd, '.claude', 'settings.json')) },
    // A rule with a single slash starts at the session's folder in both.
    ...locals.map((dir) => ({ from: 'local' as const, source: cwd, settings: settingsIn(join(dir, '.claude', 'settings.local.json')) })),
  ];
  let sandbox = false;
  // Yours first: with as much from two sources, the row is the one you can remove.
  const mine = (paths: readonly string[] | undefined, scope: 'session' | 'project') => (paths ?? []).map((path): AccessFolder => ({ path: tidy(path), can: 'folder', from: 'added', added: scope }));
  const folders: AccessFolder[] = [...mine(own?.project, 'project'), ...mine(own?.session, 'session')];
  const denied: AccessFolder[] = [];
  const asks: AccessFolder[] = [];
  const rules: AccessRule[] = [];
  const list = (texts: readonly string[], behavior: AccessRule['behavior'], from: AccessRule['from']) => rules.push(...texts.map((rule) => ({ rule, behavior, from, ignored: false })));
  const allowed = (parsed: readonly Rule[], from: AccessFolder['from'], base: RuleBase) => [...ruled(parsed, from, base), ...anywhere(parsed, from)];
  for (const { from, source, settings } of sources) {
    const permissions = record(settings?.permissions);
    const base = { cwd, source, home, platform };
    folders.push(...added(strings(permissions?.additionalDirectories), from, base));
    const [allow, ask, deny] = [strings(permissions?.allow), strings(permissions?.ask), strings(permissions?.deny)];
    if (!live?.managedOnly) {
      folders.push(...allowed(allow.map(parseRule), from, base));
      denied.push(...ruled(deny.map(parseRule), from, base));
      asks.push(...ruled(ask.map(parseRule), from, base));
    }
    list(allow, 'allow', from);
    list(ask, 'ask', from);
    list(deny, 'deny', from);
    // The later file wins, as in Claude Code.
    const enabled = record(settings?.sandbox)?.enabled;
    if (typeof enabled === 'boolean') sandbox = enabled;
  }
  const base = { cwd, source: cwd, home, platform };
  for (const update of granted) {
    if (update.type === 'addDirectories') folders.push(...added(update.directories, 'session', base));
    else if (update.type === 'addRules') {
      list(update.rules.map(ruleText), update.behavior, 'session');
      if (live?.managedOnly) continue;
      if (update.behavior === 'allow') folders.push(...allowed(update.rules, 'session', base));
      else (update.behavior === 'deny' ? denied : asks).push(...ruled(update.rules, 'session', base));
    }
  }
  if (live) {
    // shortcut: a managed rule with a single slash starts at the session's folder here, as Claude Code doesn't say where
    // the managed settings file is.
    const managed = (behavior: AccessRule['behavior']) => live.rules.filter((r) => r.from === 'managed' && r.behavior === behavior).map((r) => parseRule(r.rule));
    folders.push(...added(live.managedDirectories, 'managed', base), ...allowed(managed('allow'), 'managed', base));
    denied.push(...ruled(managed('deny'), 'managed', base));
    asks.push(...ruled(managed('ask'), 'managed', base));
  }
  // Claude Code has no sandbox on Windows itself, whatever the settings say.
  return { folders: distinct(folders.flatMap((folder) => afterBlocks(folder, denied, asks)), cwd), rules: live?.rules ?? rules, sandbox: sandbox && platform !== 'win32' };
}
