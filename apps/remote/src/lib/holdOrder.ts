import { ORDER, type SessionGroup } from './groups.ts';

type Groups<S> = Array<{ group: SessionGroup; sessions: S[] }>;

/**
 * The list while a finger is on it (#261): every row that is still listed keeps the group and place it has on screen
 * (`shown`), with its new content, so nothing moves under a tap. Rows that are gone go at once; rows that are new
 * come in at the top of their group.
 */
export function holdGroups<S extends { id: string }>(shown: Groups<S>, next: Groups<S>): Groups<S> {
  const fresh = new Map<string, S>();
  for (const { sessions } of next) for (const s of sessions) fresh.set(s.id, s);
  const kept = new Set<string>();
  const held = new Map<SessionGroup, S[]>();
  for (const { group, sessions } of shown) {
    const rows = sessions.flatMap((s) => (fresh.has(s.id) ? [fresh.get(s.id)!] : []));
    rows.forEach((s) => kept.add(s.id));
    held.set(group, rows);
  }
  for (const { group, sessions } of next) {
    const added = sessions.filter((s) => !kept.has(s.id));
    if (added.length) held.set(group, [...added, ...(held.get(group) ?? [])]);
  }
  return ORDER.filter((group) => held.get(group)?.length).map((group) => ({ group, sessions: held.get(group)! }));
}
