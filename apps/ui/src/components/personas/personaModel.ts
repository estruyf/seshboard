import { MAX_PERSONA_NAME, PERSONA_KIND_TEXT, samePersona, type NamedCompanion, type Persona, type PersonaFields } from '@seshboard/protocol/client';

// What the gallery, the picker and the editor show of personas (#560), apart from how it looks.

export interface PersonaGroup {
  id: 'yours' | 'general' | 'role';
  title: string;
  line: string;
  personas: Persona[];
}

/** The gallery's groups: yours first, then the built-in ones by kind. Empty ones are left out. */
export function personaGroups(personas: readonly Persona[]): PersonaGroup[] {
  const groups: PersonaGroup[] = [
    { id: 'yours', title: 'Yours', line: 'The ones you wrote or adapted.', personas: personas.filter((p) => !p.builtIn) },
    { id: 'general', title: PERSONA_KIND_TEXT.general.label, line: PERSONA_KIND_TEXT.general.line, personas: personas.filter((p) => p.builtIn && p.kind === 'general') },
    { id: 'role', title: PERSONA_KIND_TEXT.role.label, line: PERSONA_KIND_TEXT.role.line, personas: personas.filter((p) => p.builtIn && p.kind === 'role') },
  ];
  return groups.filter((g) => g.personas.length);
}

/** The names of the companions linked to a persona. */
export const usedBy = (companions: readonly Pick<NamedCompanion, 'name' | 'personaId'>[], id: string): string[] => companions.filter((c) => c.personaId === id).map((c) => c.name);

/** "Nova", "Nova and Atlas", "Nova, Atlas and 3 more". */
export function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]}, ${names[1]} and ${names.length === 3 ? names[2] : `${names.length - 2} more`}`;
}

/** What the editor opens with: one to change or adapt, or a new one (from a text, for Save as persona). */
export type PersonaEditorStart = { persona: Persona } | { persona: null; text?: string };

/** The fields the editor starts from. */
export const startFields = (start: PersonaEditorStart): PersonaFields =>
  start.persona
    ? { name: start.persona.name, tagline: start.persona.tagline, traits: start.persona.traits, kind: start.persona.kind, text: start.persona.text }
    : { name: '', tagline: '', traits: [], kind: 'general', text: start.text ?? '' };

/** The built-in persona Reset goes back to: the one being adapted, or the one yours started from; null for one from scratch. */
export function resetTarget(start: PersonaEditorStart, personas: readonly Persona[]): Persona | null {
  if (!start.persona) return null;
  if (start.persona.builtIn) return start.persona;
  const basedOn = start.persona.basedOn;
  return basedOn ? (personas.find((p) => p.id === basedOn) ?? null) : null;
}

/** Whether a copy says something else than its built-in, whatever you named it. */
export const differsFromBuiltIn = (mine: PersonaFields, builtIn: PersonaFields): boolean => !samePersona({ ...mine, name: builtIn.name }, builtIn);

/** A duplicate's name, "Tester copy", within the longest name. */
export const copyName = (name: string): string => `${name.slice(0, MAX_PERSONA_NAME - 5).trimEnd()} copy`;
