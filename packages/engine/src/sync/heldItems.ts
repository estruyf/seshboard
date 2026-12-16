import { join } from 'node:path';
import { findSecretHits } from '../memory/secrets.ts';
import { contentHash } from './itemFormat.ts';
import type { LocalItem } from './reconcile.ts';

/** One place in a held item that looks like a secret: the file on this device, its line, and the match with the value hidden. */
export interface HeldHit {
  path: string;
  /** The file inside the item (`references/api.md`), for showing. */
  file: string;
  line: number;
  label: string;
  excerpt: string;
}

/** An item that stays on this device because its text looks like it holds a secret, until it is fixed or included. */
export interface HeldItem {
  id: string;
  label: string;
  reason: string;
  /** The item as it would sync, so Include in sync can send it as it is. */
  item?: LocalItem;
  hits?: HeldHit[];
}

/** Hits listed per item: enough to find the first ones; the rest are counted. */
const MAX_HITS = 20;

/**
 * The item held back when its text looks like it holds a secret, or null when it can sync. `root` is the folder its
 * file names are relative to, so each hit can be opened.
 */
export function holdIfSecret(item: LocalItem, root: string): HeldItem | null {
  const hits: HeldHit[] = [];
  for (const [file, text] of Object.entries(item.files)) {
    for (const hit of findSecretHits(text)) hits.push({ path: join(root, file), file, ...hit });
  }
  if (hits.length === 0) return null;
  const kinds = [...new Set(hits.map((h) => h.label))];
  return { id: item.id, label: item.label, reason: `It has ${kinds.join(' and ')} in it`, item, hits: hits.slice(0, MAX_HITS) };
}

/** The hash an included item is kept by: a change to its files asks again. */
export const includedHash = (item: LocalItem) => contentHash(item.files);

/**
 * Held items the person chose to sync anyway, while their files are as they were when they chose: they move to the
 * items. Anything else stays held.
 */
export function applyIncluded<T extends { items: LocalItem[]; held: HeldItem[] }>(read: T, included: Record<string, string>): T {
  if (read.held.length === 0) return read;
  const items = [...read.items];
  const held: HeldItem[] = [];
  for (const h of read.held) {
    if (h.item && included[h.id] === includedHash(h.item)) items.push(h.item);
    else held.push(h);
  }
  return { ...read, items, held };
}
