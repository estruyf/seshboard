import { describe, expect, it } from 'vitest';
import { elicitationCard, elicitationReply, FIELD_REFUSED, LINK_REFUSED, SECRET_REFUSED } from './elicitation.ts';

const form = (properties: Record<string, unknown>, required: string[] = []) => elicitationCard({ server: 'tickets', message: 'Which project?', schema: { type: 'object', properties, required } });

describe('elicitationCard', () => {
  it('shows a flat form: text, number, integer, boolean and choices', () => {
    const card = form(
      {
        name: { type: 'string', title: 'Name', default: 'Ada' },
        count: { type: 'integer', minimum: 1 },
        ratio: { type: 'number' },
        urgent: { type: 'boolean', default: true },
        size: { type: 'string', enum: ['s', 'm'], enumNames: ['Small', 'Medium'] },
        team: { type: 'string', oneOf: [{ const: 'a', title: 'Team A' }] },
      },
      ['name'],
    );
    expect(card.refused).toBeNull();
    expect(card.fields.map((f) => [f.key, f.kind, f.required, f.default])).toEqual([
      ['name', 'text', true, 'Ada'],
      ['count', 'integer', false, null],
      ['ratio', 'number', false, null],
      ['urgent', 'boolean', false, true],
      ['size', 'choice', false, null],
      ['team', 'choice', false, null],
    ]);
    expect(card.fields[4]!.options).toEqual([
      { value: 's', label: 'Small' },
      { value: 'm', label: 'Medium' },
    ]);
  });

  it('refuses a form that asks for a secret', () => {
    expect(form({ password: { type: 'string' } }).refused).toBe(SECRET_REFUSED);
    expect(form({ key: { type: 'string', title: 'API key' } }).refused).toBe(SECRET_REFUSED);
    expect(form({ pw: { type: 'string', format: 'password' } }).refused).toBe(SECRET_REFUSED);
    expect(form({ pw: { type: 'string', writeOnly: true } }).refused).toBe(SECRET_REFUSED);
    expect(form({ pw: { type: 'string', format: 'password' } }).fields).toEqual([]);
  });

  it('refuses a field it can’t show', () => {
    expect(form({ tags: { type: 'array', items: { type: 'string', enum: ['a'] } } }).refused).toBe(FIELD_REFUSED);
    expect(form({ nested: { type: 'object' } }).refused).toBe(FIELD_REFUSED);
  });

  it('shows a web link with its full host, and refuses any other link', () => {
    const card = elicitationCard({ server: 'docs', message: 'Sign in', mode: 'url', url: 'https://аpple.com/login?x=1' });
    expect(card.mode).toBe('url');
    // A Cyrillic "а": the host shows as punycode, never as a look-alike.
    expect(card.host).toBe('xn--pple-43d.com');
    expect(elicitationCard({ server: 'docs', message: 'x', mode: 'url', url: 'javascript:alert(1)' }).refused).toBe(LINK_REFUSED);
    expect(elicitationCard({ server: 'docs', message: 'x', mode: 'url', url: 'file:///etc/passwd' }).refused).toBe(LINK_REFUSED);
  });
});

describe('elicitationReply', () => {
  const card = form({ name: { type: 'string' }, count: { type: 'integer' }, size: { type: 'string', enum: ['s', 'm'] } }, ['name']);

  it('accepts with the form’s values, checked against its fields', () => {
    expect(elicitationReply(card, { behavior: 'allow', updatedInput: { name: 'x', count: 2, size: 'm', extra: 'dropped' } })).toEqual({ action: 'accept', content: { name: 'x', count: 2, size: 'm' } });
  });

  it('declines values that don’t fit, and never accepts a refused card', () => {
    expect(elicitationReply(card, { behavior: 'allow', updatedInput: { count: 2 } })).toEqual({ action: 'decline' });
    expect(elicitationReply(card, { behavior: 'allow', updatedInput: { name: 'x', count: 2.5 } })).toEqual({ action: 'decline' });
    expect(elicitationReply(card, { behavior: 'allow', updatedInput: { name: 'x', size: 'xl' } })).toEqual({ action: 'decline' });
    expect(elicitationReply(form({ password: { type: 'string' } }), { behavior: 'allow', updatedInput: { password: 'x' } })).toEqual({ action: 'decline' });
  });

  it('declines on Deny, and cancels when the turn stops', () => {
    expect(elicitationReply(card, { behavior: 'deny' })).toEqual({ action: 'decline' });
    expect(elicitationReply(card, { behavior: 'deny', interrupt: true })).toEqual({ action: 'cancel' });
  });

  it('accepts a page once you opened it', () => {
    expect(elicitationReply(elicitationCard({ server: 'docs', message: 'Sign in', mode: 'url', url: 'https://example.com' }), { behavior: 'allow' })).toEqual({ action: 'accept' });
  });
});
