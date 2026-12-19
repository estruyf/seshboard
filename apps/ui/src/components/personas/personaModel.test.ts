import { describe, expect, it } from 'vitest';
import { MAX_PERSONA_NAME, type Persona } from '@seshboard/protocol/client';
import { copyName, differsFromBuiltIn, nameList, personaGroups, resetTarget, startFields, usedBy } from './personaModel.ts';

const persona = (id: string, over: Partial<Persona> = {}): Persona => ({ id, name: id, tagline: 'Line', traits: ['calm'], kind: 'general', text: 'Text', builtIn: id.startsWith('builtin:'), basedOn: null, createdAt: 0, updatedAt: 0, ...over });
const tester = persona('builtin:tester', { kind: 'role' });
const teacher = persona('builtin:teacher');

describe('the persona gallery', () => {
  it('groups yours first, whatever their kind, then the built-in ones by kind, and leaves empty groups out', () => {
    expect(personaGroups([teacher, tester, persona('mine', { kind: 'role' })]).map((g) => [g.title, g.personas.map((p) => p.id)])).toEqual([
      ['Yours', ['mine']],
      ['General', ['builtin:teacher']],
      ['Specific', ['builtin:tester']],
    ]);
    expect(personaGroups([tester]).map((g) => g.id)).toEqual(['role']);
  });

  it('says who uses one', () => {
    const companions = [{ name: 'Nova', personaId: 'mine' }, { name: 'Atlas', personaId: null }, { name: 'Pip', personaId: 'mine' }];
    expect(usedBy(companions, 'mine')).toEqual(['Nova', 'Pip']);
    expect([['A'], ['A', 'B'], ['A', 'B', 'C'], ['A', 'B', 'C', 'D']].map(nameList)).toEqual(['A', 'A and B', 'A, B and C', 'A, B and 2 more']);
  });
});

describe('the persona editor', () => {
  it('starts from a persona, or from a companion’s own text', () => {
    expect(startFields({ persona: tester })).toEqual({ name: 'builtin:tester', tagline: 'Line', traits: ['calm'], kind: 'role', text: 'Text' });
    expect(startFields({ persona: null, text: 'Blunt.' })).toEqual({ name: '', tagline: '', traits: [], kind: 'general', text: 'Blunt.' });
  });

  it('resets to the built-in one yours started from, only when there is one', () => {
    const all = [teacher, tester];
    expect(resetTarget({ persona: tester }, all)).toBe(tester);
    expect(resetTarget({ persona: persona('mine', { basedOn: tester.id }) }, all)).toBe(tester);
    expect(resetTarget({ persona: persona('mine', { basedOn: 'builtin:gone' }) }, all)).toBeNull();
    expect(resetTarget({ persona: persona('mine') }, all)).toBeNull();
    expect(resetTarget({ persona: null }, all)).toBeNull();
    expect(differsFromBuiltIn({ ...tester, name: 'Mine' }, tester)).toBe(false);
    expect(differsFromBuiltIn({ ...tester, text: 'Other' }, tester)).toBe(true);
  });

  it('names a duplicate within the longest name', () => {
    expect(copyName('Tester')).toBe('Tester copy');
    expect(copyName('x'.repeat(MAX_PERSONA_NAME)).length).toBe(MAX_PERSONA_NAME);
  });
});
