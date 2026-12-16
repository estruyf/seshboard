import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { toolGroup, type SourceStatus, type SourceTool } from '@seshboard/protocol';

/*
 * What a companion's sources are made of (#424, section 3): installed skills read from their SKILL.md, MCP servers and
 * connectors as Claude Code reports them, and the built-ins, each with a quick test. A skill's key is written where the
 * skill expects it and nowhere else: never into Seshboard's settings, a prompt or the log.
 */

/** An installed skill, as its folder and SKILL.md say. */
export interface SkillInfo {
  name: string;
  dir: string;
  description: string | null;
  /** Where it reads its key (`~` expanded), the field in that file, and a Keychain service it reads it from. Null: none found. */
  keyPath: string | null;
  keyField: string | null;
  keychain: string | null;
  readme: string | null;
  /** The text of its SKILL.md, to find the skills it builds on. */
  text: string;
}

const expand = (path: string, home: string) => (path.startsWith('~/') ? join(home, path.slice(2)) : path);

/**
 * What a SKILL.md says: its name and description (from its front matter), the file it reads a key from (a `~/…` path
 * to a .json, .env, .toml, .yaml or .txt file), the field in it (a JSON key or an env name with KEY or TOKEN), and a
 * Keychain service (`security find-generic-password … -s <service>`).
 */
export function readSkillFile(text: string, fallbackName: string, home: string): Omit<SkillInfo, 'dir' | 'readme'> {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  const field = (key: string) => {
    const m = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(front);
    return m ? m[1]!.trim().replace(/^["']|["']$/g, '') : null;
  };
  const path = /(~\/[^\s'"`()<>,;]+?\.(?:json|env|toml|ya?ml|txt|key))\b/.exec(text)?.[1] ?? null;
  let keyField: string | null = null;
  if (path) {
    keyField = path.endsWith('.env') ? (/\b([A-Z][A-Z0-9_]*(?:KEY|TOKEN)[A-Z0-9_]*)=/.exec(text)?.[1] ?? 'API_KEY') : path.endsWith('.json') ? (/"([A-Za-z_]*(?:[Kk]ey|[Tt]oken)[A-Za-z_]*)"\s*:/.exec(text)?.[1] ?? 'apiKey') : null;
  }
  const keychain = /security\s+find-generic-password[^\n]*?-s\s+["']?([\w.@-]+)/.exec(text)?.[1] ?? null;
  return { name: field('name') || fallbackName, description: field('description'), keyPath: path ? expand(path, home) : null, keyField, keychain, text };
}

/**
 * A folder of skills (each `<name>/SKILL.md`) and how Claude Code names the skills in it: plain for the profile's and a
 * project's own, `<plugin>:<name>` for a plugin's, `anthropic-skills:<name>` for the skills synced from claude.ai.
 */
export interface SkillRoot {
  dir: string;
  /** Put before the name with a colon (`worklog` gives `worklog:worklog`). Null: the name as it is. */
  prefix: string | null;
  /** Only these folders (a synced bucket's manifest lists them). Null: every folder with a SKILL.md. */
  only?: readonly string[] | null;
}

/** The prefix Claude Code gives the skills synced from claude.ai (`~/.claude/skills/synced/<bucket>/`). */
export const SYNCED_SKILL_PREFIX = 'anthropic-skills';

/**
 * The skills in these folders, the first of a name winning. Folders and skills may be symbolic links (a skills folder
 * kept in dotfiles); unreadable ones are left out.
 */
export function scanSkills(roots: readonly (string | SkillRoot)[], home: string): SkillInfo[] {
  const found = new Map<string, SkillInfo>();
  for (const root of roots) {
    const { dir, prefix, only } = typeof root === 'string' ? { dir: root, prefix: null, only: null } : root;
    let names: readonly string[] = [];
    try {
      names = only ?? readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (name.startsWith('.')) continue;
      const file = join(dir, name, 'SKILL.md');
      let text: string;
      try {
        text = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      const skill = readSkillFile(text, name, home);
      const full = prefix ? `${prefix}:${skill.name}` : skill.name;
      if (found.has(full)) continue;
      const readme = join(dir, name, 'README.md');
      found.set(full, { ...skill, name: full, dir: join(dir, name), readme: existsSync(readme) ? readme : null });
    }
  }
  return [...found.values()];
}

/** A skill's name without its plugin's or the synced prefix (`anthropic-skills:docs` gives `docs`). */
export const bareSkillName = (name: string): string => name.slice(name.lastIndexOf(':') + 1);

/**
 * The skill a source names: by its full name, or else (a source saved before the prefixes, or typed without one) the
 * one skill whose bare name it is. Null when there is none, or more than one.
 */
export function findSkill<S extends Pick<SkillInfo, 'name'>>(skills: readonly S[], ref: string): S | null {
  const exact = skills.find((s) => s.name === ref);
  if (exact) return exact;
  const bare = bareSkillName(ref);
  const same = skills.filter((s) => bareSkillName(s.name) === bare);
  return same.length === 1 ? same[0]! : null;
}

/** The skill folders a synced bucket holds: those its manifest lists, or every folder when it has none. */
function syncedBuckets(skillsDir: string): SkillRoot[] {
  const synced = join(skillsDir, 'synced');
  let buckets: string[];
  try {
    buckets = readdirSync(synced).filter((b) => !b.startsWith('.'));
  } catch {
    return [];
  }
  const roots: SkillRoot[] = [];
  for (const bucket of buckets) {
    const dir = join(synced, bucket);
    try {
      if (!statSync(dir).isDirectory()) continue;
    } catch {
      continue;
    }
    let only: string[] | null = null;
    try {
      const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { skills?: Array<{ skillId?: unknown; name?: unknown }> };
      // A skill the user made on claude.ai is listed by an id (`skill_01…`) while its folder carries its name, so both
      // are tried: the folder that has a SKILL.md is the one that counts.
      const listed = (manifest.skills ?? []).flatMap((s) => [s.skillId, s.name]).filter((n): n is string => typeof n === 'string' && !!n && !n.includes('/') && !n.includes('\\'));
      if (listed.length) only = [...new Set(listed)];
    } catch {
      // No manifest, or one this version doesn't know: every folder with a SKILL.md.
    }
    roots.push({ dir, prefix: SYNCED_SKILL_PREFIX, only });
  }
  return roots;
}

/**
 * The folders skills are installed in, as Claude Code finds them for a session: the profile's own, the ones synced from
 * claude.ai, its plugins', and each project's own.
 */
export function skillDirs(configDir: string, projectRoots: readonly string[]): SkillRoot[] {
  const own = join(configDir, 'skills');
  const dirs: SkillRoot[] = [{ dir: own, prefix: null }, ...syncedBuckets(own)];
  try {
    const file = JSON.parse(readFileSync(join(configDir, 'plugins', 'installed_plugins.json'), 'utf8')) as { plugins?: Record<string, unknown> };
    for (const [key, installs] of Object.entries(file.plugins ?? {})) {
      const latest = (Array.isArray(installs) ? installs.at(-1) : installs) as { installPath?: unknown } | undefined;
      // `worklog@estruyf` is the plugin `worklog`: its skills are `worklog:<name>`.
      if (typeof latest?.installPath === 'string') dirs.push({ dir: join(latest.installPath, 'skills'), prefix: key.split('@')[0] || null });
    }
  } catch {
    // No plugins, or a format this version doesn't know.
  }
  for (const root of projectRoots) dirs.push({ dir: join(root, '.claude', 'skills'), prefix: null });
  return dirs;
}

/** The skills a skill builds on: the others its SKILL.md names ("Builds on productive-api"). */
export function skillDeps(skill: Pick<SkillInfo, 'name' | 'text'>, all: readonly Pick<SkillInfo, 'name'>[]): string[] {
  // A SKILL.md names the others without their prefix ("Builds on productive-api"): a bare name counts for a skill of
  // the same group (the same plugin, or synced from claude.ai), the full name for any.
  const group = (name: string) => name.slice(0, Math.max(0, name.lastIndexOf(':')));
  const named = (name: string) => new RegExp(`(^|[^\\w:-])/?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w:-])`).test(skill.text);
  return all.filter((o) => o.name !== skill.name && (named(o.name) || (group(o.name) === group(skill.name) && named(bareSkillName(o.name))))).map((o) => o.name);
}

const status = (state: SourceStatus['state'], word: string, detail: string | null, at: number): SourceStatus => ({ state, word, detail, checkedAt: at });

/** A skill's test: its key file is there (or it needs none). */
export function skillStatus(skill: Pick<SkillInfo, 'keyPath'> | null, exists: (path: string) => boolean, at: number): SourceStatus {
  if (!skill) return status('failed', 'Not found', 'No skill of that name is installed here. It is tested again before each run.', at);
  if (!skill.keyPath) return status('ok', 'Works', 'installed', at);
  return exists(skill.keyPath) ? status('ok', 'Works', 'key found', at) : status('key-missing', 'Key missing', `No key at ${skill.keyPath}`, at);
}

/** An MCP server's or connector's test, from what Claude Code reports of it. */
export function mcpStatus(server: { status: string; error: string | null } | null, at: number): SourceStatus {
  if (!server) return status('failed', 'Not found', 'No MCP server or connector of that name.', at);
  if (server.status === 'connected') return status('ok', 'Works', 'connected', at);
  if (server.status === 'needs-auth') return status('signed-out', 'Signed out', 'Connect it again in claude.ai.', at);
  if (server.status === 'disabled') return status('off', 'Off', 'Turned off in Claude Code.', at);
  if (server.status === 'pending') return status('unknown', 'Checking', null, at);
  return status('failed', 'Failed', server.error, at);
}

/** An MCP server's tools with their groups, from Claude Code's report. */
export function serverToolsOf(tools: ReadonlyArray<{ name: string; description?: string | null; readOnly?: boolean; destructive?: boolean }>): SourceTool[] {
  return tools.map((t) => ({ name: t.name, description: t.description ?? null, group: toolGroup(t) }));
}

/** GitHub's test, from `gh auth status`: "connected as elio", or signed out. */
export function ghStatusOf(result: { code: number | null; stdout: string; stderr: string }, at: number): SourceStatus {
  const text = `${result.stdout}\n${result.stderr}`;
  if (result.code !== 0) return status('signed-out', 'Signed out', 'Run gh auth login.', at);
  const login = /account\s+(\S+)/.exec(text)?.[1] ?? /as\s+(\S+)/.exec(text)?.[1] ?? null;
  return status('ok', 'Works', login ? `connected as ${login.replace(/[()]/g, '')}` : 'connected', at);
}

/**
 * Writes a skill's key where it expects it: into its JSON file at `field` (keeping the rest), as `FIELD=…` in an env
 * file, or as the whole file otherwise. The folder is made, and the file is readable by you only.
 */
export function writeKey(path: string, field: string | null, key: string): void {
  mkdirSync(dirname(path), { recursive: true });
  let text: string;
  if (path.endsWith('.json')) {
    let current: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) current = parsed as Record<string, unknown>;
    } catch {
      // A new file.
    }
    text = `${JSON.stringify({ ...current, [field ?? 'apiKey']: key }, null, 2)}\n`;
  } else if (path.endsWith('.env') && field) {
    let lines: string[] = [];
    try {
      lines = readFileSync(path, 'utf8').split('\n').filter((l) => l && !l.startsWith(`${field}=`));
    } catch {
      // A new file.
    }
    text = `${[...lines, `${field}=${key}`].join('\n')}\n`;
  } else text = `${key}\n`;
  writeFileSync(path, text, { mode: 0o600 });
  chmodSync(path, 0o600);
}

const SHELL_META = /[;&|`$<>()\\\n\r]/;
const GH_READ = /^gh[ \t]+(?:(?:pr|issue|run|release|repo|workflow)[ \t]+(?:list|view|status|checks|diff)\b|auth[ \t]+status\b|search[ \t]+\w+|api[ \t]+\S+)/;
const GH_API_WRITE = /(?:^|[ \t])(?:-X|--method|-f|-F|--field|--raw-field|--input)(?:[ \t=]|$)/;

/**
 * The command as the shell sees its operators: quoted text left out where the shell takes it literally (inside single
 * quotes, and inside double quotes without `$`, a backtick or a backslash), so `--jq '.[] | .title'` has no pipe.
 * Null when a quote is left open.
 */
function outsideQuotes(command: string): string | null {
  let out = '';
  let quoted = '';
  let open: '"' | "'" | null = null;
  for (const char of command) {
    if (open) {
      if (char !== open) quoted += char;
      else {
        // Text in double quotes that the shell would expand is kept, so the check below still sees it.
        out += open === '"' && /[`$\\]/.test(quoted) ? quoted : 'q';
        open = null;
        quoted = '';
      }
    } else if (char === '"' || char === "'") open = char;
    else out += char;
  }
  return open ? null : out;
}

/** Whether a command runs only gh: no shell operator, redirect or expansion outside quoted text. */
function ghOnly(command: string): boolean {
  const bare = outsideQuotes(command);
  return bare !== null && !SHELL_META.test(bare);
}

/**
 * A gh command GitHub's built-in source allows at Read: listing and viewing, `gh api` without a method or fields. No
 * other shell; quoted text the shell takes literally (a `--jq` filter) may hold a pipe.
 */
export function isGhRead(command: string): boolean {
  const c = command.trim();
  if (!ghOnly(c) || !GH_READ.test(c)) return false;
  // Quotes come off before gh reads its words, so `'-X'` is still a method: look for one without them.
  return !/^gh[ \t]+api\b/.test(c) || !GH_API_WRITE.test(c.replace(/["']/g, ''));
}

/** A gh command at Draft or Act: any gh command, still no other shell. */
export const isGh = (command: string): boolean => /^gh[ \t]/.test(command.trim()) && ghOnly(command.trim());
