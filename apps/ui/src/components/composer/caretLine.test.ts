import { afterEach, describe, expect, it, vi } from 'vitest';
import { onFirstLine, onLastLine, revealCaret, scrollToRow, textareaRows, type RowOf } from './caretLine.ts';

/** Rows as a textarea that wraps every `width` characters would lay them out (20px a row). */
const wrapsAt =
  (text: string, width: number): RowOf =>
  (offset) => {
    let row = 0;
    let column = 0;
    for (let i = 0; i < offset; i++) {
      if (text[i] === '\n') {
        row++;
        column = 0;
      } else if (++column === width) {
        row++;
        column = 0;
      }
    }
    return row * 20;
  };

describe('onFirstLine', () => {
  it('is true anywhere on a single line that does not wrap', () => {
    const text = 'fix the tests';
    expect(onFirstLine(text, 0, 0, wrapsAt(text, 80))).toBe(true);
    expect(onFirstLine(text, 7, 7, wrapsAt(text, 80))).toBe(true);
    expect(onFirstLine(text, text.length, text.length, wrapsAt(text, 80))).toBe(true);
  });

  it('is false after a line break', () => {
    const text = 'first\nsecond';
    expect(onFirstLine(text, 3, 3, wrapsAt(text, 80))).toBe(true);
    expect(onFirstLine(text, 8, 8, wrapsAt(text, 80))).toBe(false);
  });

  it('is false on a wrapped row of the first line', () => {
    const text = 'a long first line that wraps onto a second row';
    expect(onFirstLine(text, 5, 5, wrapsAt(text, 20))).toBe(true);
    expect(onFirstLine(text, 30, 30, wrapsAt(text, 20))).toBe(false);
  });

  it('is false with a selection', () => {
    expect(onFirstLine('fix the tests', 0, 3, wrapsAt('fix the tests', 80))).toBe(false);
  });

  it('falls back to the very start when rows cannot be measured', () => {
    expect(onFirstLine('fix the tests', 0, 0, null)).toBe(true);
    expect(onFirstLine('fix the tests', 4, 4, null)).toBe(false);
    expect(onFirstLine('fix the tests', 4, 4, () => null)).toBe(false);
  });
});

describe('onLastLine', () => {
  it('is true anywhere on a single line that does not wrap', () => {
    const text = 'fix the tests';
    expect(onLastLine(text, 0, 0, wrapsAt(text, 80))).toBe(true);
    expect(onLastLine(text, text.length, text.length, wrapsAt(text, 80))).toBe(true);
  });

  it('is false before a line break', () => {
    const text = 'first\nsecond';
    expect(onLastLine(text, 3, 3, wrapsAt(text, 80))).toBe(false);
    expect(onLastLine(text, 8, 8, wrapsAt(text, 80))).toBe(true);
  });

  it('is false on an earlier row of a wrapped last line', () => {
    const text = 'a long last line that wraps onto a second row';
    expect(onLastLine(text, 5, 5, wrapsAt(text, 20))).toBe(false);
    expect(onLastLine(text, text.length, text.length, wrapsAt(text, 20))).toBe(true);
  });

  it('is false with a selection', () => {
    expect(onLastLine('fix the tests', 4, 13, wrapsAt('fix the tests', 80))).toBe(false);
  });

  it('falls back to the very end when rows cannot be measured', () => {
    expect(onLastLine('fix the tests', 13, 13, null)).toBe(true);
    expect(onLastLine('fix the tests', 4, 4, null)).toBe(false);
  });
});

describe('scrollToRow', () => {
  it('scrolls down to a new row under the bottom edge', () => {
    // A box 320px tall scrolled to the end of 400px, and a new row added under it.
    expect(scrollToRow(80, 320, 400, 20)).toBe(100);
  });

  it('scrolls up to a row above the top edge', () => {
    expect(scrollToRow(100, 320, 40, 20)).toBe(40);
  });

  it('stays put when the row shows', () => {
    expect(scrollToRow(80, 320, 200, 20)).toBe(80);
    expect(scrollToRow(80, 320, 380, 20)).toBe(80);
  });
});

describe('a text area with many lines', () => {
  /** A stand-in for the text area and the copy it is measured with, which records what is laid out. */
  const area = (value: string, caret: number) => {
    const laidOut: string[] = [];
    const node = () => ({ style: {}, offsetTop: 0, appendChild: () => {}, remove: () => {}, set textContent(text: string) { laidOut.push(text); } });
    const style = { lineHeight: '20px', fontSize: '14px' };
    const ownerDocument = { defaultView: { getComputedStyle: () => style }, createElement: node, body: node() };
    vi.stubGlobal('getComputedStyle', () => style);
    const el = { value, ownerDocument, selectionStart: caret, selectionEnd: caret, selectionDirection: 'none', clientWidth: 300, clientHeight: 200, scrollHeight: 80_020, scrollTop: 0 };
    return { el: el as unknown as HTMLTextAreaElement, laidOut };
  };
  const text = 'a line\n'.repeat(4_000);
  afterEach(() => vi.unstubAllGlobals());

  it('shows the last row for a caret at the end, without laying out a copy of the text', () => {
    const { el, laidOut } = area(text, text.length);
    revealCaret(el);
    expect(el.scrollTop).toBe(80_020 - 200);
    expect(laidOut).toEqual([]);
  });

  it('measures a caret elsewhere, and scrolls to its row', () => {
    const { el, laidOut } = area(text, 9);
    el.scrollTop = 500;
    revealCaret(el);
    // The stand-in's rows are all at the top.
    expect(el.scrollTop).toBe(0);
    expect(laidOut).not.toEqual([]);
  });

  it('measures with the text up to the end of the line only', () => {
    const { el, laidOut } = area(text, 9);
    textareaRows(el)(9);
    expect(laidOut).toEqual(['a line\na ', 'line\n']);
  });

  it('measures on the last line with all that is left of it', () => {
    const { el, laidOut } = area('first\nsecond', 8);
    textareaRows(el)(8);
    textareaRows(el)(12);
    expect(laidOut).toEqual(['first\nse', 'cond', 'first\nsecond', '.']);
  });
});
