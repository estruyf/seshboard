import { afterEach, describe, expect, it } from 'vitest';
import { SeshboardSource } from './seshboardItems.ts';
import { heldReason, PERSONA_ITEMS } from './personaItems.ts';
import { readScopes } from './ownVersions.ts';
import { withLineModes } from './syncLines.ts';
import { partOf } from './syncWiring.ts';
import { computer, itemOf, location, settle, snapshot, storeOf } from './testComputers.ts';

const draft = { name: 'My tester', tagline: 'Breaks it first', traits: ['curious'], kind: 'role' as const, text: 'You break things.\n\n- On purpose.', basedOn: 'builtin:tester' };

describe('personas in the sync', () => {
  it('carries yours to another computer and back, with a change and a delete, and never a built-in', async () => {
    const shared = location();
    const a = computer('MacBook');
    const b = computer('Mini');
    const mine = a.stores.personas.save(draft);
    await a.join(shared);
    await b.join(shared);
    await settle(a, b);
    expect(b.stores.personas.own()).toEqual([mine]);
    expect(snapshot(shared)).not.toContain('persona/builtin');
    // Nothing changed: nothing is written again.
    const quiet = snapshot(shared);
    await settle(a, b);
    expect(snapshot(shared)).toBe(quiet);

    b.stores.personas.save({ ...draft, id: mine.id, text: 'You break things twice.' });
    await settle(b, a);
    expect(a.stores.personas.get(mine.id)?.text).toBe('You break things twice.');

    const gone: string[] = [];
    b.stores.personas.onRemove = (p) => void gone.push(p.text);
    a.stores.personas.remove(mine.id);
    await settle(a, b);
    expect(b.stores.personas.own()).toEqual([]);
    expect(gone).toEqual(['You break things twice.']);
  });

  it('keeps one with a secret or an email address on this computer, and says why', async () => {
    const shared = location();
    const a = computer('MacBook');
    const mail = a.stores.personas.save({ ...draft, name: 'Mail', text: 'Sign as someone@example.org.' });
    const token = a.stores.personas.save({ ...draft, name: 'Token', text: `Use ghp_${'a1B2'.repeat(10)}.` });
    await a.join(shared);
    await settle(a);
    expect(itemOf(shared, PERSONA_ITEMS + mail.id)).toBeUndefined();
    expect(itemOf(shared, PERSONA_ITEMS + token.id)).toBeUndefined();
    expect(snapshot(shared)).not.toContain('someone@example.org');
    expect(a.issues().filter((i) => i.kind === 'heldItem').map((i) => i.itemId).sort()).toEqual([mail.id, token.id].map((id) => PERSONA_ITEMS + id).sort());
    expect(heldReason('Say @Nova to ask it, at 9.')).toBeNull();
    expect(heldReason('a.b@example.co.uk')).toBe('It has an email address in it');
  });

  it('on Own, keeps this computer’s personas in its own version, also when the last one goes', async () => {
    const shared = location();
    const a = computer('MacBook');
    const mine = a.stores.personas.save(draft);
    a.state.setWhat(withLineModes(a.state.what(), { 'seshboard:persona': 'own' }));
    await a.join(shared);
    await settle(a);
    expect(itemOf(shared, PERSONA_ITEMS + mine.id)).toBeUndefined();
    expect(snapshot(shared)).toContain('You break things.');
    a.stores.personas.remove(mine.id);
    await settle(a);
    const left = readScopes(storeOf(shared)).flatMap((s) => s.items.filter((i) => !i.deleted && i.id.startsWith(PERSONA_ITEMS)));
    expect(left).toEqual([]);
  });

  it('is outside what a Seshboard from before personas answers for, so that one never takes it for deleted', () => {
    const old = new SeshboardSource({ projects: { idOf: () => null, pathOf: () => null } } as never);
    expect(old.owns(`${PERSONA_ITEMS}p1`)).toBe(false);
    expect(partOf(`${PERSONA_ITEMS}p1`)).toEqual({ key: 'seshboard:persona', label: 'Personas' });
  });
});
