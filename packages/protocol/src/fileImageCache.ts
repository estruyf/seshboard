/**
 * Images read from files, as data URLs: an agent's reply shows them again each time it scrolls back into view. One per
 * window. An agent often writes a screenshot again under the same name, so an image is only believed for a while: after
 * that it still shows at once, and is read again behind it. Plain TypeScript, shared by the app and the remote app.
 */
export interface FileImageCache {
  /** The image read last for `key`, at once, or null. It may be old: `load` says whether there is a newer one. */
  peek(key: string): string | null;
  /** The image as a data URL: what was read less than `maxAgeMs` ago (or is being read), else `read` again. A failure is not kept. */
  load(key: string, read: () => Promise<{ mediaType: string; data: string }>): Promise<string>;
}

export function createFileImageCache({ size, maxAgeMs, now = Date.now }: { size: number; maxAgeMs: number; now?: () => number }): FileImageCache {
  const entries = new Map<string, { url: string | null; at: number; pending: Promise<string> | null }>();
  return {
    peek: (key) => entries.get(key)?.url ?? null,
    load(key, read) {
      const known = entries.get(key);
      if (known?.pending) return known.pending;
      if (known?.url && now() - known.at < maxAgeMs) return Promise.resolve(known.url);
      const entry = { url: known?.url ?? null, at: now(), pending: null as Promise<string> | null };
      const pending = read().then(
        ({ mediaType, data }) => {
          entry.url = `data:${mediaType};base64,${data}`;
          entry.at = now();
          entry.pending = null;
          return entry.url;
        },
        (error: unknown) => {
          if (entries.get(key) === entry) entries.delete(key);
          throw error;
        },
      );
      entry.pending = pending;
      // Set again, so the map stays in the order they were read and the oldest goes first.
      entries.delete(key);
      entries.set(key, entry);
      if (entries.size > size) entries.delete(entries.keys().next().value!);
      return pending;
    },
  };
}
