import { readdirSync } from 'node:fs';
import { extname, join } from 'node:path';

/**
 * Whether a quick question's folder has turned into a project: the rule behind "This looks like a project. Move it to a
 * folder of its own?". Notes (Markdown, text) never count; a project's own file, a source file or several other files
 * do. Pure over a list of paths, so it is tested without a disk.
 */

/** Files that only a project has, wherever they are in the folder. */
const PROJECT_FILES = new Set([
  'package.json', 'tsconfig.json', 'deno.json', 'bun.lockb', 'cargo.toml', 'go.mod', 'pyproject.toml', 'setup.py', 'requirements.txt', 'pipfile',
  'gemfile', 'composer.json', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'package.swift', 'cmakelists.txt', 'makefile', 'dockerfile', 'mix.exs',
  'pubspec.yaml', '.git',
]);

/** Source code, by extension. */
const SOURCE = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rb', '.go', '.rs', '.java', '.kt', '.swift', '.c', '.h', '.cc', '.cpp', '.hpp', '.cs', '.php',
  '.sh', '.ps1', '.html', '.css', '.scss', '.vue', '.svelte', '.lua', '.dart', '.zig', '.ex', '.exs', '.scala', '.sln', '.csproj',
]);

/** Notes and other files a question leaves that are not a project. */
const NOTES = new Set(['.md', '.markdown', '.txt', '.rst', '.org']);
const IGNORED = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);

/** How many other files make a project. */
export const SEVERAL_FILES = 3;

/** `paths` are relative to the folder, with `/` between parts; a folder named `.git` is listed as `.git`. */
export function looksLikeProject(paths: readonly string[]): boolean {
  let others = 0;
  for (const path of paths) {
    const name = (path.split('/').at(-1) ?? '').toLowerCase();
    if (!name || IGNORED.has(name)) continue;
    if (PROJECT_FILES.has(name)) return true;
    const ext = extname(name);
    if (SOURCE.has(ext)) return true;
    if (NOTES.has(ext)) continue;
    if (++others >= SEVERAL_FILES) return true;
  }
  return false;
}

/** Folders never looked into: what a build or an install makes (they only come with a project file anyway). */
const SKIPPED = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'target', 'dist', 'build', '.next']);

/**
 * The files in `dir` (a `.git` folder as `.git`), at most `depth` folders down and `limit` entries in all: enough for
 * the rule, cheap on a folder that grew large.
 */
export function listQuestionFiles(dir: string, depth = 3, limit = 200): string[] {
  const out: string[] = [];
  const walk = (folder: string, prefix: string, left: number) => {
    let entries;
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= limit) return;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name === '.git') out.push(rel);
        else if (!SKIPPED.has(entry.name) && left > 0) walk(join(folder, entry.name), rel, left - 1);
      } else out.push(rel);
    }
  };
  walk(dir, '', depth);
  return out;
}
