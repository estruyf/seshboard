import { describe, expect, it } from 'vitest';
import { canvasPageCsp } from '../../canvasPage.ts';
import { INVALID } from './rewrite.ts';
import { saidByFrame } from './messages.ts';

describe('saidByFrame', () => {
  const ask = { type: 'ask', id: 'p1-1', method: 'GET', path: '/api', headers: [['accept', '*/*']], body: null };
  it('takes a request, and only the parts it knows', () => {
    expect(saidByFrame({ ...ask, handle: 'another', extra: 1 })).toEqual(ask);
  });
  it('takes nothing else', () => {
    for (const bad of [null, 'ask', {}, { type: 'open' }, { ...ask, body: 'text' }, { ...ask, path: 3 }, { ...ask, path: 'x'.repeat(9_000) }, { ...ask, headers: [['a']] }, { ...ask, headers: Array(101).fill(['a', 'b']) }, { type: 'notice', notice: 'other', detail: '' }]) expect(saidByFrame(bad)).toBeNull();
  });
  it('offers web, mail and phone links only', () => {
    expect(saidByFrame({ type: 'link', url: 'https://example.com/a' })).toEqual({ type: 'link', url: 'https://example.com/a' });
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'blob:https://a/b', 'file:///etc/passwd', '/relative']) expect(saidByFrame({ type: 'link', url }), url).toBeNull();
  });
});

describe('the canvas page’s policy', () => {
  const rules = new Map(canvasPageCsp().split('; ').map((rule) => [rule.split(' ')[0]!, rule.split(' ').slice(1)]));
  it('names neither the site itself nor every site', () => {
    for (const [name, sources] of rules) for (const source of sources) expect(["'self'", '*', 'https:', 'http:'], name).not.toContain(source);
  });
  it('connects to nothing, frames nothing and sends no form', () => {
    expect(rules.get('default-src')).toEqual(["'none'"]);
    expect(rules.get('connect-src')).toEqual(['data:', 'blob:']);
    for (const name of ['frame-src', 'worker-src', 'object-src', 'form-action']) expect(rules.get(name)).toEqual(["'none'"]);
    expect(rules.get('base-uri')).toEqual([INVALID]);
  });
});
