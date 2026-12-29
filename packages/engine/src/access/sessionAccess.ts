import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, normalize, posix, resolve, win32 } from 'node:path';
import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import { ANY_FOLDER, isSameOrInside, trimTrailingSeparators, type AccessFolder } from '@seshboard/protocol';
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
  if (covered('read', denied) || (folder.can === 'read' && covered('read', asks)) || (folder.can === 'edit' && noEdits)) return [];
  if (folder.can !== 'folder' || !noEdits) return [folder];
  return covered('read', asks) ? [] : [{ ...folder, can: 'read' }];
}

const MOST: Record<AccessFolder['can'], number> = { read: 0, folder: 1, edit: 2 };

/** Each folder once, with the most it allows, without the ones the session's own folder already covers. Any folder comes first. */
function distinct(folders: readonly AccessFolder[], cwd: string): AccessFolder[] {
  const byPath = new Map<string, AccessFolder>();
  for (const folder of folders) {
    if (folder.path !== ANY_FOLDER && isSameOrInside(folder.path, cwd)) continue;
    const seen = byPath.get(folder.path);
    if (!seen || MOST[folder.can] > MOST[seen.can]) byPath.set(folder.path, folder);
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
  home?: string;
  platform?: string;
}

/**
 * The folders outside its own a Claude Code session may use, from the settings it reads and from what you
 * allowed for the session, and whether its sandbox is on. Read-only: Claude Code stays the one that decides. An
 * organisation's managed settings aren't read (the panel says so).
 */
export function readFolderAccess({ configDir, cwd, granted, home = homedir(), platform = process.platform }: FolderAccessInput): { folders: AccessFolder[]; sandbox: boolean } {
  // Not on Windows, where Claude Code keeps to the session's folder. An older file in the session's own folder counts
  // too, before the main checkout's.
  const main = platform === 'win32' ? cwd : repositoryOf(cwd, home);
  const locals = main === home || main === resolve(cwd) ? [cwd] : [cwd, main];
  const sources = [
    { from: 'user' as const, source: configDir, settings: readSettings(join(configDir, 'settings.json')) },
    { from: 'project' as const, source: cwd, settings: readSettings(join(cwd, '.claude', 'settings.json')) },
    // A rule with a single slash starts at the session's folder in both.
    ...locals.map((dir) => ({ from: 'local' as const, source: cwd, settings: readSettings(join(dir, '.claude', 'settings.local.json')) })),
  ];
  let sandbox = false;
  const folders: AccessFolder[] = [];
  const denied: AccessFolder[] = [];
  const asks: AccessFolder[] = [];
  for (const { from, source, settings } of sources) {
    const permissions = record(settings?.permissions);
    const base = { cwd, source, home, platform };
    const allow = strings(permissions?.allow).map(parseRule);
    folders.push(...added(strings(permissions?.additionalDirectories), from, base), ...ruled(allow, from, base), ...anywhere(allow, from));
    denied.push(...ruled(strings(permissions?.deny).map(parseRule), from, base));
    asks.push(...ruled(strings(permissions?.ask).map(parseRule), from, base));
    // The later file wins, as in Claude Code.
    const enabled = record(settings?.sandbox)?.enabled;
    if (typeof enabled === 'boolean') sandbox = enabled;
  }
  const base = { cwd, source: cwd, home, platform };
  for (const update of granted) {
    if (update.type === 'addDirectories') folders.push(...added(update.directories, 'session', base));
    else if (update.type === 'addRules' && update.behavior === 'allow') folders.push(...ruled(update.rules, 'session', base), ...anywhere(update.rules, 'session'));
    else if (update.type === 'addRules') (update.behavior === 'deny' ? denied : asks).push(...ruled(update.rules, 'session', base));
  }
  // Claude Code has no sandbox on Windows itself, whatever the settings say.
  return { folders: distinct(folders.flatMap((folder) => afterBlocks(folder, denied, asks)), cwd), sandbox: sandbox && platform !== 'win32' };
}
