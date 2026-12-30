import { describe, expect, it, vi } from 'vitest';
import { tokenAtCaret, tokenSpan } from './tokens.ts';

const at = (text: string) => tokenAtCaret(text, text.length);

describe('tokenAtCaret', () => {
  it('finds / at the start, and @ and # at the start of a word', () => {
    expect(at('/rev')).toEqual({ kind: 'slash', start: 0, query: 'rev' });
    expect(at('look at @src/a')).toEqual({ kind: 'file', start: 8, query: 'src/a' });
    expect(at('#')).toEqual({ kind: 'issue', start: 0, query: '' });
    expect(at('can you look at #start')).toEqual({ kind: 'issue', start: 16, query: 'start' });
    expect(at('first line\n#32')).toEqual({ kind: 'issue', start: 11, query: '32' });
  });

  it('leaves # in the middle of a word, a link and a heading alone', () => {
    expect(at('written in C#')).toBeNull();
    expect(at('see https://example.com/page#section')).toBeNull();
    expect(at('## Heading')).toBeNull();
    // A space ends the token: what follows is plain text.
    expect(at('# Heading')).toBeNull();
    expect(at('#32 is done')).toBeNull();
    // A second sign in the word: not a token either.
    expect(at('##')).toBeNull();
    expect(at('#3#2')).toBeNull();
    expect(at('@a@b')).toBeNull();
  });

  it('only looks before the caret', () => {
    expect(tokenAtCaret('#32 and more', 3)).toEqual({ kind: 'issue', start: 0, query: '32' });
  });

  it('finds a token at the start, in the middle and at the end of a long text', () => {
    const lines = 'a line of words\n'.repeat(4_000);
    expect(tokenAtCaret(`/review\n${lines}`, 4)).toEqual({ kind: 'slash', start: 0, query: 'rev' });
    expect(tokenAtCaret(`${lines}see @src/a\n${lines}`, lines.length + 10)).toEqual({ kind: 'file', start: lines.length + 4, query: 'src/a' });
    expect(at(`${lines}#41`)).toEqual({ kind: 'issue', start: lines.length, query: '41' });
    // The sign has to start the word, also where the search stops.
    expect(at(`${'x'.repeat(5_000)}@${'y'.repeat(499)}`)).toBeNull();
    expect(at(`@${'y'.repeat(500)}`)?.query).toHaveLength(500);
    expect(at(`@${'y'.repeat(501)}`)).toBeNull();
  });

  it('never runs a regex over the whole text', () => {
    const exec = vi.spyOn(RegExp.prototype, 'exec');
    try {
      at(`${'a line of words\n'.repeat(4_000)}@src`);
      expect(Math.max(0, ...exec.mock.calls.map(([text]) => text.length))).toBeLessThan(10);
    } finally {
      exec.mockRestore();
    }
  });
});

describe('tokenSpan', () => {
  it('reads the token from the caret', () => {
    expect(tokenSpan('fix @Proj', 9, 0, '@')).toEqual({ start: 4, end: 9 });
    expect(tokenSpan('look at #41 now', 11, 0, '#')).toEqual({ start: 8, end: 11 });
  });

  it('falls back to where the list opened, with the word after it', () => {
    expect(tokenSpan('fix @Proj and more', 18, 4, '@')).toEqual({ start: 4, end: 9 });
  });

  it('is null when the sign is gone', () => {
    expect(tokenSpan('fix it', 6, 4, '@')).toBeNull();
  });
});
