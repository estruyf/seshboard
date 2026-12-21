/*
 * Your own order of the companions, across computers: a list of their keys, or null for the default. The desktop (a
 * preference of the computer) and the remote app (kept on the phone) each have their own, by the same rule. It holds
 * keys that aren't listed right now too, so a companion keeps its place while its computer is away. A key is the
 * companion's id, with its computer's id before it for another computer's (`<computer>:<id>`). Pure, with tests.
 */

export type CompanionOrder = readonly string[];

/** More keys than anyone has companions: the oldest file can't grow without end. */
const MAX_KEYS = 500;

/** An order as it was stored: well-formed keys, each once; null for none, or for one that can't be read. */
export function cleanCompanionOrder(stored: unknown): CompanionOrder | null {
  if (!Array.isArray(stored)) return null;
  const keys = [...new Set(stored.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= 300))].slice(0, MAX_KEYS);
  return keys.length ? keys : null;
}

/**
 * The companions in your own order: they stay put, whatever they are doing and paused or not, and one it doesn't have
 * yet goes at the end, as listed. Without one (null), as listed.
 */
export function inCompanionOrder<C>(companions: readonly C[], order: CompanionOrder | null, keyOf: (companion: C) => string): C[] {
  if (!order) return [...companions];
  const place = new Map(order.map((key, i) => [key, i]));
  return companions
    .map((c, i) => ({ c, i, at: place.get(keyOf(c)) ?? order.length }))
    .sort((a, b) => a.at - b.at || a.i - b.i)
    .map(({ c }) => c);
}

/** The order with the companions it doesn't have yet at its end; the same list when it has them all. */
export function withNewCompanions(order: CompanionOrder, listed: readonly string[]): CompanionOrder {
  const known = new Set(order);
  const added = listed.filter((key) => !known.has(key));
  return added.length ? [...order, ...added] : order;
}

/**
 * The order after you arranged the listed ones as `arranged`: they take the places the listed ones had, so one that
 * isn't listed now (its computer is away) keeps its own.
 */
export function arrangeCompanionOrder(order: CompanionOrder | null, arranged: readonly string[]): CompanionOrder {
  const listed = new Set(arranged);
  let next = 0;
  return withNewCompanions(order ?? [], arranged).map((key) => (listed.has(key) ? arranged[next++]! : key));
}

/** The order without a computer you forgot; null when nothing is left of it. */
export function withoutComputer(order: CompanionOrder | null, computer: string): CompanionOrder | null {
  const rest = order?.filter((key) => !key.startsWith(`${computer}:`)) ?? [];
  return rest.length ? rest : null;
}

/** The order without the computers that aren't paired any more (`paired` are); the same list when none went. */
export function withPairedComputers(order: CompanionOrder, paired: readonly string[]): CompanionOrder {
  const rest = order.filter((key) => !key.includes(':') || paired.some((id) => key.startsWith(`${id}:`)));
  return rest.length === order.length ? order : rest;
}

/** The keys with one at another place (its index in the list without it), kept within the list. */
export function moveCompanion(keys: readonly string[], key: string, to: number): string[] {
  const rest = keys.filter((k) => k !== key);
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, key);
  return rest;
}
