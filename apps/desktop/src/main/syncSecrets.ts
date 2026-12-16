import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeStorage } from 'electron';

/**
 * What device sync keeps in the system's keychain for the engine (docs/device-sync.md), which can't use Electron
 * itself: an encrypted sync's data key and the tokens taken out of synced settings files. One file in the app's data
 * folder, encrypted whole with `safeStorage`, so a copy of the folder is no use without this user's login.
 */
const FILE = 'sync-secrets.bin';

/** Values for a scripted run (the smoke test, the screenshots): in memory only, never in the keychain. */
const throwaway = new Map<string, string>();

function readAll(dataDir: string): Record<string, string> {
  const file = join(dataDir, FILE);
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(safeStorage.decryptString(readFileSync(file))) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    // Another login's keychain, or a damaged file: sync asks for the passphrase again, and tokens are added again.
    return {};
  }
}

/** A value by name; null when there is none or the keychain can't be used. */
export function syncSecret(dataDir: string, name: string, scripted: boolean): string | null {
  if (scripted) return throwaway.get(name) ?? null;
  if (!safeStorage.isEncryptionAvailable()) return null;
  const value = readAll(dataDir)[name];
  return typeof value === 'string' ? value : null;
}

/** Keeps a value (null removes it). False when the keychain can't be used. */
export function setSyncSecret(dataDir: string, name: string, value: string | null, scripted: boolean): boolean {
  if (scripted) {
    if (value === null) throwaway.delete(name);
    else throwaway.set(name, value);
    return true;
  }
  if (!safeStorage.isEncryptionAvailable()) return false;
  const all = readAll(dataDir);
  if (value === null) delete all[name];
  else all[name] = value;
  const file = join(dataDir, FILE);
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, safeStorage.encryptString(JSON.stringify(all)), { mode: 0o600 });
  renameSync(temporary, file);
  return true;
}
