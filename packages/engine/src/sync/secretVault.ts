/**
 * What main keeps for sync in the system's keychain (Electron `safeStorage`), since the engine can't use Electron: the
 * data key of an encrypted sync, and the tokens taken out of synced settings files. Main stores each value under its
 * name, encrypted; `get` answers null for one it doesn't have, or when the keychain can't be used.
 */
export interface SyncSecretBridge {
  get(name: string): Promise<string | null>;
  /** null removes it. Resolves false when the keychain can't be used. */
  set(name: string, value: string | null): Promise<boolean>;
}

/** Holds values in memory only: tests, and a run without main (the data key is asked for again after a restart). */
export function memoryBridge(): SyncSecretBridge & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: async (name) => values.get(name) ?? null,
    set: async (name, value) => {
      if (value === null) values.delete(name);
      else values.set(name, value);
      return true;
    },
  };
}

const TOKENS = 'sync-tokens';

/**
 * This device's own tokens of synced settings files, by item and place in the file: read once from main, then kept
 * here and written back (as one value) when they change. Each device has its own; none of them is ever synced.
 */
export class SecretVault {
  private tokens = new Map<string, Map<string, string>>();
  private loaded = false;

  constructor(private readonly bridge: SyncSecretBridge) {}

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = await this.bridge.get(TOKENS);
      const parsed = raw ? (JSON.parse(raw) as Record<string, Record<string, string>>) : {};
      this.tokens = new Map(Object.entries(parsed).map(([id, values]) => [id, new Map(Object.entries(values))]));
    } catch {
      this.tokens = new Map();
    }
  }

  /** The tokens kept for an item, by pointer. */
  values(itemId: string): ReadonlyMap<string, string> {
    return this.tokens.get(itemId) ?? new Map();
  }

  /** Keeps the tokens just taken out of an item (adding to what was kept: a token gone from the file stays kept). */
  keep(itemId: string, secrets: ReadonlyArray<{ pointer: string; value: string }>): void {
    if (secrets.length === 0) return;
    const current = new Map(this.tokens.get(itemId) ?? []);
    let changed = false;
    for (const { pointer, value } of secrets) {
      if (current.get(pointer) === value) continue;
      current.set(pointer, value);
      changed = true;
    }
    if (!changed) return;
    this.tokens.set(itemId, current);
    const all = Object.fromEntries([...this.tokens].map(([id, values]) => [id, Object.fromEntries(values)]));
    void this.bridge.set(TOKENS, JSON.stringify(all)).catch(() => false);
  }

  get(name: string): Promise<string | null> {
    return this.bridge.get(name).catch(() => null);
  }

  set(name: string, value: string | null): Promise<boolean> {
    return this.bridge.set(name, value).catch(() => false);
  }
}
