import { describe, expect, it } from 'vitest';
import {
  cappedCount,
  decisionOptions,
  decisionReply,
  chosenHighlights,
  DEFAULT_HIGHLIGHT_SETTINGS,
  highlightFor,
  highlightInstructions,
  highlightInstructionsFor,
  highlightTitle,
  openDecision,
  replyHighlights,
  resolveHighlights,
  sanitizeHighlightProfiles,
  sanitizeHighlightSettings,
  syncedHighlights,
  tokenFromName,
  type HighlightSettings,
} from './highlights.ts';

const on = (more: Partial<HighlightSettings> = {}): HighlightSettings => ({ ...DEFAULT_HIGHLIGHT_SETTINGS, enabled: true, ...more });

const blocked = { token: 'BLOCKED', name: 'Blocked', icon: 'lock', colour: 'caution', when: "I can't go on without something from you: a key, access, a file.", actions: ['needsYou'], enabled: true } as const;

describe('replyHighlights', () => {
  it('reads known, own and unknown blocks in order', () => {
    const reply = ['Done.', '', '> [!DELETED]', '> `src/a.ts` (96 lines). Restore with `git checkout HEAD~1 -- src/a.ts`.', '', '> [!blocked]', '> I need a key.', '', '> [!WHATEVER] inline text', '', '> a plain quote'].join('\n');
    const blocks = replyHighlights(reply);
    expect(blocks.map((b) => b.token)).toEqual(['DELETED', 'BLOCKED', 'WHATEVER']);
    expect(blocks[0]!.body).toContain('src/a.ts');
    expect(blocks[2]!.body).toBe('inline text');
  });

  it('leaves blocks inside code fences alone', () => {
    const reply = ['```md', '> [!DECISION]', '> 1. a', '> 2. b', '```', '', '~~~', '> [!DELETED]', '~~~'].join('\n');
    expect(replyHighlights(reply)).toEqual([]);
  });

  it('counts a quote nested in a block as part of it, not as its own', () => {
    const reply = ['> [!NOTE]', '> outer', '> > [!WARNING]', '> > inner'].join('\n');
    const blocks = replyHighlights(reply);
    expect(blocks.map((b) => b.token)).toEqual(['NOTE']);
    expect(blocks[0]!.body).toContain('[!WARNING]');
  });

  it('ends a block at a blank line and keeps a lazy continuation', () => {
    const reply = ['> [!NEXT]', 'run the suite', '', 'Plain text after.'].join('\n');
    expect(replyHighlights(reply)).toEqual([{ token: 'NEXT', body: 'run the suite', options: null }]);
  });

  it('reads a Decision\'s options', () => {
    const reply = ['> [!DECISION]', '> The old param is still in mails. What should I do?', '> 1. Keep it working', '> 2. **Remove** it', '> 3. Keep it, log a warning'].join('\n');
    expect(replyHighlights(reply)[0]!.options).toEqual(['Keep it working', '**Remove** it', 'Keep it, log a warning']);
    expect(openDecision(reply)).toEqual(['Keep it working', '**Remove** it', 'Keep it, log a warning']);
  });
});

describe('decisionOptions', () => {
  it('takes 2 to 4 options only', () => {
    expect(decisionOptions('Pick:\n1. only one')).toBeNull();
    expect(decisionOptions('1. a\n2. b\n3. c\n4. d\n5. e')).toBeNull();
    expect(decisionOptions('1) a\n2) b')).toEqual(['a', 'b']);
  });

  it('ignores numbers in a code block', () => {
    expect(decisionOptions('```\n1. a\n2. b\n```\nNo options.')).toBeNull();
  });
});

describe('openDecision', () => {
  it('is open only when the Decision is the reply\'s last block (a Next step may follow)', () => {
    const decision = '> [!DECISION]\n> Which?\n> 1. A\n> 2. B';
    expect(openDecision(`${decision}\n\n> [!NEXT]\n> I'll run the tests.`)).toEqual(['A', 'B']);
    expect(openDecision(`${decision}\n\n> [!DELETED]\n> a.ts`)).toBeNull();
    expect(openDecision('No blocks at all.')).toBeNull();
  });
});

describe('cappedCount', () => {
  it('leaves Deleted, Decision and What I changed out', () => {
    expect(cappedCount(replyHighlights('> [!DELETED]\n> x\n\n> [!DECISION]\n> 1. a\n> 2. b\n\n> [!CHANGED]\n> x\n\n> [!WARNING]\n> y'))).toBe(1);
  });
});

describe('highlightInstructions', () => {
  it('lists the blocks that are on, with the cap and what it leaves out', () => {
    const text = highlightInstructions(on())!;
    expect(text).toContain('At most 2 per reply (not counting [!DELETED], [!DECISION], [!CHANGED]), only when one applies:');
    expect(text).toContain('- [!DELETED] I removed or overwrote files, branches or data, even when asked to. Say how to restore it, or that it can\'t be.');
    expect(text).toContain('- [!DECISION] I need you to choose before I go on. List 2 to 4 options as "1. …", then stop.');
    expect(text).toContain('- [!WARNING]');
    // Only Warning of GitHub's is on at first.
    for (const token of ['NOTE', 'TIP', 'IMPORTANT', 'CAUTION']) expect(text).not.toContain(`[!${token}]`);
    expect(text).toContain('Never wrap plain explanations in a block.');
    // Deleted is asked for once more at the end, only while the block is on.
    expect(text.endsWith('the reply must have a "> [!DELETED]" block.')).toBe(true);
    expect(highlightInstructions(on({ overrides: [{ token: 'DELETED', enabled: false }] }))).not.toContain('DELETED');
  });

  it('stays near 190 tokens with the starter set (about 4 characters a token)', () => {
    expect(highlightInstructions(on())!.length / 4).toBeLessThan(200);
  });

  it('puts your own block\'s sentence in word for word, with its example on one line', () => {
    const text = highlightInstructions(on({ own: [{ ...blocked, actions: ['needsYou'], example: '> [!BLOCKED]\n> I need access.' }] }))!;
    expect(text).toContain(`- [!BLOCKED] ${blocked.when} Example: > [!BLOCKED] > I need access.`);
  });

  it('follows the cap, and 0 means no number', () => {
    expect(highlightInstructions(on({ cap: 3 }))).toContain('At most 3 per reply');
    expect(highlightInstructions(on({ cap: 0 }))).toContain('\nUse them, only when one applies:');
  });

  it('is null with every block off', () => {
    const overrides = resolveHighlights(DEFAULT_HIGHLIGHT_SETTINGS).map((b) => ({ token: b.token, enabled: false }));
    expect(highlightInstructions(on({ overrides }))).toBeNull();
  });

  it('goes only to the profiles picked, and to none with the switch off', () => {
    expect(highlightInstructionsFor(on({ enabled: false }), null, 'default')).toBeNull();
    expect(highlightInstructionsFor(on(), null, 'work')).not.toBeNull();
    expect(highlightInstructionsFor(on(), ['work'], 'work')).not.toBeNull();
    expect(highlightInstructionsFor(on(), ['work'], 'default')).toBeNull();
    expect(highlightInstructionsFor(on(), ['default'], undefined)).not.toBeNull();
  });
});

describe('settings', () => {
  it('is on by default with a cap of 2', () => {
    expect(sanitizeHighlightSettings(undefined)).toEqual({ enabled: true, cap: 2, overrides: [], own: [] });
  });

  it('tells a choice from the old default', () => {
    const oldDefault = { enabled: false, cap: 2, overrides: [], own: [] };
    expect(chosenHighlights(oldDefault)).toBeNull();
    expect(chosenHighlights(undefined)).toBeNull();
    // Turned off since, or off with anything else changed: a choice, marked as one from then on.
    expect(chosenHighlights({ ...oldDefault, chosen: true })).toEqual({ ...oldDefault, chosen: true });
    for (const change of [{ cap: 3 }, { overrides: [{ token: 'NOTE', enabled: true }] }, { own: [blocked] }]) expect(chosenHighlights({ ...oldDefault, ...change })).toMatchObject({ enabled: false, chosen: true });
    expect(chosenHighlights({ ...oldDefault, enabled: true })?.enabled).toBe(true);
  });

  it('syncs a choice only, never the default', () => {
    expect(syncedHighlights(DEFAULT_HIGHLIGHT_SETTINGS)).toBeNull();
    expect(syncedHighlights({ enabled: false, cap: 2, overrides: [], own: [] })).toBeNull();
    expect(syncedHighlights({ ...DEFAULT_HIGHLIGHT_SETTINGS, chosen: true })?.enabled).toBe(true);
    expect(syncedHighlights({ ...DEFAULT_HIGHLIGHT_SETTINGS, enabled: false, chosen: true })?.enabled).toBe(false);
  });

  it('keeps changes to built-in blocks and your own, and drops what is broken', () => {
    const settings = sanitizeHighlightSettings({
      enabled: true,
      cap: 40,
      overrides: [{ token: 'tip', enabled: true }, { token: 'NOPE', enabled: true }, { token: 'TIP', enabled: false }],
      own: [blocked, { ...blocked }, { token: 'NOTE', name: 'Clash', when: 'x' }, { token: 'bad token', name: 'B', when: 'x' }, { token: 'EMPTY', name: '', when: 'x' }, { token: 'ODD', name: 'Odd', when: 'y', icon: 'nope', colour: 'pink', actions: ['notify', 'explode'] }],
    });
    expect(settings.cap).toBe(9);
    expect(settings.overrides).toEqual([{ token: 'TIP', enabled: true }]);
    expect(settings.own.map((o) => o.token)).toEqual(['BLOCKED', 'ODD']);
    expect(settings.own[1]).toMatchObject({ icon: 'flag', colour: 'caution', actions: ['notify'] });
  });

  it('resolves built-in blocks with their changes, then your own', () => {
    const blocks = resolveHighlights(sanitizeHighlightSettings({ overrides: [{ token: 'NOTE', enabled: true, when: 'Mine.' }], own: [blocked] }));
    expect(highlightFor(blocks, 'note')).toMatchObject({ enabled: true, when: 'Mine.', source: 'github' });
    expect(highlightFor(blocks, 'Blocked')).toMatchObject({ source: 'own', icon: 'lock' });
    expect(highlightFor(blocks, 'UNKNOWN')).toBeNull();
  });

  it('keeps a list of profiles, or null for all', () => {
    expect(sanitizeHighlightProfiles(null)).toBeNull();
    expect(sanitizeHighlightProfiles(['a', 'a', '', 3, 'b'])).toEqual(['a', 'b']);
  });
});

describe('names', () => {
  it('makes a token from a name', () => {
    expect(tokenFromName('Blocked')).toBe('BLOCKED');
    expect(tokenFromName('Needs review!')).toBe('NEEDS-REVIEW');
    expect(tokenFromName('Café crème')).toBe('CAFE-CREME');
    expect(tokenFromName('42')).toBe('');
  });

  it('titles an unknown block from its token', () => {
    expect(highlightTitle('FOLLOW-UP')).toBe('Follow up');
    expect(highlightTitle('')).toBe('Note');
  });

  it('sends an option as plain words', () => {
    expect(decisionReply('**Remove** it, see [docs](https://x.y) and `a.ts`')).toBe('Remove it, see docs and a.ts');
  });
});
