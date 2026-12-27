import { describe, expect, it } from 'vitest';
import { oneLine } from './oneLine.ts';

describe('oneLine', () => {
  it('keeps text from another computer on one line, without escape codes or characters that reorder it', () => {
    expect(oneLine('Studio\n2026-12-27T00:00:00Z forged\u001b]0;x\u0007 \u2028end')).toBe('Studio 2026-12-27T00:00:00Z forged ]0;x   end');
    expect(oneLine('a\u0085b\u009bc')).toBe('a b c');
    expect(oneLine('evil\u202egnp.exe\u200b\ufeff\u2066x')).toBe('evil gnp.exe   x');
    expect(oneLine('Studio Mac')).toBe('Studio Mac');
  });

  it('cuts at the limit, never inside a pair, and marks a lone half', () => {
    expect(oneLine('x'.repeat(10), 5)).toBe('xxxx…');
    expect(oneLine('aaa😀bbbb', 5)).toBe('aaa…');
    expect(oneLine('aaaa😀', 6)).toBe('aaaa😀');
    expect(oneLine('a\ud800b\udc00')).toBe('a\ufffdb\ufffd');
  });
});
