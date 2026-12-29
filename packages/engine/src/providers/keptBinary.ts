/** A provider's CLI, as `keepBinary` keeps it. */
export interface KeptBinary<T> {
  find(): Promise<T | null>;
  /** The one kept now, without looking. */
  kept(): T | null;
  /** Looks it up again next time: it isn't there any more, or the environment to look in changed. */
  forget(): void;
}

/**
 * Keeps a provider's CLI once found (`--version` is a process of its own). Looked up each time until then, so installing
 * it works without restarting Seshboard, and while it is `outdated`, so an update does too.
 */
export function keepBinary<T>(lookup: () => Promise<T | null>, outdated: (found: T) => boolean = () => false): KeptBinary<T> {
  let found: T | null = null;
  let forgotten = 0;
  const find = async (): Promise<T | null> => {
    if (found && outdated(found)) found = null;
    if (found) return found;
    const before = forgotten;
    const looked = await lookup();
    // Forgotten while it looked: that may be the old environment's.
    if (before !== forgotten) return find();
    return (found ??= looked);
  };
  return {
    find,
    kept: () => found,
    forget: () => {
      found = null;
      forgotten++;
    },
  };
}
