import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import { isSameOrInside, type AccessFolder } from '@seshboard/protocol';

/** Tools whose rule on a path opens that path, and what it lets them do. Claude Code applies an Edit rule to every tool that changes files, and a Read rule to every one that reads. */
const CAN: Record<string, AccessFolder['can']> = { Read: 'read', Edit: 'edit', Write: 'edit' };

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

/**
 * The folder (or file) a permission rule such as `Read(//Users/me/docs/**)` opens, or null when it has no path. As
 * Claude Code reads them: `//` starts at the disk's root, `~/` at the home folder, `/` at the settings' own folder and
 * anything else at the session's. A trailing `/**` or `/*` is dropped; another pattern stays as it is written.
 */
export function rulePath(content: string | undefined, { cwd, source, home, platform = process.platform }: RuleBase): string | null {
  const text = content?.trim();
  if (!text) return null;
  const bare = text.replace(/(?<=.)\/\*{1,2}$/, '');
  if (bare.startsWith('//')) {
    // On Windows the drive is the first folder: `//c/Users/me`.
    const drive = platform === 'win32' ? /^\/\/([A-Za-z])(?:\/(.*))?$/.exec(bare) : null;
    if (drive) return `${drive[1]!.toUpperCase()}:\\${(drive[2] ?? '').replaceAll('/', '\\')}`;
    return bare.slice(1);
  }
  if (bare === '~' || bare.startsWith('~/')) return join(home, bare.slice(1));
  if (bare.startsWith('/')) return join(source, bare);
  if (bare === '**' || bare === '*') return cwd;
  return resolve(cwd, bare);
}

/** `Read(//a/b/**)` as its tool and what is between the brackets. */
function parseRule(rule: string): { toolName: string; ruleContent?: string } {
  const match = /^([^()]+)\(([\s\S]*)\)$/.exec(rule.trim());
  return match ? { toolName: match[1]!, ruleContent: match[2]! } : { toolName: rule.trim() };
}

/** The folders some rules and added directories open. */
function foldersIn(rules: readonly { toolName: string; ruleContent?: string }[], directories: readonly string[], from: AccessFolder['from'], base: RuleBase): AccessFolder[] {
  const ruled = rules.flatMap((rule): AccessFolder[] => {
    const can = CAN[rule.toolName];
    const path = can ? rulePath(rule.ruleContent, base) : null;
    return can && path ? [{ path, can, from }] : [];
  });
  const added = directories.map((dir): AccessFolder => {
    const path = dir.trim();
    return { path: path === '~' || /^~[\\/]/.test(path) ? join(base.home, path.slice(1)) : isAbsolute(path) ? path : resolve(base.source, path), can: 'folder', from };
  });
  return [...added, ...ruled];
}

const MOST: Record<AccessFolder['can'], number> = { read: 0, folder: 1, edit: 2 };

/** Each folder once, with the most it allows, without the ones the session's own folder already covers. */
function distinct(folders: readonly AccessFolder[], cwd: string): AccessFolder[] {
  const byPath = new Map<string, AccessFolder>();
  for (const folder of folders) {
    if (isSameOrInside(folder.path, cwd)) continue;
    const seen = byPath.get(folder.path);
    if (!seen || MOST[folder.can] > MOST[seen.can]) byPath.set(folder.path, folder);
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}

export interface FolderAccessInput {
  /** The profile's config folder (`~/.claude`). */
  configDir: string;
  /** The session's folder, and the project settings' (its own folder: Claude Code reads `.claude` there). */
  cwd: string;
  /** What you allowed on this session's cards for the session only (`SessionHost.granted`). */
  granted: readonly PermissionUpdate[];
  home?: string;
}

/**
 * The folders outside its own a Claude Code session may use, from the settings it reads and from what you
 * allowed for the session, and whether its sandbox is on. Read-only: Claude Code stays the one that decides.
 */
export function readFolderAccess({ configDir, cwd, granted, home = homedir() }: FolderAccessInput): { folders: AccessFolder[]; sandbox: boolean } {
  const sources = [
    { from: 'user' as const, source: configDir, settings: readSettings(join(configDir, 'settings.json')) },
    { from: 'project' as const, source: cwd, settings: readSettings(join(cwd, '.claude', 'settings.json')) },
    { from: 'local' as const, source: cwd, settings: readSettings(join(cwd, '.claude', 'settings.local.json')) },
  ];
  let sandbox = false;
  const folders: AccessFolder[] = [];
  for (const { from, source, settings } of sources) {
    const permissions = record(settings?.permissions);
    folders.push(...foldersIn(strings(permissions?.allow).map(parseRule), strings(permissions?.additionalDirectories), from, { cwd, source, home }));
    // The later file wins, as in Claude Code.
    const enabled = record(settings?.sandbox)?.enabled;
    if (typeof enabled === 'boolean') sandbox = enabled;
  }
  for (const update of granted) {
    const base = { cwd, source: cwd, home };
    if (update.type === 'addDirectories') folders.push(...foldersIn([], update.directories, 'session', base));
    else if (update.type === 'addRules' && update.behavior === 'allow') folders.push(...foldersIn(update.rules, [], 'session', base));
  }
  return { folders: distinct(folders, cwd), sandbox };
}
