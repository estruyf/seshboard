import { describe, expect, it } from 'vitest';
import { promptWithContext } from '../composer/contextItems.ts';
import { padTag } from '../composer/tags.ts';
import { remoteSelectionPrompt, selectionStart, withDraft, type SelectionFacts } from './fromSelection.ts';

const facts = (over: Partial<SelectionFacts> = {}): SelectionFacts => ({ title: 'opencode 1.4 release notes', projectRoot: '/work/shop', cwd: '/work/shop', question: false, companion: null, ...over });
const reply = 'opencode 1.4 adds plugins.\nThey load from `~/.opencode`.';

describe('New session from selection', () => {
  it('quotes a conversation as Quote does, says where it came from as a link, and leaves an empty line to type on', () => {
    const start = selectionStart(reply, { kind: 'session', sessionId: 's1' }, facts())!;
    expect(start.prompt).toBe(`> opencode 1.4 adds plugins.\n> They load from \`~/.opencode\`.\n\nFrom ${padTag('@opencode 1.4 release notes')}\n\n`);
    // The link is session linking's chip: Claude gets the session's brief, and its tag shows as a pill.
    expect(start.context).toEqual([{ kind: 'session', sessionId: 's1', label: 'opencode 1.4 release notes' }]);
    expect(start.parent).toEqual({ sessionId: 's1', label: 'opencode 1.4 release notes' });
    expect(start.long).toBe(false);
    // As sent: the tag's padding gone, the session's stub after what you wrote.
    const sent = promptWithContext(`${start.prompt}Check whether we need this.`, start.context, '/work/shop');
    expect(sent).toMatch(/^> opencode 1\.4 adds plugins\.\n> They load from `~\/\.opencode`\.\n\nFrom @opencode 1\.4 release notes\n\nCheck whether we need this\./);
  });

  it('starts in the session’s project, the main checkout, not its worktree', () => {
    const start = selectionStart(reply, { kind: 'session', sessionId: 's1' }, facts({ projectRoot: '/work/shop', cwd: '/work/shop/.claude/worktrees/brave-fox' }))!;
    expect(start.root).toBe('/work/shop');
  });

  it('has no project for a quick question, so the picker opens, and the new session goes under nothing', () => {
    const start = selectionStart(reply, { kind: 'session', sessionId: 'q1' }, facts({ question: true, projectRoot: '/home/me/.seshboard/questions/q1' }))!;
    expect(start.root).toBeNull();
    expect(start.parent).toBeNull();
    // Still linked: the link says where the text came from.
    expect(start.context).toEqual([expect.objectContaining({ kind: 'session', sessionId: 'q1' })]);
  });

  it('names a companion’s chat instead of linking it, and asks for a project', () => {
    const start = selectionStart(reply, { kind: 'session', sessionId: 'c1' }, facts({ companion: 'Nova', projectRoot: '/home/me/.seshboard/companions/nova' }))!;
    expect(start.root).toBeNull();
    expect(start.context).toEqual([]);
    expect(start.parent).toBeNull();
    expect(start.prompt).toBe(`> opencode 1.4 adds plugins.\n> They load from \`~/.opencode\`.\n\nFrom your chat with Nova\n\n`);
  });

  it('fences a file’s lines with its language, and names its path and lines', () => {
    const start = selectionStart('const a = 1;\nconst b = 2;\n', { kind: 'file', sessionId: 's1', path: '/work/shop/src/app.ts', lines: { start: 12, end: 13 } }, facts({ language: 'ts' }))!;
    expect(start.prompt).toBe('```ts\nconst a = 1;\nconst b = 2;\n```\n\nFrom `src/app.ts`, lines 12-13\n\n');
    expect(start.root).toBe('/work/shop');
    expect(start.context).toEqual([]);
    expect(start.parent).toBeNull();
    expect(selectionStart('x', { kind: 'file', sessionId: 's1', path: '/work/shop/README.md', lines: { start: 4, end: 4 } }, facts())!.prompt).toContain('From `README.md`, line 4');
    expect(selectionStart('x', { kind: 'file', sessionId: 's1', path: '/elsewhere/notes.md', lines: null }, facts())!.prompt).toContain('From `/elsewhere/notes.md`\n');
  });

  it('fences the terminal’s text, longer fences around backticks', () => {
    const start = selectionStart('$ npm test\n``` failed', { kind: 'terminal', sessionId: 's1' }, facts())!;
    expect(start.prompt).toBe('````\n$ npm test\n``` failed\n````\n\nFrom the terminal\n\n');
    expect(start.root).toBe('/work/shop');
  });

  it('puts a long selection in a Pasted text card in the quote’s place, as the box does with a long paste', () => {
    const long = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the release notes.`).join('\n');
    const start = selectionStart(long, { kind: 'session', sessionId: 's1' }, facts())!;
    expect(start.long).toBe(true);
    expect(start.prompt).toBe(`${padTag('@Pasted text')}\n\nFrom ${padTag('@opencode 1.4 release notes')}\n\n`);
    expect(start.context[1]).toEqual({ kind: 'text', source: 'paste', label: 'Pasted text', text: long });
    // Nothing is cut: the whole text goes with the message, where its tag stands.
    const sent = promptWithContext(start.prompt, start.context, '/work/shop');
    expect(sent).toContain('Line 1 of the release notes.');
    expect(sent).toContain('Line 40 of the release notes.');
  });

  it('gives nothing for a selection of only spaces', () => {
    expect(selectionStart('  \n ', { kind: 'session', sessionId: 's1' }, facts())).toBeNull();
  });
});

describe('New session from selection on another computer', () => {
  it('quotes the text and names the session, with no chips', () => {
    expect(remoteSelectionPrompt('One.\n\nTwo.', 'Fix the build')).toBe('> One.\n>\n> Two.\n\nFrom the session “Fix the build”\n\n');
    expect(remoteSelectionPrompt('  ', 'Fix the build')).toBeNull();
  });

  it('goes after what the box already holds', () => {
    expect(withDraft('', 'quote')).toBe('quote');
    expect(withDraft('Earlier idea\n', 'quote')).toBe('Earlier idea\n\nquote');
  });
});
