import { StoredPersonaSchema, type Persona } from '@seshboard/protocol';
import { findSecretHits } from '../memory/secrets.ts';
import type { PersonaStore } from '../personas/personaStore.ts';
import type { SyncItem } from './itemFormat.ts';
import type { ItemSource, LocalRead, WriteOutcome } from './itemSources.ts';

/**
 * Your personas (#560) as sync items, `persona/<id>`, one each. Built-in ones never sync, and neither does which
 * companion uses one: companions stay on their computer.
 *
 * They are not under `seshboard/`: a Seshboard from before personas answers for every id there, takes in one it doesn't
 * know without keeping it, and would then sync it as deleted. It leaves a prefix it has no source for alone.
 */
export const PERSONA_ITEMS = 'persona/';

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/u;

/** Why a persona's text stays on this device: what looks like a secret or an email address never goes to the sync. Pure. */
export function heldReason(text: string): string | null {
  const kinds = [...new Set(findSecretHits(text).map((h) => h.label))];
  if (EMAIL.test(text)) kinds.push('an email address');
  return kinds.length ? `It has ${kinds.join(' and ')} in it` : null;
}

export class PersonaSource implements ItemSource {
  readonly prefix = PERSONA_ITEMS;

  constructor(private readonly o: { store(): PersonaStore | undefined; changed(): void }) {}

  async read(): Promise<LocalRead> {
    const out: LocalRead = { items: [], held: [], skipped: [] };
    for (const p of this.o.store()?.own() ?? []) {
      const { builtIn: _builtIn, ...persona } = p;
      const item = { id: PERSONA_ITEMS + encodeURIComponent(p.id), label: `Persona ${p.name}`, files: { 'persona.json': `${JSON.stringify(persona, null, 2)}\n` }, modified: p.updatedAt };
      const reason = heldReason([p.name, p.tagline, ...p.traits, p.text].join('\n'));
      if (reason) out.held.push({ id: item.id, label: item.label, reason, item });
      else out.items.push(item);
    }
    return out;
  }

  async write(item: SyncItem): Promise<WriteOutcome> {
    if (!item.files) return this.remove(item.id);
    const store = this.o.store();
    if (!store) return { deferred: 'Personas aren’t ready here' };
    let raw: unknown;
    try {
      raw = JSON.parse(Object.values(item.files)[0] ?? 'null');
    } catch {
      raw = null;
    }
    const persona = readStoredPersona(raw, item.updatedAt);
    // Never counted as synced: this device would otherwise read "not here" as your delete, and take it off the others.
    if (!persona || PERSONA_ITEMS + encodeURIComponent(persona.id) !== item.id) return { deferred: 'This Seshboard can’t read it' };
    store.restore(persona);
    this.o.changed();
    return {};
  }

  async remove(id: string): Promise<WriteOutcome> {
    this.o.store()?.remove(decodeURIComponent(id.slice(PERSONA_ITEMS.length)));
    this.o.changed();
    return {};
  }
}

/** One of your personas from a settings file or the sync; null when it doesn't read. `at` stands in for missing times. */
export function readStoredPersona(raw: unknown, at: number): Persona | null {
  const parsed = StoredPersonaSchema.safeParse(raw);
  return parsed.success ? { ...parsed.data, builtIn: false, createdAt: parsed.data.createdAt ?? at, updatedAt: parsed.data.updatedAt ?? at } : null;
}
