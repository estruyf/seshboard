import { lstatSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.jsonl)?$/i;

/**
 * Only Claude Code session files may go to the Trash: a transcript
 * (`<uuid>.jsonl`) or its subagent folder (`<uuid>`) inside the projects folder.
 * A second guard behind the engine's own checks.
 */
export function isTrashableSessionPath(path: string, claudeConfigDir: string): boolean {
  const projects = join(claudeConfigDir, 'projects') + sep;
  return resolve(path) === path && path.startsWith(projects) && SESSION_ID.test(basename(path));
}

const SESSION_FOLDER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A GitHub Copilot session's folder (`<COPILOT_HOME>/session-state/<uuid>`): its events, its `workspace.yaml` and
 * Copilot's file-change captures. A real folder directly inside `session-state`, never a link, the folder itself or a
 * file in it.
 */
export function isTrashableCopilotSession(path: string, copilotHome: string): boolean {
  if (resolve(path) !== path || resolve(copilotHome) !== copilotHome || copilotHome === sep) return false;
  if (dirname(path) !== join(copilotHome, 'session-state') || !SESSION_FOLDER.test(basename(path))) return false;
  try {
    return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
  } catch {
    return false;
  }
}

/** A Codex rollout file's name: `rollout-<timestamp>-<thread id>.jsonl`, or `.jsonl.zst` once Codex compressed it. */
const CODEX_ROLLOUT = /^rollout-[0-9A-Za-z.-]+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl(?:\.zst)?$/i;

/**
 * An OpenAI Codex session's rollout file: a real file directly in a day's folder (`<CODEX_HOME>/sessions/YYYY/MM/DD/`)
 * or in `<CODEX_HOME>/archived_sessions/`, named like a rollout. Never a folder, a link, or a file anywhere else, and
 * the folders above it must really be inside `CODEX_HOME` (no linked day or year folder leading out).
 */
export function isTrashableCodexSession(path: string, codexHome: string): boolean {
  if (resolve(path) !== path || resolve(codexHome) !== codexHome || codexHome === sep) return false;
  if (!CODEX_ROLLOUT.test(basename(path))) return false;
  const folder = dirname(path);
  const day = basename(folder);
  const month = basename(dirname(folder));
  const year = basename(dirname(dirname(folder)));
  const inDay = dirname(dirname(dirname(folder))) === join(codexHome, 'sessions') && /^\d{4}$/.test(year) && /^\d{2}$/.test(month) && /^\d{2}$/.test(day);
  if (!inDay && folder !== join(codexHome, 'archived_sessions')) return false;
  try {
    const realHome = realpathSync(codexHome);
    if (realpathSync(folder) !== join(realHome, folder.slice(codexHome.length + 1))) return false;
    return lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    // A missing folder, ENOTDIR, EACCES or a link loop: refuse rather than fail the request.
    return false;
  }
}

/**
 * What Delete moves to the Trash of a Google Antigravity conversation, in the profile's `--gemini-dir`
 * (`<dir>/antigravity-cli/`): its history `conversations/<uuid>.db` and `annotations/<uuid>.pbtxt` (real files), and its
 * folder `brain/<uuid>` (a real folder). Never a link, another file, or anything outside those three folders, and the
 * folders above it must really be inside the profile's folder.
 */
export function isTrashableAgySession(path: string, agyHome: string): boolean {
  if (resolve(path) !== path || resolve(agyHome) !== agyHome || agyHome === sep) return false;
  const data = join(agyHome, 'antigravity-cli');
  const folder = dirname(path);
  const name = basename(path);
  const kind =
    folder === join(data, 'conversations') && /^[0-9a-f-]{36}\.db$/i.test(name) && SESSION_FOLDER.test(name.slice(0, -3))
      ? 'file'
      : folder === join(data, 'annotations') && /^[0-9a-f-]{36}\.pbtxt$/i.test(name) && SESSION_FOLDER.test(name.slice(0, -6))
        ? 'file'
        : folder === join(data, 'brain') && SESSION_FOLDER.test(name)
          ? 'folder'
          : null;
  if (!kind) return false;
  try {
    if (realpathSync(folder) !== join(realpathSync(agyHome), folder.slice(agyHome.length + 1))) return false;
    const stat = lstatSync(path, { throwIfNoEntry: false });
    return kind === 'file' ? (stat?.isFile() ?? false) : (stat?.isDirectory() ?? false);
  } catch {
    return false;
  }
}

/**
 * A Vibe session's folder (`<VIBE_HOME>/logs/session/unified/<session id>`): its journal and chunk files, all of it in
 * one folder. A real folder named by Vibe's uuid, directly inside `unified`, whose folders above are really inside
 * the profile's folder; never a link, the folders themselves or a file in it.
 */
export function isTrashableVibeSession(path: string, vibeHome: string): boolean {
  if (resolve(path) !== path || resolve(vibeHome) !== vibeHome || vibeHome === sep) return false;
  const folder = dirname(path);
  if (folder !== join(vibeHome, 'logs', 'session', 'unified') || !SESSION_FOLDER.test(basename(path))) return false;
  try {
    // The folders above it must really be inside the profile's folder: a linked `logs`, `session` or `unified` would
    // send a folder from somewhere else to the Trash.
    if (realpathSync(folder) !== join(realpathSync(vibeHome), 'logs', 'session', 'unified')) return false;
    return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
  } catch {
    return false;
  }
}

/** A Claude Code config folder named by the engine: an absolute, normalised path with a projects folder. */
export function isConfigDir(dir: unknown): dir is string {
  if (typeof dir !== 'string' || resolve(dir) !== dir || dir === sep) return false;
  try {
    return statSync(join(dir, 'projects'), { throwIfNoEntry: false })?.isDirectory() ?? false;
  } catch {
    // ENOTDIR, EACCES, ELOOP: not a folder we can use.
    return false;
  }
}

/** A `.git` folder anywhere in the path, in any case (APFS is case-insensitive, so `.GIT` is the same folder). */
const hasGitSegment = (relative: string) => relative.split(sep).some((segment) => segment.toLowerCase() === '.git');

/**
 * Folders by their real names. On Windows that is the native call: Node's own keeps a short 8.3 name such as
 * `GIT~1` as written, which would hide a `.git` folder from `hasGitSegment`.
 */
const realFolder = (path: string, platform: string) => (platform === 'win32' ? realpathSync.native(path) : realpathSync(path));

/**
 * A file a "revert" may move to the Trash: a regular file inside a git checkout
 * (one with a `.git` entry at its root), never the root itself or anything in a `.git` folder,
 * the checkout's or a nested one's. Symlinked folders are resolved first, so a link can't lead outside.
 */
export function isTrashableRepoFile(path: string, repoRoot: string, platform: string = process.platform): boolean {
  if (resolve(path) !== path || resolve(repoRoot) !== repoRoot) return false;
  if (!path.startsWith(repoRoot + sep) || hasGitSegment(path.slice(repoRoot.length + 1))) return false;
  // On Windows a colon after the drive names an NTFS stream (`.git::$INDEX_ALLOCATION` is the `.git` folder), never a file.
  if (platform === 'win32' && path.slice(2).includes(':')) return false;
  try {
    if (!statSync(join(repoRoot, '.git'), { throwIfNoEntry: false })) return false;
    // The file itself may be a symlink (it's the link that goes to the Trash), but the folders above it must
    // really be inside the checkout.
    const realRoot = realFolder(repoRoot, platform);
    const realPath = join(realFolder(dirname(path), platform), basename(path));
    if (!realPath.startsWith(realRoot + sep) || hasGitSegment(realPath.slice(realRoot.length + 1))) return false;
    const stat = lstatSync(realPath, { throwIfNoEntry: false });
    return !!stat && (stat.isFile() || stat.isSymbolicLink());
  } catch {
    // A missing parent, ENOTDIR, EACCES or a symlink loop: refuse rather than fail the request.
    return false;
  }
}

/** An imported theme's file: a `.json` file directly inside the themes folder, never the folder itself or anything through a link. */
export function isTrashableThemeFile(path: string, themesDir: string): boolean {
  if (resolve(path) !== path || resolve(themesDir) !== themesDir) return false;
  if (dirname(path) !== themesDir || !/^[a-z0-9][a-z0-9-]*\.json$/.test(basename(path))) return false;
  try {
    return lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return false;
  }
}

/**
 * A memory file (shared with the team and taken out of memory): a `.md` file, not the `MEMORY.md` index, directly
 * inside a memory folder (one named `memory`, or holding a `MEMORY.md`), and a regular file, not a link.
 */
export function isTrashableMemoryFile(path: string, memoryDir: string): boolean {
  if (resolve(path) !== path || resolve(memoryDir) !== memoryDir || memoryDir === sep) return false;
  const name = basename(path);
  // MEMORY.md in any case: on a disk that ignores case (Windows, and macOS by default) `memory.md` is the index too.
  if (dirname(path) !== memoryDir || !name.endsWith('.md') || name.toLowerCase() === 'memory.md') return false;
  try {
    if (basename(memoryDir) !== 'memory' && !statSync(join(memoryDir, 'MEMORY.md'), { throwIfNoEntry: false })?.isFile()) return false;
    return lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return false;
  }
}

/** The project instruction files a share can create, so undoing it may remove them again. */
const INSTRUCTION_FILE = /^(?:CLAUDE\.md|CLAUDE\.local\.md|\.claude\/CLAUDE\.md|\.claude\/rules\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*\.md)$/;

/**
 * An instruction file a share made (undoing it): CLAUDE.md, CLAUDE.local.md, .claude/CLAUDE.md or a rule in
 * .claude/rules/, inside the project once its folders are resolved, and a regular file.
 */
export function isTrashableInstructionFile(path: string, projectRoot: string): boolean {
  if (resolve(path) !== path || resolve(projectRoot) !== projectRoot || projectRoot === sep) return false;
  if (!path.startsWith(projectRoot + sep) || !INSTRUCTION_FILE.test(path.slice(projectRoot.length + 1).split(sep).join('/'))) return false;
  try {
    const realRoot = realpathSync(projectRoot);
    const realPath = join(realpathSync(dirname(path)), basename(path));
    if (!realPath.startsWith(realRoot + sep)) return false;
    return lstatSync(realPath, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return false;
  }
}

/** What device sync may take off a device in each kind of folder: the files it syncs there (`itemSources.ts` in the engine). */
const SYNC_FILES: Record<'claude' | 'codex' | 'copilot', { files: readonly string[]; trees: ReadonlyArray<{ dir: string; ext: RegExp }> }> = {
  claude: {
    files: ['settings.json', 'CLAUDE.md'],
    trees: [
      { dir: 'rules', ext: /\.md$/ },
      { dir: 'agents', ext: /\.md$/ },
      { dir: 'commands', ext: /\.md$/ },
    ],
  },
  codex: {
    files: ['config.toml', 'AGENTS.md', 'hooks.json'],
    trees: [
      { dir: 'rules', ext: /\.(?:rules|md)$/ },
      { dir: 'agents', ext: /\.toml$/ },
      { dir: 'memories', ext: /\.(?:md|json|txt)$/ },
    ],
  },
  copilot: {
    files: ['settings.json', 'mcp-config.json', 'copilot-instructions.md'],
    trees: [
      { dir: 'instructions', ext: /\.md$/ },
      { dir: 'agents', ext: /\.md$/ },
      { dir: 'hooks', ext: /\.(?:json|sh|ps1|md)$/ },
    ],
  },
};

/**
 * A file device sync owns, which an item deleted on another device takes off this one: in a tool's config folder
 * (`claude`, `codex`, `copilot`), one of the files it syncs there (settings, instructions, a rule, agent, command, hook
 * or Codex memory, a skill's folder or a file in it); in a memory folder (`memory`), a memory file directly in it, never
 * `MEMORY.md`. Never the folder itself, the home folder, a hidden file or folder, a link, or anything reached through a
 * linked folder. `home` is the user's home folder (a folder named for sync can't be it).
 */
export function isTrashableSyncPath(path: string, folder: string, kind: 'claude' | 'codex' | 'copilot' | 'memory', home: string): boolean {
  if (resolve(path) !== path || resolve(folder) !== folder || folder === sep || folder === resolve(home) || dirname(folder) === folder) return false;
  if (!path.startsWith(folder + sep)) return false;
  const parts = path.slice(folder.length + 1).split(sep);
  if (parts.some((part) => part === '' || part.startsWith('.'))) return false;
  const rel = parts.join('/');
  let want: 'file' | 'folder' | null = null;
  if (kind === 'memory') {
    if (parts.length === 1 && rel.endsWith('.md') && rel.toLowerCase() !== 'memory.md') want = 'file';
  } else {
    const spec = SYNC_FILES[kind];
    if (parts.length === 1 && spec.files.includes(rel)) want = 'file';
    else if (parts[0] === 'skills' && parts.length === 2) want = 'folder';
    else if (parts[0] === 'skills' && parts.length > 2) want = 'file';
    else if (parts.length > 1 && spec.trees.some((tree) => tree.dir === parts[0] && tree.ext.test(rel))) want = 'file';
  }
  if (!want) return false;
  try {
    // The folders above it must really be inside the folder: no linked folder leading out.
    if (realpathSync(dirname(path)) !== join(realpathSync(folder), ...parts.slice(0, -1))) return false;
    const stat = lstatSync(path, { throwIfNoEntry: false });
    return want === 'file' ? (stat?.isFile() ?? false) : (stat?.isDirectory() ?? false);
  } catch {
    return false;
  }
}

/** A canvas's folder name (`CANVAS_ID` in the engine's canvas host). */
const CANVAS_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Folders sync never reads inside a canvas, so never takes anything out of. */
const CANVAS_SKIP = new Set(['node_modules', '__pycache__', '.venv', 'venv', 'dist', 'build', '.cache']);

/**
 * Device sync taking one of your canvases off this device (deleted on another one), or a file a newer version of it
 * no longer has: a canvas's folder straight inside your canvases folder (with its `canvas.mjs`), or a file inside one,
 * never hidden, never in `node_modules`, never through a link. `canvasesFolder` is the folder main knows as yours.
 */
export function isTrashableCanvasPath(path: string, canvasesFolder: string, home: string): boolean {
  if (resolve(path) !== path || resolve(canvasesFolder) !== canvasesFolder || canvasesFolder === resolve(home) || dirname(canvasesFolder) === canvasesFolder) return false;
  if (!path.startsWith(canvasesFolder + sep)) return false;
  const parts = path.slice(canvasesFolder.length + 1).split(sep);
  if (parts.some((part) => part === '' || part.startsWith('.')) || !CANVAS_NAME.test(parts[0]!)) return false;
  if (parts.slice(1, -1).some((part) => CANVAS_SKIP.has(part))) return false;
  try {
    if (realpathSync(dirname(path)) !== join(realpathSync(canvasesFolder), ...parts.slice(0, -1))) return false;
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (parts.length === 1) return (stat?.isDirectory() ?? false) && (lstatSync(join(path, 'canvas.mjs'), { throwIfNoEntry: false })?.isFile() ?? false);
    return stat?.isFile() ?? false;
  } catch {
    return false;
  }
}

/**
 * Seshboard's own instructions file for Copilot CLI's personal memory (`<COPILOT_HOME>/instructions/seshboard-memory.instructions.md`),
 * when Copilot stops using the personal memory: that file and nothing else, a real file, not reached through a link.
 */
export function isTrashableCopilotMemoryFile(path: string, copilotHome: string): boolean {
  if (resolve(path) !== path || resolve(copilotHome) !== copilotHome || copilotHome === sep) return false;
  if (path !== join(copilotHome, 'instructions', 'seshboard-memory.instructions.md')) return false;
  try {
    if (realpathSync(dirname(path)) !== join(realpathSync(copilotHome), 'instructions')) return false;
    return lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return false;
  }
}

/**
 * An AGENTS.md or GEMINI.md Seshboard made for the personal memory, once its block is out again: that one file in the
 * tool's own folder, a real file (not a link) with nothing in it.
 */
export function isTrashableEmptyRulesFile(path: string, home: string): boolean {
  if (resolve(path) !== path || resolve(home) !== home || home === sep) return false;
  if (path !== join(home, 'AGENTS.md') && path !== join(home, 'GEMINI.md')) return false;
  try {
    if (realpathSync(dirname(path)) !== realpathSync(home)) return false;
    const stat = lstatSync(path, { throwIfNoEntry: false });
    return (stat?.isFile() ?? false) && stat!.size === 0;
  } catch {
    return false;
  }
}
