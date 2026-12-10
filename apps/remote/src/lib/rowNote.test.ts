import { describe, expect, it } from 'vitest';
import { looseEndsLabel, noteLine } from './rowNote.ts';

describe('a row’s note and loose ends', () => {
  it('shows a note as one trimmed line, and nothing when a computer sent none', () => {
    expect(noteLine('  push after\n review ')).toBe('push after review');
    expect(noteLine(undefined)).toBeNull();
    expect(noteLine('   ')).toBeNull();
    expect(noteLine(42)).toBeNull();
  });

  it('cuts a note longer than the computer allows', () => {
    expect(noteLine('x'.repeat(500))?.length).toBe(120);
  });

  it('joins the loose ends into one label and leaves the marker out when there are none', () => {
    expect(looseEndsLabel(['3 files not committed', '2 commits not pushed'])).toBe('3 files not committed, 2 commits not pushed');
    expect(looseEndsLabel([])).toBeNull();
    expect(looseEndsLabel(undefined)).toBeNull();
    expect(looseEndsLabel(['', 7])).toBeNull();
  });
});
