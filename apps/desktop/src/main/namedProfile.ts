import { isLocalAbsolutePath, isSameOrInside } from '@seshboard/protocol/paths';

/**
 * The profile folder a scripted run named (`SESHBOARD_DRIVEN_PROFILE`), or null when the app makes a throwaway one of its
 * own. Only a scripted run (the smoke test, the screenshots, a driven app) may name one: a restart then finds the same
 * profile (scripts/chaos), and the runner removes it once the app has exited. Never an app data folder's own, where the
 * installed app keeps the user's real data, and never when the app data folder is unknown: nothing then shows the folder
 * is safe.
 */
export function namedProfile(where: { scripted: boolean; named: string | undefined; appData: string | undefined; platform?: string }): string | null {
  const { scripted, named, appData } = where;
  if (!scripted || !named || !appData) return null;
  if (!isLocalAbsolutePath(named, where.platform ?? process.platform)) return null;
  return isSameOrInside(named, appData) ? null : named;
}
