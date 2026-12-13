/** The key a value is kept under, or undefined: a window's session once the session may have gone on under another id. */
export function keyOf<V>(map: ReadonlyMap<string, V>, value: V): string | undefined {
  return [...map].find(([, v]) => v === value)?.[0];
}

/** Moves an entry to another key (a session went on under a new id, /clear). True when there was one. Never over an entry that is there. */
export function rekey<V>(map: Map<string, V>, from: string, to: string): boolean {
  if (from === to || !map.has(from) || map.has(to)) return false;
  map.set(to, map.get(from)!);
  map.delete(from);
  return true;
}
