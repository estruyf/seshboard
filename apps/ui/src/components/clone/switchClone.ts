import type { EngineClient } from '../../engine/connection.ts';
import { useClone } from '../../state/cloneStore.ts';

/** The system folder dialog, for where new clones go; null when it was cancelled. */
export const pickCloneFolder = async (home: string | null): Promise<string | null> => (await window.seshboard?.pickFolder(useClone.getState().settings?.folder ?? home ?? undefined)) ?? null;

/**
 * Turns Clone from GitHub on or off. It can't be on without a folder, so turning it on first asks for one. False when
 * that dialog was cancelled, and nothing changed.
 */
export async function switchClone(client: EngineClient, enabled: boolean, home: string | null): Promise<boolean> {
  const folder = enabled && !useClone.getState().settings?.folder ? await pickCloneFolder(home) : undefined;
  if (folder === null) return false;
  useClone.getState().setSettings(await client.call('projects.setCloneSettings', { enabled, ...(folder ? { folder } : {}) }));
  return true;
}
