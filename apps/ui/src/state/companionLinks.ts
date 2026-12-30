import type { NamedCompanion } from '@seshboard/protocol/client';
import type { RemoteCompanionEntry } from './remoteCompanions.ts';

/*
 * Which companion a `seshboard://companion` link or a Quick start pick means (#424). Pure, so tests import it; the
 * window acts on the answer in `openCompanionTarget.ts`.
 */

/** What a link asks for: by id (stable), or by name, on this computer or a paired one. */
export interface CompanionQuery {
  id: string | null;
  name: string | null;
  /** A paired computer, by its name (ignoring case) or its id. */
  computer: string | null;
}

/** The companion found: one here, or another computer's (its sidebar entry); or why none opens. */
export type CompanionTarget = { kind: 'local'; companion: Pick<NamedCompanion, 'id' | 'name' | 'sessionId'> } | { kind: 'remote'; entry: RemoteCompanionEntry } | { kind: 'error'; message: string };

/** A paired computer as the resolver needs it. */
export interface LinkComputer {
  id: string;
  name: string;
  connected: boolean;
}

const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

/**
 * Finds the companion a link names. With `computer`, only that computer's companions count (an unknown or offline
 * computer says so). Without, a companion here wins over another computer's of the same name, and among other
 * computers a connected one wins over an offline one. An id matches before a name.
 */
export function resolveCompanion(query: CompanionQuery, local: ReadonlyArray<Pick<NamedCompanion, 'id' | 'name' | 'sessionId'>>, remote: readonly RemoteCompanionEntry[], computers: readonly LinkComputer[]): CompanionTarget {
  const label = query.name ?? query.id ?? '';
  const matches = (c: { id: string; name: string }) => (query.id ? c.id === query.id : false) || (query.name ? same(c.name, query.name) : false);
  // By id first: a name in the same link is only a fallback for a companion made again (a new id).
  const byId = <T extends { id: string }>(list: readonly T[]) => (query.id ? list.find((c) => c.id === query.id) : undefined);
  const byName = <T extends { name: string }>(list: readonly T[]) => (query.name ? list.find((c) => same(c.name, query.name!)) : undefined);
  if (query.computer) {
    const byItsId = computers.find((c) => c.id === query.computer);
    const called = byItsId ? [byItsId] : computers.filter((c) => same(c.name, query.computer!));
    if (called.length > 1) return { kind: 'error', message: `More than one paired computer is called "${query.computer}". Give one another name in Settings › Remote.` };
    const computer = called[0];
    if (!computer) return { kind: 'error', message: `No paired computer is called "${query.computer}". Pair it in Settings › Remote.` };
    const theirs = remote.filter((e) => e.computerId === computer.id);
    const entry = byId(theirs) ?? byName(theirs);
    if (!computer.connected) return { kind: 'error', message: `${computer.name} is offline. Open ${entry?.name ?? label} once it is back.` };
    if (!entry) return { kind: 'error', message: `${computer.name} has no companion called "${label}".` };
    return { kind: 'remote', entry };
  }
  const here = byId(local) ?? byName(local);
  if (here) return { kind: 'local', companion: here };
  const elsewhere = remote.filter(matches);
  const entry = (query.id ? elsewhere.find((e) => e.id === query.id) : undefined) ?? elsewhere.find((e) => !e.offline) ?? elsewhere[0];
  if (!entry) return { kind: 'error', message: query.id && !query.name ? `No companion has the id ${query.id}.` : `None of your companions is called "${label}".` };
  if (entry.offline) return { kind: 'error', message: `${entry.computerName} is offline. Open ${entry.name} once it is back.` };
  return { kind: 'remote', entry };
}
