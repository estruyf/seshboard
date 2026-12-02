import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { dirname } from 'node:path';
import { posix, win32 } from 'node:path';

/** Where `vibe` is and how to reach its app-server, the JSON-RPC process sessions are read through. */
export interface VibeBinary {
  /** The `vibe` CLI. */
  path: string;
  version: string | null;
  /** The `vibe-app-server` beside it (uv installs both into the same folder), or found on its own. */
  appServer: string | null;
}

/**
 * Where Mistral Vibe's CLI may be, in order: PATH first, then `~/.local/bin`, where `uv tool install mistral-vibe`
 * puts it (the engine's PATH may not have it).
 */
export function vibeCandidates(env: Record<string, string | undefined>, home: string, platform: NodeJS.Platform = process.platform): string[] {
  const { delimiter, join } = platform === 'win32' ? win32 : posix;
  const exe = platform === 'win32' ? 'vibe.exe' : 'vibe';
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  return [...new Set([...dirs.map((dir) => join(dir, exe)), join(home, '.local', 'bin', exe)])];
}

/**
 * `vibe-app-server`, given where `vibe` was found: beside it first, then the same places on its own. Null when none
 * of them is there (a `vibe` without its app-server can't be read).
 */
export function appServerCandidates(env: Record<string, string | undefined>, home: string, vibePath: string | null, platform: NodeJS.Platform = process.platform): string[] {
  const { delimiter, join, dirname: dir } = platform === 'win32' ? win32 : posix;
  const exe = platform === 'win32' ? 'vibe-app-server.exe' : 'vibe-app-server';
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  const spots = [
    ...(vibePath ? [join(dir(vibePath), exe)] : []),
    ...dirs.map((dir) => join(dir, exe)),
    join(home, '.local', 'bin', exe),
  ];
  return [...new Set(spots)];
}

const isExecutable = (path: string) => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** `vibe 3.2.0` → `3.2.0` (a pre-release keeps its suffix). */
export const parseVibeVersion = (output: string) => /(\d+\.\d+\.\d+(?:-[\w.]+)?)/.exec(output)?.[1]?.replace(/\.$/, '') ?? null;

/**
 * The user's own `vibe` and its version, or null when it isn't installed. `vibe-app-server` is looked for beside it;
 * it is started with the same `VIBE_HOME` the CLI has, so it sees the profile's sessions.
 */
export async function findVibe(env: Record<string, string | undefined>, home: string, platform: NodeJS.Platform = process.platform): Promise<VibeBinary | null> {
  const path = vibeCandidates(env, home, platform).find(isExecutable);
  if (!path) return null;
  const appServer = appServerCandidates(env, home, path, platform).find(isExecutable) ?? null;
  const version = await new Promise<string | null>((resolve) =>
    execFile(path, ['--version'], { env: env as NodeJS.ProcessEnv, timeout: 10_000, windowsHide: true }, (error, stdout) => resolve(error ? null : parseVibeVersion(stdout))),
  );
  return { path, version, appServer };
}
