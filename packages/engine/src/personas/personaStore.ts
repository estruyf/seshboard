import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { BUILT_IN_PERSONAS, builtInPersona, isBuiltInPersona, PERSONA_KINDS, personaProblem, RpcError, type Persona, type PersonaDraft, type PersonaKind } from '@seshboard/protocol';

interface Row {
  id: string;
  name: string;
  tagline: string;
  traits_json: string;
  kind: string;
  text: string;
  based_on: string | null;
  created_at: number;
  updated_at: number;
}

const readTraitList = (text: string): string[] => {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? value.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
};

/**
 * Your personas (#560), in the database; the built-in ones come with the app and are only read. Companions link to them
 * by id (`companions.persona_id`), so whoever keeps those links is told before a persona goes (`onRemove`), also when
 * the sync or an import takes it out.
 */
export class PersonaStore {
  private readonly statements;
  /** Set by the engine: a persona is about to go, with its text as it was. */
  onRemove: ((persona: Persona) => void) | null = null;

  constructor(
    db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {
    this.statements = {
      all: db.prepare('SELECT * FROM personas ORDER BY name COLLATE NOCASE, created_at, id'),
      get: db.prepare('SELECT * FROM personas WHERE id = ?'),
      put: db.prepare(
        'INSERT INTO personas (id, name, tagline, traits_json, kind, text, based_on, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, tagline = excluded.tagline, traits_json = excluded.traits_json, kind = excluded.kind, text = excluded.text, based_on = excluded.based_on, updated_at = excluded.updated_at',
      ),
      remove: db.prepare('DELETE FROM personas WHERE id = ?'),
    };
  }

  /** The built-in personas, then yours by name. */
  list(): Persona[] {
    return [...BUILT_IN_PERSONAS, ...this.own()];
  }

  /** Yours only: what a settings file and the sync hold. */
  own(): Persona[] {
    return (this.statements.all.all() as unknown as Row[]).map(fromRow);
  }

  get(id: string): Persona | null {
    if (isBuiltInPersona(id)) return builtInPersona(id);
    const row = this.statements.get.get(id) as Row | undefined;
    return row ? fromRow(row) : null;
  }

  /** Creates one of yours, or updates it. A built-in is never changed: its copy is a new one, with `basedOn`. */
  save(draft: PersonaDraft): Persona {
    if (draft.id !== undefined && isBuiltInPersona(draft.id)) throw new RpcError('INVALID', 'A built-in persona stays as it is. Save a copy of your own.');
    const problem = personaProblem(draft);
    if (problem) throw new RpcError('INVALID', problem);
    const before = draft.id === undefined ? null : this.get(draft.id);
    const basedOn = draft.basedOn === undefined ? (before?.basedOn ?? null) : draft.basedOn;
    const at = this.now();
    const persona: Persona = {
      // An id that isn't here is one that was deleted: Undo puts it back under its own id.
      id: draft.id ?? randomUUID(),
      name: draft.name.trim(),
      tagline: draft.tagline.trim(),
      traits: [...draft.traits],
      kind: draft.kind,
      text: draft.text.trim(),
      builtIn: false,
      basedOn: basedOn !== null && isBuiltInPersona(basedOn) ? basedOn : null,
      createdAt: before?.createdAt ?? at,
      updatedAt: at,
    };
    this.restore(persona);
    return persona;
  }

  /** Puts one of yours in as a settings file or another device has it, with its times. */
  restore(p: Persona): void {
    if (isBuiltInPersona(p.id)) return;
    this.statements.put.run(p.id, p.name, p.tagline, JSON.stringify(p.traits), p.kind, p.text, p.basedOn, p.createdAt, p.updatedAt);
  }

  /** Deletes one of yours; whoever links to it hears it first. */
  remove(id: string): void {
    const persona = isBuiltInPersona(id) ? null : this.get(id);
    if (!persona) return;
    this.onRemove?.(persona);
    this.statements.remove.run(id);
  }
}

const fromRow = (row: Row): Persona => ({
  id: row.id,
  name: row.name,
  tagline: row.tagline,
  traits: readTraitList(row.traits_json),
  kind: (PERSONA_KINDS as readonly string[]).includes(row.kind) ? (row.kind as PersonaKind) : 'general',
  text: row.text,
  builtIn: false,
  basedOn: row.based_on,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});
