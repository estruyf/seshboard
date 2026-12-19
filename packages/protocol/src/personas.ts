/*
 * Personas (#560): a companion's voice and angle as an item of its own, to pick from a gallery and adapt. A companion
 * links to one (an edit then reaches every companion that uses it) or keeps its own text. A persona never grants or
 * limits anything: rules, reach and duties stay on the companion. Plain TypeScript, shared by the engine and the UI.
 * The built-in ones are in `builtInPersonas.ts`.
 */

/** `general`: a voice or a way of working. `role`: fits a role, such as Developer or Tester. */
export type PersonaKind = 'general' | 'role';
export const PERSONA_KINDS = ['general', 'role'] as const;

/** How the gallery and the editor name each kind. */
export const PERSONA_KIND_TEXT: Record<PersonaKind, { label: string; line: string }> = {
  general: { label: 'General', line: 'A voice or a way of working.' },
  role: { label: 'Specific', line: 'Fits a role.' },
};

export const MAX_PERSONA_NAME = 40;
export const MAX_PERSONA_TAGLINE = 100;
export const MAX_PERSONA_TRAITS = 5;
export const MAX_PERSONA_TRAIT = 24;
/** The longest persona text. It goes into the system text of every companion that uses it, so it isn't endless. */
export const MAX_PERSONA_TEXT = 6_000;

/** The start of a built-in persona's id. None of yours starts with it. */
export const BUILT_IN_PERSONA = 'builtin:';

/** What you write of a persona. */
export interface PersonaFields {
  name: string;
  /** One short line, also what its introduction preview says. */
  tagline: string;
  /** A few words each, shown on its card. */
  traits: string[];
  kind: PersonaKind;
  /** The persona itself, in Markdown: what the companion reads. */
  text: string;
}

export interface Persona extends PersonaFields {
  /** `builtin:<name>` for a built-in one. */
  id: string;
  builtIn: boolean;
  /** The built-in one yours started from, for Reset to built-in; null for one from scratch. */
  basedOn: string | null;
  createdAt: number;
  updatedAt: number;
}

/** What New persona and the editor save; without an id it is a new one. */
export interface PersonaDraft extends PersonaFields {
  id?: string;
  basedOn?: string | null;
}

export const isBuiltInPersona = (id: string): boolean => id.startsWith(BUILT_IN_PERSONA);

/** "tests first, plain  words, " as a list: trimmed, without repeats, at most `MAX_PERSONA_TRAITS`. */
export function readTraits(text: string): string[] {
  const seen = new Set<string>();
  return text
    .split(',')
    .map((t) => t.replace(/\s+/g, ' ').trim().slice(0, MAX_PERSONA_TRAIT).trim())
    .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()))
    .slice(0, MAX_PERSONA_TRAITS);
}

/** Why a persona can't be saved; null when it can. */
export function personaProblem(p: Pick<PersonaFields, 'name' | 'text'>): string | null {
  if (!p.name.trim()) return 'Give it a name.';
  if (!p.text.trim()) return 'Write the persona.';
  if (p.text.trim().length > MAX_PERSONA_TEXT) return `A persona has at most ${MAX_PERSONA_TEXT.toLocaleString('en-US')} characters.`;
  return null;
}

/** Whether two personas say the same; how their traits are spaced, or who made them, doesn't count. */
export const samePersona = (a: PersonaFields, b: PersonaFields): boolean =>
  a.name.trim() === b.name.trim() && a.tagline.trim() === b.tagline.trim() && a.kind === b.kind && a.text.trim() === b.text.trim() && a.traits.join('\n') === b.traits.join('\n');

/** Reset to built-in: the built-in's tagline, traits, kind and text, under the name you gave yours. */
export const resetPersona = (mine: PersonaFields, builtIn: PersonaFields): PersonaFields => ({ name: mine.name, tagline: builtIn.tagline, traits: [...builtIn.traits], kind: builtIn.kind, text: builtIn.text });

/** How a companion may introduce itself, from its name and the persona's tagline: an example, no agent writes it. */
export function personaIntroduction(companion: string, tagline: string): string {
  const line = tagline.trim();
  return `Hi, I’m ${companion.trim() || 'Nova'}.${line ? ` ${line}${/[.!?…]$/.test(line) ? '' : '.'}` : ''}`;
}

/** What a companion's persona is: a linked one, its own text, or none. Its own text stays stored while it is linked. */
export interface PersonaChoice {
  personaId: string | null;
  /** Its own text; empty: none. */
  persona: string;
}

/** The text a companion goes by: its linked persona's, or its own (also when the linked one is gone). */
export const personaTextOf = (choice: PersonaChoice, linked: Pick<Persona, 'text'> | null): string => (choice.personaId !== null && linked ? linked.text : choice.persona);

/**
 * A companion without its link: back to its own text when it had one, else the persona's text becomes its own, so it
 * keeps sounding the same until you change it. Also what happens when the persona is deleted.
 */
export const unlinkPersona = (choice: PersonaChoice, linkedText: string): PersonaChoice => ({ personaId: null, persona: choice.persona.trim() ? choice.persona : linkedText });
