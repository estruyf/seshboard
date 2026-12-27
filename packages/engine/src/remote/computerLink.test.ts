import { describe, expect, it } from 'vitest';
import { oneLine } from './computerLink.ts';

describe('oneLine', () => {
  it('keeps text from another computer on one line of the log, without escape codes, cut at the limit', () => {
    expect(oneLine('Studio\n2026-12-27T00:00:00Z forged\u001b]0;x\u0007 \u2028end')).toBe('Studio 2026-12-27T00:00:00Z forged ]0;x   end');
    expect(oneLine('x'.repeat(10), 5)).toBe('xxxx…');
    expect(oneLine('Studio Mac')).toBe('Studio Mac');
  });
});
