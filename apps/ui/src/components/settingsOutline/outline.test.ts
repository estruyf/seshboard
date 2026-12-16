import { describe, expect, it } from 'vitest';
import { activeSection, READING_LINE, showsOutline } from './outline.ts';

describe('activeSection', () => {
  it('is the last heading past the reading line', () => {
    expect(activeSection([-400, -10, READING_LINE, 500], false)).toBe(2);
    expect(activeSection([-400, 200, 600], false)).toBe(0);
  });

  it('is the first before any heading reaches the line, and the last at the bottom', () => {
    expect(activeSection([150, 400], false)).toBe(0);
    expect(activeSection([-900, -300, 400], true)).toBe(2);
  });

  it('is none without headings', () => {
    expect(activeSection([], false)).toBe(-1);
  });
});

describe('showsOutline', () => {
  it('needs two sections', () => {
    expect(showsOutline(1)).toBe(false);
    expect(showsOutline(2)).toBe(true);
  });
});
