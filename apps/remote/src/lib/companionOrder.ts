import { stripOrder, type ListedCompanion } from './companions.ts';

/*
 * Your own order of the companions on this device, across computers: a list of their keys (`<computer>:<id>`), or null
 * for the default (`stripOrder`). It holds keys that aren't listed right now too, so a companion keeps its place while
 * its computer is away. Pure, with tests; `companionOrderChoice.ts` keeps it.
 */

export type CompanionOrder = readonly string[];

type Orderable = Pick<ListedCompanion, 'key' | 'state' | 'paused'>;

/** The stored order, or null for none or one that can't be read. */
export function parseOrder(stored: string | null): CompanionOrder | null {
  if (!stored) return null;
  try {
    const keys: unknown = JSON.parse(stored);
    if (!Array.isArray(keys)) return null;
    const clean = [...new Set(keys.filter((k): k is string => typeof k === 'string'))];
    return clean.length ? clean : null;
  } catch {
    return null;
  }
}

/**
 * The companions as the drawer, the sidebar and Home show them. With your own order they stay put, whatever they are
 * doing and paused or not, and one it doesn't have yet goes at the end. Without one: what needs you first.
 */
export function orderCompanions<C extends Orderable>(companions: readonly C[], order: CompanionOrder | null): C[] {
  if (!order) return stripOrder(companions);
  const place = new Map(order.map((key, i) => [key, i]));
  return companions
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (place.get(a.c.key) ?? order.length) - (place.get(b.c.key) ?? order.length) || a.i - b.i)
    .map(({ c }) => c);
}

/** The order with the companions it doesn't have yet at its end; the same list when it has them all. */
export function withNew(order: CompanionOrder, listed: readonly string[]): CompanionOrder {
  const known = new Set(order);
  const added = listed.filter((key) => !known.has(key));
  return added.length ? [...order, ...added] : order;
}

/**
 * The order after you arranged the listed ones as `arranged`: they take the places the listed ones had, so one that
 * isn't listed now (its computer is away) keeps its own.
 */
export function arrange(order: CompanionOrder | null, arranged: readonly string[]): CompanionOrder {
  const listed = new Set(arranged);
  let next = 0;
  return withNew(order ?? [], arranged).map((key) => (listed.has(key) ? arranged[next++]! : key));
}

/** The order without a computer you forgot; null when nothing is left of it. */
export function withoutComputer(order: CompanionOrder | null, computer: string): CompanionOrder | null {
  const rest = order?.filter((key) => !key.startsWith(`${computer}:`)) ?? [];
  return rest.length ? rest : null;
}

/** The keys with one at another place, kept within the list. */
export function moveTo(keys: readonly string[], key: string, to: number): string[] {
  const rest = keys.filter((k) => k !== key);
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, key);
  return rest;
}

/** Where a row dragged `dy` pixels from its place lands, with rows of the same height. */
export function dropPlace(from: number, dy: number, rowHeight: number, count: number): number {
  if (rowHeight <= 0) return from;
  return Math.max(0, Math.min(from + Math.round(dy / rowHeight), count - 1));
}
