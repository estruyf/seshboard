import { isLocalAbsolutePath } from '@seshboard/protocol/paths';
import { join } from 'node:path';

/**
 * Seshboard's own folder in the home folder (issue #384): files people read and edit, each feature in a folder of its
 * own (`sync/` for device sync's clone, later `canvases/`), made the first time a feature needs it. The app's own data
 * (the cache, preferences) stays in its support folder. Main works it out once and hands it to the engine
 * (`--seshboard-home`); every feature takes it from there.
 *
 * - `SESHBOARD_HOME` (an absolute path) wins: tests and odd setups.
 * - A scripted run (the smoke test, the screenshots, a driven app) uses a folder in its throwaway profile: the plain
 *   `npm run smoke` runs against the real home folder, and must never write to the real `~/.seshboard`.
 * - A development build uses `~/.seshboard-dev`: next to the installed app, one clone with two sync states would break.
 * - The installed app uses `~/.seshboard` (`%USERPROFILE%\.seshboard` on Windows).
 */
export function seshboardHome(where: { home: string; packaged: boolean; env: Record<string, string | undefined>; scriptedProfile: string | null; platform?: string }): string {
  const chosen = where.env.SESHBOARD_HOME;
  if (chosen && isLocalAbsolutePath(chosen, where.platform ?? process.platform)) return chosen;
  if (where.scriptedProfile) return join(where.scriptedProfile, '.seshboard');
  return join(where.home, where.packaged ? '.seshboard' : '.seshboard-dev');
}
