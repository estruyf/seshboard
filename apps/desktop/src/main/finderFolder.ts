/**
 * Quick start's Open Finder folder (macOS): when Finder is the app in front at the press, the panel offers to open the
 * folder you are looking at in New session, as `seshboard .` does in a terminal. A single selected folder wins over the
 * window's own folder, as Raycast's Open in VS Code does. Finder is asked only when it is in front, so the system's
 * "Seshboard wants to control Finder" question comes only to someone who pressed the shortcut over Finder.
 */

/** Finder's bundle id, as `lsappinfo` reports the app in front. */
export const FINDER_BUNDLE_ID = 'com.apple.finder';

/** The app in front without any permission: `lsappinfo` prints its bundle id as `"CFBundleIdentifier"="…"`. */
export const FRONT_APP_COMMAND = { file: '/bin/sh', args: ['-c', 'lsappinfo info -only bundleid "$(lsappinfo front)"'] } as const;

/**
 * What Finder is showing: one `sel:` line per selected item and a `win:` line with the front window's folder (the
 * desktop when no window is open). Folders end with a slash. Each part is tried on its own, so a window without a
 * folder (Recents, a search) still gives the selection.
 */
export const FINDER_SCRIPT = `tell application "Finder"
  set out to ""
  try
    repeat with f in (selection as alias list)
      set out to out & "sel:" & POSIX path of f & linefeed
    end repeat
  end try
  try
    set out to out & "win:" & POSIX path of (insertion location as alias) & linefeed
  end try
  return out
end tell`;

/** The bundle id in `lsappinfo`'s answer, or null. */
export function parseFrontApp(output: string): string | null {
  return /"CFBundleIdentifier"\s*=\s*"([^"]+)"/.exec(output)?.[1] ?? null;
}

/** A folder path without its trailing slash, except for the root. */
const trimSlash = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, '') : path);

/**
 * The folder to open from `FINDER_SCRIPT`'s answer: the one selected item when it is a folder, otherwise the window's
 * folder, or null when there is neither.
 */
export function parseFinderFolder(output: string): string | null {
  const lines = output.split(/\r?\n/);
  const selected = lines.filter((line) => line.startsWith('sel:')).map((line) => line.slice(4));
  if (selected.length === 1 && selected[0]!.startsWith('/') && selected[0]!.endsWith('/')) return trimSlash(selected[0]!);
  const window = lines.find((line) => line.startsWith('win:'))?.slice(4);
  return window && window.startsWith('/') ? trimSlash(window) : null;
}

/** Runs a command and resolves with its output, or null when it fails. */
export type RunCommand = (file: string, args: readonly string[]) => Promise<string | null>;

/** The folder Finder shows, when Finder is the app in front; null otherwise, and on any failure (the permission refused). */
export async function frontFinderFolder(run: RunCommand): Promise<string | null> {
  const front = await run(FRONT_APP_COMMAND.file, FRONT_APP_COMMAND.args);
  if (!front || parseFrontApp(front) !== FINDER_BUNDLE_ID) return null;
  const answer = await run('/usr/bin/osascript', ['-e', FINDER_SCRIPT]);
  return answer ? parseFinderFolder(answer) : null;
}
