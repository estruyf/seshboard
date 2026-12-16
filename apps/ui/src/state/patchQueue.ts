/**
 * Saves a form's changes one after the other, so fast edits don't overwrite each other: each change is kept locally (and
 * shown) until every save has answered, and the saves go out in the order they were made. A change to a field that is
 * saved whole (an object) is built from `local()` and the stored value, so it carries the earlier edits. When the last
 * save has answered, the local values are dropped and what is stored shows; a save that fails is reported and doesn't stop
 * the ones after it.
 */
export interface PatchQueue<T extends object> {
  /** Keeps `patch` locally and sends it after the saves before it. */
  push(patch: Partial<T>): void;
  /** The changes not yet answered. */
  local(): Partial<T>;
}

export function createPatchQueue<T extends object>(send: (patch: Partial<T>) => Promise<unknown>, onLocal: (local: Partial<T>) => void, onError: (error: unknown) => void): PatchQueue<T> {
  let local: Partial<T> = {};
  let pending = 0;
  let chain: Promise<unknown> = Promise.resolve();
  return {
    local: () => local,
    push(patch) {
      local = { ...local, ...patch };
      onLocal(local);
      pending++;
      chain = chain
        .then(() => send(patch))
        .catch(onError)
        .finally(() => {
          pending--;
          if (pending === 0) {
            local = {};
            onLocal(local);
          }
        });
    },
  };
}
