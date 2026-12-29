import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isReadGit, repoConfigRunsPrograms } from '../../host/sideQuestions.ts';
import { agyDataDir } from './agyFiles.ts';

/** Antigravity's settings file: `<gemini-dir>/antigravity-cli/settings.json`. Seshboard only reads it. */
export const agySettingsFile = (geminiDir: string) => join(agyDataDir(geminiDir), 'settings.json');

/** `permissions.allow` entries that only look: Antigravity's tool names for reading, searching and fetching. */
const READ_NAMES: ReadonlySet<string> = new Set(['read', 'view', 'search', 'grep', 'glob', 'list']);
/** Settings are a few lines: a bigger file isn't read. */
const MAX_SETTINGS_BYTES = 1_000_000;
const COMMAND_NAMES: ReadonlySet<string> = new Set(['command', 'bash', 'run_command', 'shell']);

/**
 * Which setting of Antigravity's own lets a tool that can change something run with no request, as a short phrase
 * ("Tool Permission is always-proceed"), or null when none does, or when the file is missing, doesn't parse or has a shape
 * not known here (then nothing is claimed: the backstop in `unaskedGuard` still stops a tool that runs unasked).
 * Checked live (agy 1.5.30): `toolPermission: "always-proceed"` and an allow entry `command(<exact command>)` or `command(*)`
 * make a command run with no request, in `<gemini-dir>/antigravity-cli/settings.json`. With `cwd`, a git read's rule is
 * safe only where the repository's config makes git run no program (`repoConfigRunsPrograms`).
 */
export async function agyUnsafeSetting(text: string | null, cwd?: string): Promise<string | null> {
  if (!text) return null;
  let settings: unknown;
  try {
    settings = JSON.parse(text);
  } catch {
    return null;
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null;
  const { toolPermission, permissions } = settings as { toolPermission?: unknown; permissions?: unknown };
  if (toolPermission === 'always-proceed') return 'Tool Permission is always-proceed';
  const allow = permissions && typeof permissions === 'object' ? (permissions as { allow?: unknown }).allow : null;
  if (!Array.isArray(allow)) return null;
  for (const entry of allow) {
    if (typeof entry !== 'string') continue;
    const match = /^\s*([^\s()]+)\s*(?:\((.*)\))?\s*$/s.exec(entry);
    const name = match?.[1]?.toLowerCase();
    if (!match || !name) continue;
    const pattern = match[2];
    if (READ_NAMES.has(name)) continue;
    // A command is as safe as the command it names: one without a wildcard that only reads (`git status`).
    if (COMMAND_NAMES.has(name) && pattern !== undefined && !/[*?[\]{}]/.test(pattern) && isReadGit(pattern) && (cwd === undefined || !(await repoConfigRunsPrograms(cwd)))) continue;
    return `the allow rule "${entry.trim()}"`;
  }
  return null;
}

/** The unsafe setting of this profile's file now, read each time (it is small, and a change takes effect at once). Null when there is no file or it can't be read. */
export async function agyUnsafeSettingIn(geminiDir: string, cwd?: string): Promise<string | null> {
  try {
    const file = agySettingsFile(geminiDir);
    // A pipe or /dev/zero behind the name must not freeze the engine: only a regular file that is small.
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > MAX_SETTINGS_BYTES) return null;
    return await agyUnsafeSetting(readFileSync(file, 'utf8'), cwd);
  } catch {
    return null;
  }
}
