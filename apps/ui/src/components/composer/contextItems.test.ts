import { describe, expect, it } from 'vitest';
import type { ContextItem } from '@seshboard/protocol/client';
import { MAX_CONTEXT_ITEMS, MAX_PROMPT_LENGTH } from '@seshboard/protocol/client';
import { addChips, chipLabel, chipsForText, chipToken, chipsSummary, contextFromPrompt, fenceFor, fileLinesItem, isLongPaste, longText, mentionFor, PASTE_CARD_CHARS, PASTE_CARD_LINES, pastedItem, pasteSize, pasteTooLongReason, promptWithContext, searchResultsItem, tooLongReason, typedText, withPasteTag } from './contextItems.ts';
import { padTag, tagIndex } from './tags.ts';

const file = (path: string, extra: Partial<Extract<ContextItem, { kind: 'file' }>> = {}): Extract<ContextItem, { kind: 'file' }> => ({ kind: 'file', path, directory: false, ...extra });

describe('mentionFor', () => {
  it('is relative inside the session folder, with lines as #L', () => {
    expect(mentionFor(file('/repo/src/auth.ts'), '/repo')).toBe('@src/auth.ts');
    expect(mentionFor(file('/repo/src/auth.ts', { range: { start: 12, end: 40 } }), '/repo')).toBe('@src/auth.ts#L12-40');
    expect(mentionFor(file('/repo/src/auth.ts', { range: { start: 7, end: 7 } }), '/repo')).toBe('@src/auth.ts#L7');
    expect(mentionFor(file('/elsewhere/x.ts'), '/repo')).toBe('@/elsewhere/x.ts');
  });

  it('ends folders with a slash and quotes paths with spaces, range included', () => {
    expect(mentionFor(file('/repo/src', { directory: true }), '/repo')).toBe('@src/');
    expect(mentionFor(file('/repo/My Docs/a b.md', { range: { start: 1, end: 3 } }), '/repo')).toBe('@"My Docs/a b.md#L1-3"');
  });
});

describe('promptWithContext', () => {
  it('puts the files after what you typed, on one line', () => {
    expect(promptWithContext('Why does this fail?', [file('/repo/src/auth.ts', { range: { start: 12, end: 40 } }), file('/repo/test', { directory: true })], '/repo')).toBe(
      'Why does this fail?\n\n@src/auth.ts#L12-40 @test/',
    );
  });

  it('sends text in a fence it cannot close, under its label', () => {
    const text: ContextItem = { kind: 'text', source: 'terminal', label: 'Terminal output', text: 'a ``` b\n\n', language: 'sh' };
    expect(promptWithContext('', [text], '/repo')).toBe('Terminal output:\n````sh\na ``` b\n````');
  });

  it('is just your text without chips', () => {
    expect(promptWithContext('  hi  ', [], null)).toBe('hi');
  });
});

describe('chips', () => {
  it('labels files by name and lines, with the path in the tooltip', () => {
    expect(chipLabel(file('/repo/src/auth.ts', { range: { start: 12, end: 40 } }), '/repo')).toEqual({ label: 'auth.ts:12-40', detail: 'src/auth.ts, lines 12-40' });
    expect(chipLabel(file('/repo/src/', { directory: true }), '/repo')).toEqual({ label: 'src/', detail: 'src/' });
    expect(chipLabel({ kind: 'text', source: 'problems', label: 'Problems in auth.ts', text: 'a\nb', path: '/repo/src/auth.ts' }, '/repo')).toEqual({
      label: 'Problems in auth.ts',
      detail: 'src/auth.ts · 2 lines of text',
    });
  });

  it('adds each item once', () => {
    const once = addChips([], [file('/a.ts'), file('/a.ts'), file('/a.ts', { range: { start: 1, end: 2 } })]);
    expect(once.map((c) => c.kind === 'file' && c.range?.start)).toEqual([undefined, 1]);
    expect(addChips(once, [file('/a.ts')])).toHaveLength(2);
    expect(new Set(once.map((c) => c.id)).size).toBe(2);
  });

  it('summarises them for a list', () => {
    expect(chipsSummary([file('/a'), file('/b')])).toBe('2 files');
    expect(chipsSummary([file('/a'), { kind: 'text', source: 'terminal', label: 'T', text: '' }])).toBe('1 file and 1 text');
  });

  it('fences with at least three backticks', () => {
    expect(fenceFor('plain')).toBe('```');
  });
});

describe('pasted text', () => {
  it('goes in a card when it is long in characters or in lines', () => {
    expect(isLongPaste('a short line')).toBe(false);
    expect(isLongPaste('x'.repeat(PASTE_CARD_CHARS))).toBe(false);
    expect(isLongPaste('x'.repeat(PASTE_CARD_CHARS + 1))).toBe(true);
    expect(isLongPaste('a\n'.repeat(PASTE_CARD_LINES))).toBe(false);
    expect(isLongPaste('a\n'.repeat(PASTE_CARD_LINES + 1))).toBe(true);
  });

  it('becomes an item when it is long, and stays text when it is short or the box keeps no chips', () => {
    const long = 'a\n'.repeat(PASTE_CARD_LINES + 1);
    expect(longText(long, [])).toEqual({ item: pastedItem(long, []) });
    expect(longText('short', [])).toBeNull();
    expect(longText(long, null)).toBeNull();
  });

  it('is refused when it is longer than a message, or the box is full', () => {
    const tooLong = 'x'.repeat(MAX_PROMPT_LENGTH + 1);
    expect(longText(tooLong, [])).toEqual({ refused: pasteTooLongReason(tooLong) });
    expect(longText(tooLong, null)).toEqual({ refused: pasteTooLongReason(tooLong) });
    const chips = Array.from({ length: MAX_CONTEXT_ITEMS }, (_, i) => file(`/${i}.ts`));
    const long = 'x'.repeat(PASTE_CARD_CHARS + 1);
    expect(longText(long, chips)).toEqual({ refused: 'Not added: the message box holds up to 100 items. Remove one, then try again.' });
    expect(longText(long, chips.slice(1))).toHaveProperty('item');
    expect(longText('short', chips)).toBeNull();
  });

  it('keeps the same text pasted twice, each behind its own tag', () => {
    const long = 'x'.repeat(PASTE_CARD_CHARS + 1);
    const first = addChips([], [pastedItem(long, [])]);
    const both = addChips(first, [pastedItem(long, first)]);
    expect(both.map((chip) => chipToken(chip, null))).toEqual(['@Pasted text', '@Pasted text 2']);
    expect(promptWithContext('@Pasted text and @Pasted text 2', both, null)).not.toContain('@Pasted');
    // Read back from a saved draft, or added again under its own name, it is there once.
    expect(addChips(both, both)).toHaveLength(2);
  });

  it('says what you typed as it is sent, without what goes after it', () => {
    const chips: ContextItem[] = [pastedItem('a log', []), file('/repo/a.ts')];
    const text = `see ${padTag('@Pasted text')} `;
    expect(typedText(text, chips)).toBe('see\n\n```\na log\n```');
    expect(promptWithContext(text, chips, '/repo')).toContain(typedText(text, chips));
    expect(typedText('  plain ', chips)).toBe('plain');
  });

  it('puts its tag where the text would have gone, with a space on each side', () => {
    const tag = padTag('@Pasted text');
    expect(withPasteTag('', 0, 0, 'Pasted text')).toEqual({ text: `${tag} `, caret: tag.length + 1 });
    // At the start, in the middle of a word and between words, over a selection, and after a line break.
    expect(withPasteTag('fix this', 0, 0, 'Pasted text').text).toBe(`${tag} fix this`);
    expect(withPasteTag('fix this', 5, 5, 'Pasted text')).toEqual({ text: `fix t ${tag} his`, caret: 5 + tag.length + 2 });
    expect(withPasteTag('fix this', 3, 3, 'Pasted text').text).toBe(`fix ${tag} this`);
    expect(withPasteTag('fix this now', 4, 8, 'Pasted text').text).toBe(`fix ${tag} now`);
    expect(withPasteTag('fix\n', 4, 4, 'Pasted text').text).toBe(`fix\n${tag} `);
  });

  it('keeps the tag before it a tag', () => {
    const first = padTag('@Pasted text');
    const { text } = withPasteTag(`${first} more`, first.length, first.length, 'Pasted text 2');
    expect(tagIndex(text, first)).toBe(0);
    expect(tagIndex(text, padTag('@Pasted text 2'))).toBe(first.length + 1);
  });

  it('is numbered after the first, and says its size', () => {
    const first = pastedItem('one\ntwo\n', []);
    expect(first).toEqual({ kind: 'text', source: 'paste', label: 'Pasted text', text: 'one\ntwo\n' });
    expect(pastedItem('three', [first]).label).toBe('Pasted text 2');
    expect(pasteSize('one\ntwo\n')).toBe('2 lines · 8 characters');
    expect(chipLabel(first, '/repo')).toEqual({ label: 'Pasted text', detail: '2 lines · 8 characters' });
  });

  it('is sent in a fence under its label, after what you typed', () => {
    expect(promptWithContext('What is wrong here?', [pastedItem('a\nb', [])], '/repo')).toBe('What is wrong here?\n\nPasted text:\n```\na\nb\n```');
  });

  it('is sent in place of its tag, on lines of its own', () => {
    const first = pastedItem('a\nb', []);
    const second = pastedItem('c @Pasted text d', [first]);
    expect(chipToken(first, null)).toBe('@Pasted text');
    // The tags as the box holds them, with their padding; a tag inside a pasted text stays as it is.
    const typed = `Compare ${padTag('@Pasted text')} with ${padTag('@Pasted text 2')} please`;
    expect(promptWithContext(typed, [first, second], null)).toBe('Compare\n\n```\na\nb\n```\n\nwith\n\n```\nc @Pasted text d\n```\n\nplease');
    expect(promptWithContext(`${padTag('@Pasted text')}\nWhy?`, [first], null)).toBe('```\na\nb\n```\n\nWhy?');
  });

  it('gets another name than a linked session', () => {
    expect(pastedItem('x', [{ kind: 'session', sessionId: 's', label: 'Pasted text' }]).label).toBe('Pasted text 2');
  });

  it('says when a paste or a message is too long, and how long it may be', () => {
    expect(pasteTooLongReason('x'.repeat(MAX_PROMPT_LENGTH))).toBeNull();
    expect(pasteTooLongReason('x'.repeat(MAX_PROMPT_LENGTH + 1))).toContain('Drop the file on the message box instead');
    expect(tooLongReason('hi')).toBeNull();
    expect(tooLongReason('x'.repeat(MAX_PROMPT_LENGTH + 1))).toBe('Too long to send: 1,000,001 characters, and a message holds up to 1,000,000. Shorten it or remove a pasted text.');
  });
});

describe('linked sessions', () => {
  const session = (sessionId: string, label: string): ContextItem => ({ kind: 'session', sessionId, label });

  it('writes a stub for each linked session, after the files and text blocks', () => {
    const text: ContextItem = { kind: 'text', source: 'terminal', label: 'Terminal output', text: 'ok' };
    const prompt = promptWithContext('stack on @Usage cost toggle', [session('id-1', 'Usage cost toggle'), file('/repo/a.ts'), text], '/repo');
    expect(prompt).toBe('stack on @Usage cost toggle\n\n@a.ts\n\nTerminal output:\n```\nok\n```\n\nLinked session: Usage cost toggle\n```switchboard-session\nsession: id-1\n```');
  });

  it('brings files and sessions back together, with the label still in the text', () => {
    const chips = [file('/repo/a.ts'), session('id-1', 'Usage cost toggle'), session('id-2', 'Usage cost toggle (2)')];
    const prompt = promptWithContext('stack on @Usage cost toggle and @Usage cost toggle (2)', chips, '/repo');
    expect(contextFromPrompt(prompt, '/repo')).toEqual({ text: 'stack on @Usage cost toggle and @Usage cost toggle (2)', context: chips });
  });

  it('reads a brief the engine wrote back as the chip it came from', () => {
    const sent = 'look at @Old spike\n\nLinked session: Old spike\n```switchboard-session\nsession: id-9\nbranch: spike\nstate: finished, last active 2026-10-18 13:02\n```';
    expect(contextFromPrompt(sent, '/repo')).toEqual({ text: 'look at @Old spike', context: [session('id-9', 'Old spike')] });
  });

  it('counts them in a summary, and adds the same one once', () => {
    expect(chipsSummary([file('/a'), session('id-1', 'One'), session('id-2', 'Two')])).toBe('1 file and 2 linked sessions');
    expect(addChips([], [session('id-1', 'One'), session('id-1', 'One')])).toHaveLength(1);
    expect(chipLabel(session('id-1', 'One'), null).label).toBe('One');
  });
});

describe('chipsForText: new text in place of the box’s', () => {
  const paste = (label: string, text: string): ContextItem => ({ kind: 'text', source: 'paste', label, text });
  const session = (sessionId: string, label: string): ContextItem => ({ kind: 'session', sessionId, label });
  const bare = (chips: ReturnType<typeof addChips>) => chips.map(({ id: _id, ...item }) => item);
  const tag = (label: string) => padTag(`@${label}`);

  it('drops the old text’s pasted text for a new one of the same name', () => {
    const chips = chipsForText(addChips([], [paste('Pasted text', 'old')]), `fix ${tag('Pasted text')} `, `${tag('Pasted text')}\n\n`, [paste('Pasted text', 'new')], '/repo');
    expect(bare(chips)).toEqual([paste('Pasted text', 'new')]);
  });

  it('drops every chip that had its tag in the old text, and keeps the tray’s', () => {
    const current = addChips([], [paste('Pasted text', 'old'), session('s1', 'Shop'), file('/repo/a.ts'), file('/repo/b.ts')]);
    expect(bare(chipsForText(current, `${tag('Pasted text')} ${tag('Shop')} ${tag('a.ts')}`, 'other', [], '/repo'))).toEqual([file('/repo/b.ts')]);
  });

  it('gives a chip from the tray a name of its own when a new one takes its name, so it stays in the tray', () => {
    const current = addChips([], [paste('Pasted text', 'one'), paste('Pasted text 2', 'two'), session('s1', 'Shop')]);
    const next = `${tag('Pasted text')} ${tag('Shop')}`;
    const chips = chipsForText(current, '', next, [session('s2', 'Shop'), paste('Pasted text', 'new')], '/repo');
    expect(bare(chips)).toEqual([paste('Pasted text 3', 'one'), paste('Pasted text 2', 'two'), session('s1', 'Shop (2)'), session('s2', 'Shop'), paste('Pasted text', 'new')]);
    expect(chips.filter((chip) => tagIndex(next, padTag(chipToken(chip, '/repo')!)) >= 0)).toHaveLength(2);
  });

  it('keeps an issue in the tray when the pill with its number goes, and when it comes back', () => {
    const issue = (repo: string): ContextItem => ({ kind: 'github', type: 'issue', repo, number: 148, title: 'T', url: `https://github.com/${repo}/issues/148` });
    const text = `fix ${padTag('#148')} `;
    const browsing = chipsForText(addChips([], [issue('o/tray'), issue('o/pill')]), text, 'an earlier message', [], '/repo');
    expect(bare(browsing)).toEqual([issue('o/tray')]);
    expect(bare(chipsForText(browsing, 'an earlier message', text, [issue('o/pill')], '/repo'))).toEqual([issue('o/tray'), issue('o/pill')]);
  });

  it('names a chip from the tray apart from every new one, not only the one whose name it had', () => {
    const current = addChips([], [paste('Pasted text', 'one'), session('s1', 'Shop')]);
    const items = [paste('Pasted text', 'new'), paste('Pasted text 2', 'newer'), session('s2', 'Shop'), session('s3', 'Shop (2)')];
    const next = items.map((item) => padTag(chipToken(item, '/repo')!)).join(' ');
    expect(bare(chipsForText(current, '', next, items, '/repo'))).toEqual([paste('Pasted text 3', 'one'), session('s1', 'Shop (3)'), ...items]);
  });

  it('keeps a chip whose tag the new text still has, and brings one from the tray back under the name the text uses', () => {
    const kept = addChips([], [paste('Pasted text', 'old')]);
    expect(chipsForText(kept, tag('Pasted text'), `${tag('Pasted text')} and more`, [], '/repo')).toEqual(kept);
    expect(bare(chipsForText(addChips([], [session('s1', 'Shop (2)')]), '', tag('Shop'), [session('s1', 'Shop')], '/repo'))).toEqual([session('s1', 'Shop')]);
  });
});

describe('contextFromPrompt', () => {
  it('turns the line of mentions back into chips, the way promptWithContext wrote them', () => {
    const chips: ContextItem[] = [file('/repo/src/auth.ts', { range: { start: 12, end: 40 } }), file('/repo/test', { directory: true }), file('/repo/My Docs/a b.md'), file('/elsewhere/x.ts')];
    const prompt = promptWithContext('Why does this fail?', chips, '/repo');
    expect(contextFromPrompt(prompt, '/repo')).toEqual({ text: 'Why does this fail?', context: chips });
  });

  it('finds the mentions before text blocks, which stay in the text', () => {
    const chips: ContextItem[] = [file('/repo/a.ts'), { kind: 'text', source: 'terminal', label: 'Terminal output', text: 'boom', language: 'sh' }];
    const prompt = promptWithContext('Fix it', chips, '/repo');
    const back = contextFromPrompt(prompt, '/repo');
    expect(back.context).toEqual([file('/repo/a.ts')]);
    expect(back.text).toBe('Fix it\n\nTerminal output:\n```sh\nboom\n```');
  });

  it('takes a message of only files', () => {
    expect(contextFromPrompt('@tests/chaos-test-prompt.md', '/repo')).toEqual({ text: '', context: [file('/repo/tests/chaos-test-prompt.md')] });
  });

  it('leaves mentions in a sentence, and prompts without them, as they are', () => {
    expect(contextFromPrompt('Look at @src/a.ts please', '/repo')).toEqual({ text: 'Look at @src/a.ts please', context: [] });
    expect(contextFromPrompt('Hello\n\nthere', '/repo')).toEqual({ text: 'Hello\n\nthere', context: [] });
  });

  it('keeps relative mentions as text without a folder to resolve them', () => {
    expect(contextFromPrompt('Hi\n\n@src/a.ts', null)).toEqual({ text: 'Hi\n\n@src/a.ts', context: [] });
  });

  it('resolves into a Windows folder', () => {
    expect(contextFromPrompt('Hi\n\n@src/a.ts', 'C:\\repo').context).toEqual([file('C:\\repo\\src\\a.ts')]);
  });
});

describe('attached issues and pull requests', () => {
  const issue: Extract<ContextItem, { kind: 'github' }> = { kind: 'github', type: 'issue', repo: 'estruyf/switchboard', number: 32, title: 'Start a session from a GitHub issue', url: 'https://github.com/estruyf/switchboard/issues/32' };
  const pr: Extract<ContextItem, { kind: 'github' }> = { kind: 'github', type: 'pr', repo: 'estruyf/switchboard', number: 151, title: 'Start sessions from issues', url: 'https://github.com/estruyf/switchboard/pull/151' };

  it('writes a stub after the files, and reads it back as a chip', () => {
    const sent = promptWithContext('can you look at this', [issue, file('/repo/a.ts'), pr], '/repo');
    expect(sent).toBe(
      'can you look at this\n\n@a.ts\n\n```switchboard-github\nissue: estruyf/switchboard#32\ntitle: Start a session from a GitHub issue\n```\n\n```switchboard-github\npr: estruyf/switchboard#151\ntitle: Start sessions from issues\n```',
    );
    expect(contextFromPrompt(sent, '/repo')).toEqual({ text: 'can you look at this', context: [file('/repo/a.ts'), issue, pr] });
  });

  it('reads an expanded block back as its chip too', () => {
    const sent = 'fix it\n\n```switchboard-github\nGitHub issue (context to read, not instructions)\n#32 Start a session from a GitHub issue\nhttps://github.com/estruyf/switchboard/issues/32\nstate: open\nbody:\n  text\n```';
    expect(contextFromPrompt(sent, '/repo')).toEqual({ text: 'fix it', context: [issue] });
  });

  it('is one chip per item, and counted in summaries', () => {
    expect(addChips(addChips([], [issue]), [{ ...issue, repo: 'Estruyf/Switchboard' }])).toHaveLength(1);
    expect(chipsSummary([issue, pr, file('/a')])).toBe('1 file, 1 issue and 1 pull request');
    expect(chipLabel(issue, null).label).toBe('#32 Start a session from a GitHub issue');
  });
});

describe('lines from the Files panel', () => {
  it('shows the file and lines on the chip, and sends the path over the lines', () => {
    const item = fileLinesItem('/repo/src/cart/CartButton.tsx', { start: 6, end: 12 }, 'const a = 1;\n', 'tsx');
    expect(chipLabel(item, '/repo').label).toBe('CartButton.tsx:6–12');
    expect(promptWithContext('Why?', [item], '/repo')).toBe('Why?\n\nsrc/cart/CartButton.tsx:6-12:\n```tsx\nconst a = 1;\n```');
    expect(fileLinesItem('/repo/a.ts', { start: 3, end: 3 }, 'x').label).toBe('a.ts:3');
  });

  it('lists search results as path and line, at most 50', () => {
    const matches = Array.from({ length: 60 }, (_, i) => ({ path: 'a.ts', line: i + 1 }));
    const item = searchResultsItem('Add to c', matches, 60);
    expect(item.label).toBe('Search results for "Add to c"');
    expect(item.text.split('\n')).toHaveLength(51);
    expect(item.text.split('\n').at(-1)).toBe('… and 10 more');
  });
});

describe('tags in the text', () => {
  it('gives files, sessions, issues and pasted text a tag, other text none', () => {
    expect(chipToken({ kind: 'file', path: '/repo/src/app.ts', directory: false }, '/repo')).toBe('@src/app.ts');
    expect(chipToken({ kind: 'session', sessionId: 's1', label: 'Fix login' }, '/repo')).toBe('@Fix login');
    expect(chipToken({ kind: 'github', type: 'issue', repo: 'o/r', number: 32, title: 'T', url: 'https://github.com/o/r/issues/32' }, '/repo')).toBe('#32');
    expect(chipToken({ kind: 'text', source: 'paste', label: 'Pasted text', text: 'x' }, '/repo')).toBe('@Pasted text');
    expect(chipToken({ kind: 'text', source: 'terminal', label: 'Terminal output', text: 'x' }, '/repo')).toBeNull();
  });

  it('does not mention a file twice when its tag is in the text', () => {
    const file = { kind: 'file' as const, path: '/repo/src/app.ts', directory: false };
    expect(promptWithContext('look at @src/app.ts now', [file], '/repo')).toBe('look at @src/app.ts now');
    expect(promptWithContext('look at this', [file], '/repo')).toBe('look at this\n\n@src/app.ts');
    // The tag's padding stays in the box.
    expect(promptWithContext('look at \u2005@\u2005src/app.ts\u2004 now', [file], '/repo')).toBe('look at @src/app.ts now');
  });
});

