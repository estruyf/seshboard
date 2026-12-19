import { z } from 'zod';
import { isBuiltInPersona, MAX_PERSONA_NAME, MAX_PERSONA_TAGLINE, MAX_PERSONA_TEXT, MAX_PERSONA_TRAIT, MAX_PERSONA_TRAITS, PERSONA_KINDS } from './personas.ts';

/** A persona's id: `builtin:<name>`, or a made-up one for yours. It is part of a sync item's id, so no `/`. */
export const PersonaIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,79}$/, 'Not a persona');
const OwnPersonaId = PersonaIdSchema.refine((id) => !isBuiltInPersona(id), 'A built-in persona stays as it is. Save a copy of your own.');

const fields = {
  name: z.string().trim().min(1, 'Give it a name.').max(MAX_PERSONA_NAME),
  tagline: z.string().trim().max(MAX_PERSONA_TAGLINE),
  traits: z.array(z.string().trim().min(1).max(MAX_PERSONA_TRAIT)).max(MAX_PERSONA_TRAITS),
  kind: z.enum(PERSONA_KINDS),
  text: z.string().trim().min(1, 'Write the persona.').max(MAX_PERSONA_TEXT),
};

export const PersonaDraftSchema = z.object({ ...fields, id: OwnPersonaId.optional(), basedOn: PersonaIdSchema.nullable().optional() });

export const PersonaSchema = z.object({
  ...fields,
  id: PersonaIdSchema,
  builtIn: z.boolean(),
  basedOn: PersonaIdSchema.nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

/** One of yours as a settings file or the sync has it; what a file leaves out gets a plain default. */
export const StoredPersonaSchema = z.object({
  ...fields,
  id: OwnPersonaId,
  tagline: fields.tagline.default(''),
  traits: fields.traits.default([]),
  kind: fields.kind.catch('general'),
  basedOn: PersonaIdSchema.nullable().default(null).catch(null),
  createdAt: z.number().optional(),
  updatedAt: z.number().optional(),
});
