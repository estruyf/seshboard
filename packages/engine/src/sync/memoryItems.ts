import { existsSync, lstatSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { memoryMeta, splitFrontmatter } from '@seshboard/protocol';
import { conflictBase, tildePath } from '../memory/personal.ts';
import { findSecrets } from '../memory/secrets.ts';
import { appendIndexLine, parseIndexLine, removeIndexLine, styledIndexLine } from '../memory/textEdit.ts';
import type { SyncItem } from './itemFormat.ts';
import { readTextFile, writeSynced, MAX_FILE_BYTES, type ItemSource, type LocalRead, type SyncTrash, type WatchedDir, type WriteOutcome } from './itemSources.ts';

/**
 * Memory as sync items (docs/device-sync.md): every memory file of the personal folder, and of each linked project's
 * folder (by project id, so it lands in that project's folder on every device). `MEMORY.md` never syncs: each device
 * writes its own from the files, as the personal index links them by this device's full path.
 */

const INDEX = 'MEMORY.md';

/** The memory files of a folder by file name (not `MEMORY.md`, not a cloud drive's second copy). */
export function memoryFiles(dir: string): Map<string, string> {
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.md') && n !== INDEX && !n.startsWith('.'));
  } catch {
    return new Map();
  }
  const present = new Set(names);
  return new Map(
    names
      .filter((n) => !conflictBase(n, (other) => present.has(other)))
      .filter((n) => {
        try {
          return lstatSync(join(dir, n)).isFile();
        } catch {
          return false;
        }
      })
      .map((n) => [n, join(dir, n)]),
  );
}

/**
 * `MEMORY.md` made to match its folder: lines for files that are gone taken out, a line added for each file without
 * one (from its frontmatter's name and description). Every other line stays as it is, in the index's own style.
 */
export function rebuildIndex(before: string, files: ReadonlyArray<{ file: string; name: string; description: string }>, linkOf: (file: string) => string): string {
  let after = before;
  const names = new Set(files.map((f) => f.file));
  for (const line of before.split(/\r?\n/)) {
    const parsed = parseIndexLine(line);
    const file = parsed ? basename(parsed.link) : null;
    if (!file?.endsWith('.md') || names.has(file)) continue;
    after = removeIndexLine(after, file)?.text ?? after;
  }
  for (const f of files) {
    if (removeIndexLine(after, f.file)) continue;
    after = appendIndexLine(after, styledIndexLine(after, f.name, linkOf(f.file), f.description));
  }
  return after;
}

/** Writes a folder's MEMORY.md to match its files (never through a link: see memoryService's `writeIndex`). */
export function refreshIndex(dir: string, linkOf: (file: string) => string): void {
  const path = join(dir, INDEX);
  const stat = existsSync(path) ? lstatSync(path) : null;
  if (stat && !stat.isFile()) return;
  const before = stat ? readFileSync(path, 'utf8') : '';
  const files = [...memoryFiles(dir)].map(([file, full]) => {
    const meta = memoryMeta(splitFrontmatter((readTextFile(full) ?? '').slice(0, 16_384)).data);
    return { file, name: meta.name ?? file.slice(0, -3), description: meta.description ?? '' };
  });
  const after = rebuildIndex(before, files, linkOf);
  if (after !== before) writeFileSync(path, after);
}

const VALID_FILE = /^[^/\\]+\.md$/;

export interface MemoryFolderOptions {
  /** `memory/personal/` or `project-memory/<project id>/`. */
  prefix: string;
  /** The folder on this device, found again on each use (the personal folder can move; a project's is its profile's). */
  dir: () => string | null;
  /** Links in MEMORY.md: the personal index uses `~/…` paths, a project's the file name. */
  personal: boolean;
  home: string;
  trash: SyncTrash;
}

/** One memory folder as sync items, `<prefix><file>.md`. A memory with a token in it is held back here. */
export class MemoryFolderSource implements ItemSource {
  readonly prefix: string;

  constructor(private readonly o: MemoryFolderOptions) {
    this.prefix = o.prefix;
  }

  watchDirs(): WatchedDir[] {
    const dir = this.o.dir();
    return dir ? [{ dir }] : [];
  }

  private linkOf(dir: string) {
    return (file: string) => (this.o.personal ? tildePath(join(dir, file), this.o.home) : file);
  }

  async read(): Promise<LocalRead> {
    const out: LocalRead = { items: [], held: [], skipped: [] };
    const dir = this.o.dir();
    if (!dir) return out;
    for (const [file, path] of memoryFiles(dir)) {
      const text = readTextFile(path);
      if (text === null || Buffer.byteLength(text) > MAX_FILE_BYTES) continue;
      const id = this.prefix + file;
      const secrets = findSecrets(text);
      if (secrets.length) out.held.push({ id, label: file, reason: `It has ${secrets.join(' and ')} in it` });
      else out.items.push({ id, label: file, files: { [file]: text }, modified: statSync(path).mtimeMs });
    }
    return out;
  }

  async write(item: SyncItem): Promise<WriteOutcome> {
    if (!item.files) return this.remove(item.id);
    const dir = this.o.dir();
    const file = item.id.slice(this.prefix.length);
    // Never MEMORY.md (or memory.md, the same file on a Mac or Windows disk): each device writes its own.
    if (!dir) return { deferred: 'Its folder isn’t on this device' };
    if (!VALID_FILE.test(file) || file.toLowerCase() === INDEX.toLowerCase()) return {};
    writeSynced(join(dir, file), Object.values(item.files)[0] ?? '', item.updatedAt);
    refreshIndex(dir, this.linkOf(dir));
    return {};
  }

  async remove(id: string): Promise<WriteOutcome> {
    const dir = this.o.dir();
    const file = id.slice(this.prefix.length);
    if (!dir || !VALID_FILE.test(file) || file.toLowerCase() === INDEX.toLowerCase()) return {};
    if (existsSync(join(dir, file))) await this.o.trash([join(dir, file)], { syncFolder: dir, syncKind: 'memory' });
    refreshIndex(dir, this.linkOf(dir));
    return {};
  }
}
