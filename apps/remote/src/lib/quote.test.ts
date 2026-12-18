import { describe, expect, it } from 'vitest';
import { newSessionPrompt, quoteDockPlace, quotedText, quotePillPlace, withNewSessionPrompt } from './quote.ts';

const phone = { width: 390, height: 800 };
const pill = { width: 100, height: 36 };
const line = (left: number, top: number, width = 200) => ({ left, top, width, height: 20 });

describe('quotePillPlace', () => {
  it('goes under the last line, centred on it', () => {
    expect(quotePillPlace(line(20, 100), line(40, 200), pill, phone)).toEqual({ left: 90, top: 230 });
  });

  it('stays on screen at the edges', () => {
    expect(quotePillPlace(line(0, 100), line(0, 200, 40), pill, phone).left).toBe(8);
    expect(quotePillPlace(line(0, 100), line(350, 200, 40), pill, phone).left).toBe(282);
  });

  it('goes above the first line when there is no room under the last', () => {
    expect(quotePillPlace(line(20, 600), line(20, 760), pill, phone).top).toBe(554);
    expect(quotePillPlace(line(20, 10), line(20, 760), pill, phone).top).toBe(8);
  });
});

describe('quoteDockPlace', () => {
  const area = { left: 0, top: 60, width: 390, height: 600 };

  it('docks at the bottom of the conversation, centred, away from the selection', () => {
    expect(quoteDockPlace(line(20, 100), pill, area)).toEqual({ left: 145, top: 616 });
  });

  it('docks at the top when the last line of the selection is in the way', () => {
    expect(quoteDockPlace(line(20, 600), pill, area).top).toBe(68);
    expect(quoteDockPlace(line(20, 640), pill, area).top).toBe(68);
  });
});

describe('quotedText', () => {
  it('keeps the text without the blank lines around it', () => {
    expect(quotedText('\n\nRate limits\r\nare in  \n\n')).toBe('Rate limits\nare in');
    expect(quotedText(' \n \n')).toBeNull();
  });
});

describe('newSessionPrompt', () => {
  it('quotes the selection, names the session under it and leaves an empty line to type on', () => {
    expect(newSessionPrompt('\nopencode 1.4 adds plugins.\n\nThey load at start.\n', 'Release notes')).toBe('> opencode 1.4 adds plugins.\n>\n> They load at start.\n\nFrom the session “Release notes”\n\n');
    expect(newSessionPrompt('Hi', null)).toBe('> Hi\n\nFrom another session\n\n');
    expect(newSessionPrompt(' \n ', 'x')).toBeNull();
  });

  it('goes after what New session holds, once', () => {
    expect(withNewSessionPrompt('', '> Hi\n\n')).toBe('> Hi\n\n');
    expect(withNewSessionPrompt('An idea\n', '> Hi\n\n')).toBe('An idea\n\n> Hi\n\n');
    // Back to the same New session (the route again): not a second time.
    expect(withNewSessionPrompt('An idea\n\n> Hi\n\n', '> Hi\n\n')).toBe('An idea\n\n> Hi\n\n');
  });
});
