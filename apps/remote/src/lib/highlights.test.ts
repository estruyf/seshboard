import { describe, expect, it } from 'vitest';
import { openDecision } from '@seshboard/protocol/remote-client';
import { changedFiles, lastDecisionAt, optionsAt, waitingReply, type WaitingSession } from './highlights.ts';
import { parseMarkdown, type Block } from './markdown.ts';
import type { TranscriptItem } from './steps.ts';

/** The blocks inside each `> [!…]` of a reply. */
const alerts = (reply: string): Block[][] => parseMarkdown(reply, { asks: true }).flatMap((block) => (block.type === 'alert' ? [block.children] : []));

describe("a Decision's options", () => {
  it('finds the list they are, with the Markdown a button leaves out', () => {
    const reply = '> [!DECISION]\n> What about the old API?\n> 1. **Keep** the old API\n> 2. Move to `src/v2.ts` & [the docs](https://example.com)\n> 3. Ask the team';
    expect(optionsAt(alerts(reply)[0]!, openDecision(reply)!)).toBe(1);
  });

  it('leaves options a button would show or send in other words a list', () => {
    for (const option of ['Delete `__init__.py`', 'Delete `src/**/*.ts` and `dist/**`', 'Run `args[0](x)`', 'Ask the *team*', '~~Keep~~ it', 'A &amp; B']) {
      const reply = `> [!DECISION]\n> Which?\n> 1. ${option}\n> 2. Keep it`;
      expect(openDecision(reply)).toEqual([option, 'Keep it']);
      expect(optionsAt(alerts(reply)[0]!, openDecision(reply)!), option).toBe(-1);
    }
  });

  it('looks for a numbered list with as many items, wherever it is', () => {
    const reply = '> [!DECISION]\n> Known:\n> - x\n> - y\n>\n> Which?\n>\n> 1. A\n> 2. B';
    expect(optionsAt(alerts(reply)[0]!, openDecision(reply)!)).toBe(3);
    expect(optionsAt(alerts(reply)[0]!, ['A'])).toBe(-1);
    expect(optionsAt(alerts('> [!DECISION]\n> - A\n> - B')[0]!, ['A', 'B'])).toBe(-1);
  });

  it('leaves an earlier Decision of the same reply a list', () => {
    const reply = '> [!DECISION]\n> First?\n> 1. A\n> 2. B\n\nAnd:\n\n> [!DECISION]\n> Then?\n> 1. C\n> 2. D';
    const [first, last] = alerts(reply);
    expect(optionsAt(first!, openDecision(reply)!)).toBe(-1);
    expect(optionsAt(last!, openDecision(reply)!)).toBe(1);
  });

  it('can only be the last Decision, also when an earlier one has the same options', () => {
    const decision = '> [!DECISION]\n> Go on?\n> 1. Yes\n> 2. No';
    expect(lastDecisionAt(parseMarkdown(`${decision}\n\nAnd:\n\n${decision}\n\n> [!NEXT]\n> The tests.`))).toBe(2);
    expect(lastDecisionAt(parseMarkdown('> [!NOTE]\n> No question.'))).toBe(-1);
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
    expect(changedFiles(alerts('> [!CHANGED]\n> `a.ts`: x\n>\n> ![](/tmp/a.png)')[0]!)).toBe(1);
    expect(changedFiles(alerts('> [!CHANGED]\n> `a.ts`: x')[0]!)).toBe(1);
  });
});

describe('the reply a session waits on you with', () => {
  const reply = { kind: 'text', key: 'reply', text: 'Which?' } as TranscriptItem;
  const yours = { kind: 'message', key: 'yours' } as TranscriptItem;
  const step = { kind: 'run', key: 'step', steps: [] } as TranscriptItem;
  const waiting: WaitingSession = { items: [yours, reply], status: 'idle', readOnly: false, prompts: 0, queued: 0, upToDate: true };

  it('is its last words, also with a step after them, or while a task runs in the background', () => {
    expect(waitingReply(waiting)).toBe('reply');
    expect(waitingReply({ ...waiting, items: [yours, reply, step] })).toBe('reply');
    expect(waitingReply({ ...waiting, status: 'background' })).toBe('reply');
  });

  it('is none once you wrote, or while anything else is next', () => {
    const not: Array<Partial<WaitingSession>> = [{ items: [reply, yours] }, { items: [] }, { status: 'working' }, { status: 'needs-you' }, { status: undefined }, { readOnly: true }, { prompts: 1 }, { queued: 1 }, { upToDate: false }];
    for (const change of not) expect(waitingReply({ ...waiting, ...change }), JSON.stringify(change)).toBeNull();
  });
});
