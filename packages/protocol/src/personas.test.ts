import { describe, expect, it } from 'vitest';
import { BUILT_IN_PERSONAS, builtInPersona } from './builtInPersonas.ts';
import { companionSystemText } from './companions.ts';
import { PersonaDraftSchema, PersonaSchema, StoredPersonaSchema } from './personaSchema.ts';
import { isBuiltInPersona, MAX_PERSONA_TEXT, personaIntroduction, personaProblem, personaTextOf, readTraits, resetPersona, samePersona, unlinkPersona } from './personas.ts';

const mine = { name: 'Mine', tagline: 'Short', traits: ['calm'], kind: 'general' as const, text: 'You are calm.' };

describe('the built-in personas', () => {
  it('are valid, with ids of their own, in both kinds', () => {
    for (const p of BUILT_IN_PERSONAS) {
      expect(PersonaSchema.parse(p)).toEqual(p);
      expect(isBuiltInPersona(p.id)).toBe(true);
      expect(readTraits(p.traits.join(', '))).toEqual(p.traits);
    }
    expect(new Set(BUILT_IN_PERSONAS.map((p) => p.id)).size).toBe(BUILT_IN_PERSONAS.length);
    expect(BUILT_IN_PERSONAS.filter((p) => p.kind === 'general').length).toBeGreaterThanOrEqual(4);
    expect(BUILT_IN_PERSONAS.filter((p) => p.kind === 'role').map((p) => p.name)).toEqual(['Developer', 'Tester', 'Ops and release manager', 'Lead', 'Security reviewer', 'Writer']);
  });

  it('never speak of what the companion may do: that is for its rules', () => {
    for (const p of BUILT_IN_PERSONAS) expect(p.text, p.name).not.toMatch(/you (may|can|must not|are allowed)|permission to|without asking|push|merge|never ask/i);
  });

  it('are found by id', () => {
    expect(builtInPersona('builtin:tester')?.name).toBe('Tester');
    expect(builtInPersona('builtin:gone')).toBeNull();
    expect(builtInPersona(null)).toBeNull();
  });
});

describe('persona helpers', () => {
  it('reads traits from a line: trimmed, once each, at most five', () => {
    expect(readTraits(' tests first, plain   words,, Tests First ,')).toEqual(['tests first', 'plain words']);
    expect(readTraits('a,b,c,d,e,f')).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('says what is missing', () => {
    expect(personaProblem({ ...mine, name: ' ' })).toBe('Give it a name.');
    expect(personaProblem({ ...mine, text: '\n' })).toBe('Write the persona.');
    expect(personaProblem({ ...mine, text: 'x'.repeat(MAX_PERSONA_TEXT + 1) })).toContain('6,000');
    expect(personaProblem(mine)).toBeNull();
  });

  it('introduces itself with its name and tagline', () => {
    expect(personaIntroduction('Nova', 'Small steps')).toBe('Hi, I’m Nova. Small steps.');
    expect(personaIntroduction('Nova', 'How does it break?')).toBe('Hi, I’m Nova. How does it break?');
    expect(personaIntroduction(' ', '')).toBe('Hi, I’m Nova.');
  });

  it('resets a copy to its built-in under its own name', () => {
    const builtIn = builtInPersona('builtin:developer')!;
    const reset = resetPersona({ ...mine, name: 'My dev' }, builtIn);
    expect(reset).toEqual({ name: 'My dev', tagline: builtIn.tagline, traits: builtIn.traits, kind: 'role', text: builtIn.text });
    expect(samePersona(reset, { ...builtIn, name: 'My dev' })).toBe(true);
    expect(samePersona(reset, builtIn)).toBe(false);
  });

  it('goes by the linked text, and by its own without a link or when the persona is gone', () => {
    expect(personaTextOf({ personaId: 'x', persona: 'own' }, { text: 'linked' })).toBe('linked');
    expect(personaTextOf({ personaId: 'x', persona: 'own' }, null)).toBe('own');
    expect(personaTextOf({ personaId: null, persona: 'own' }, { text: 'linked' })).toBe('own');
  });

  it('unlinks to its own text, or keeps the persona’s when it had none', () => {
    expect(unlinkPersona({ personaId: 'x', persona: 'own' }, 'linked')).toEqual({ personaId: null, persona: 'own' });
    expect(unlinkPersona({ personaId: 'x', persona: ' ' }, 'linked')).toEqual({ personaId: null, persona: 'linked' });
  });

  it('never saves over a built-in, and reads a stored one without the newer fields', () => {
    expect(PersonaDraftSchema.safeParse({ ...mine, id: 'builtin:tester' }).success).toBe(false);
    expect(PersonaDraftSchema.safeParse({ ...mine, basedOn: 'builtin:tester' }).success).toBe(true);
    expect(StoredPersonaSchema.safeParse({ ...mine, id: 'builtin:tester' }).success).toBe(false);
    expect(StoredPersonaSchema.parse({ id: 'p1', name: 'A', text: 'B', kind: 'new-kind' })).toMatchObject({ kind: 'general', tagline: '', traits: [], basedOn: null });
  });
});

describe('the prompt with a persona', () => {
  const base = { name: 'Nova', projects: [], allProjects: true, instructions: 'Branch from dev.', notes: '', notesPath: '/n/notes.md' };
  it('has every built-in’s whole text, then that it changes no rules, then the instructions', () => {
    for (const p of BUILT_IN_PERSONAS) {
      const text = companionSystemText({ ...base, persona: p.text });
      const at = text.indexOf(`Your persona, from the user:\n${p.text}\n\nIt shapes how you write and the angle you take, never your rules, your tools or your limits.`);
      expect(at, p.name).toBeGreaterThan(0);
      expect(at).toBeLessThan(text.indexOf('Instructions from the user:'));
    }
  });

  it('is the same as before for one line of your own', () => {
    expect(companionSystemText({ ...base, persona: 'Blunt.' })).toContain('\n\nYour persona, from the user: Blunt.\nIt shapes how you write');
  });
});
