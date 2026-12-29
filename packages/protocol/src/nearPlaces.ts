import { findFileRefs, MAX_NEAR_FILES, MAX_NEAR_FOLDERS, type NearPlaces } from './fileRefs.ts';
import { isAbsolutePath, joinPath } from './paths.ts';

/** A conversation, of which only the tools count. */
export type ToolItems = ReadonlyArray<{ kind: string; name?: string; input?: unknown }>;

/** Tools whose `path` is the folder or the file they look in. */
const LOOKS_IN = new Set(['Grep', 'Glob', 'LS']);
/** The folder a command goes to: `cd x`, `pushd x`, `git -C x`, in quotes or with `\ ` for a space. One quoted in part is none. */
const GOES_TO = /(?<=^|[\s;&|(])(?:cd|pushd|git\s+-C)\s+(?:"([^"\n]+)"|'([^'\n]+)'|((?:\\ |[^\s;&|<>()"'`])+))(?=$|[\s;&|<>()])/g;

/** The longest path the engine takes. */
const MAX_PATH = 1024;

const known = new WeakMap<ToolItems, NearPlaces>();

/**
 * Where a session worked, the latest first: the files its tools opened or changed or its commands name in full, and the
 * folders its commands ran in or went to. A path in a reply that isn't in the session's folder (a file of another repository) is looked
 * up there. As the tools were given them: the engine makes them absolute and says what exists.
 */
export function nearPlaces(items: ToolItems): NearPlaces {
  const before = known.get(items);
  if (before) return before;
  const files = new Set<string>();
  const folders = new Set<string>();
  const add = (set: Set<string>, max: number, path: unknown) => {
    if (typeof path === 'string' && path && path.length <= MAX_PATH && set.size < max) set.add(path);
  };
  for (let i = items.length - 1; i >= 0; i--) {
    const { kind, name, input } = items[i]!;
    if (kind !== 'tool' || !input || typeof input !== 'object') continue;
    const { file_path, notebook_path, path, command, cwd } = input as Record<string, unknown>;
    add(files, MAX_NEAR_FILES, file_path);
    add(files, MAX_NEAR_FILES, notebook_path);
    if (name && LOOKS_IN.has(name)) {
      add(files, MAX_NEAR_FILES, path);
      add(folders, MAX_NEAR_FOLDERS, path);
    }
    const text = typeof command === 'string' ? command : '';
    for (const ref of findFileRefs(text)) add(files, MAX_NEAR_FILES, ref.path);
    for (const match of text.matchAll(GOES_TO)) {
      const folder = match[1] ?? match[2] ?? match[3]!.replace(/\\ /g, ' ');
      // `cd -` and `cd --` name no folder.
      if (folder.startsWith('-')) continue;
      add(folders, MAX_NEAR_FOLDERS, typeof cwd === 'string' && !isAbsolutePath(folder) && !folder.startsWith('~') ? joinPath(cwd, folder) : folder);
    }
    // Where a Codex command ran, also one shown as a read or a search. Claude Code's have none.
    add(folders, MAX_NEAR_FOLDERS, cwd);
  }
  const places = { files: [...files], folders: [...folders] };
  known.set(items, places);
  return places;
}

/**
 * Whether the file found for a path is a guess: a relative path that isn't right there in the session's folder. When the
 * session writes that one, the link is for it.
 */
export function isGuess(cwd: string | null, path: string, found: string): boolean {
  return !isAbsolutePath(path) && !path.startsWith('~') && !(cwd && found === joinPath(cwd, path));
}
