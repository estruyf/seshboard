import { describe, expect, it } from 'vitest';
import { peerLine } from './peerLine.ts';

describe('peerLine', () => {
  it('keeps text from another computer on one line, without escape codes or characters that reorder it', () => {
    expect(peerLine('Studio\n2026-12-27T00:00:00Z forged\u001b]0;x\u0007 \u2028end')).toBe('Studio 2026-12-27T00:00:00Z forged ]0;x   end');
    expect(peerLine('a\u0085b\u009bc')).toBe('a b c');
    expect(peerLine('evil\u202egnp.exe\u200b\ufeff\u2066x\u061cy\u2060z')).toBe('evil gnp.exe   x y z');
    // The joiners stay: an emoji made of several, or a name in a script that needs them.
    expect(peerLine('👩\u200d💻 Mac\u200cBook')).toBe('👩\u200d💻 Mac\u200cBook');
    expect(peerLine('Studio Mac')).toBe('Studio Mac');
  });

  it('cuts at the limit, never inside a pair, and marks a lone half', () => {
    expect(peerLine('x'.repeat(10), 5)).toBe('xxxx…');
    expect(peerLine('aaa😀bbbb', 5)).toBe('aaa…');
    expect(peerLine('aaaa😀', 6)).toBe('aaaa😀');
    expect(peerLine('a\ud800b\udc00')).toBe('a\ufffdb\ufffd');
    expect(peerLine('abc', 0)).toBe('');
    expect(peerLine('abc', 1)).toBe('…');
  });
});
