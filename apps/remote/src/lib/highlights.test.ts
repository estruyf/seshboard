import { describe, expect, it } from 'vitest';
import { openDecision } from '@seshboard/protocol/remote-client';
import { changedFiles, optionsAt } from './highlights.ts';
import { parseMarkdown, type Block } from './markdown.ts';

/** The blocks inside each `> [!…]` of a reply. */
const alerts = (reply: string): Block[][] => parseMarkdown(reply, { asks: true }).flatMap((block) => (block.type === 'alert' ? [block.children] : []));

describe("a Decision's options", () => {
  it('finds the list they are, whatever Markdown is in them', () => {
    const reply = '> [!DECISION]\n> What about the old API?\n> 1. **Keep** the old API\n> 2. Move to `src/v2.ts` & [the docs](https://example.com)\n> 3. Ask the *team*';
    expect(optionsAt(alerts(reply)[0]!, openDecision(reply)!)).toBe(1);
  });

  it('leaves an earlier Decision of the same reply a list', () => {
    const reply = '> [!DECISION]\n> First?\n> 1. A\n> 2. B\n\nAnd:\n\n> [!DECISION]\n> Then?\n> 1. C\n> 2. D';
    const [first, last] = alerts(reply);
    expect(optionsAt(first!, openDecision(reply)!)).toBe(-1);
    expect(optionsAt(last!, openDecision(reply)!)).toBe(1);
  });

  it('leaves options that say more than a button shows a list', () => {
    const reply = '> [!DECISION]\n> Which?\n> 1. A\n>    - with a catch\n> 2. B';
    expect(openDecision(reply)).toEqual(['A', 'B']);
    expect(optionsAt(alerts(reply)[0]!, ['A', 'B'])).toBe(-1);
    expect(optionsAt(alerts('> [!DECISION]\n> Which?')[0]!, ['A', 'B'])).toBe(-1);
  });
});

describe('the files of What I changed', () => {
  it('counts a list, or a line per file without one', () => {
    expect(changedFiles(alerts('> [!CHANGED]\n> - `a.ts`: x (+1 -0)\n> - `b.ts`: y (+2 -1)')[0]!)).toBe(2);
    expect(changedFiles(alerts('> [!CHANGED]\n> `a.ts`: x (+1 -0)\n> `b.ts`: y\n> `c.ts`: z')[0]!)).toBe(3);
    expect(changedFiles(alerts('> [!CHANGED]\n> `a.ts`: x')[0]!)).toBe(1);
  });
});
