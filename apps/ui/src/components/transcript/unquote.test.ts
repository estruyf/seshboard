import { describe, expect, it } from 'vitest';
import { replyHtml } from './richText.tsx';
import { unquoteMarkdown } from './unquote.ts';

/** A reply with a draft in a quote: blank quoted lines, a nested list, bold, inline code and a paragraph under an item. */
const REPLY = [
  'Here is the draft:',
  '',
  '> Hi team,',
  '>',
  '> The release is **ready**. Run `npm test` first.',
  '>',
  '> - Step one',
  '>   - nested a',
  '>   - nested b',
  '> - Step two',
  '>',
  '>   Indented under step two.',
  '>',
  '> Thanks!',
  '',
  'Done.',
].join('\n');

const DRAFT = [
  'Here is the draft:',
  '',
  'Hi team,',
  '',
  'The release is **ready**. Run `npm test` first.',
  '',
  '- Step one',
  '  - nested a',
  '  - nested b',
  '- Step two',
  '',
  '  Indented under step two.',
  '',
  'Thanks!',
  '',
  'Done.',
].join('\n');

describe('unquoteMarkdown', () => {
  it('copies a quote as the text it quotes, with its paragraphs, nesting, bold and code, and the rest as written', () => {
    expect(unquoteMarkdown(REPLY)).toBe(DRAFT);
  });

  it('leaves a reply without a quote, code blocks and tables as written', () => {
    const reply = 'Run this:\n\n```sh\n> echo hi\n$ ls\n```\n\n| a | b |\n| --- | --- |\n| 1 > 0 | x |\n\nA `>` sign, and a > b.';
    expect(unquoteMarkdown(reply)).toBe(reply);
  });

  it('keeps a code block inside a quote, taking off only the quote marker', () => {
    expect(unquoteMarkdown('> ```sh\n> > prompt\n> ```')).toBe('```sh\n> prompt\n```');
  });

  it('keeps a quote inside the quote, and a GitHub alert, quoted', () => {
    expect(unquoteMarkdown('> Outer\n>\n> > inner')).toBe('Outer\n\n> inner');
    const alert = '> [!NOTE]\n> Read this.';
    expect(unquoteMarkdown(alert)).toBe(alert);
  });

  it('keeps a lazy line, and a quote right under a paragraph its own paragraph', () => {
    expect(unquoteMarkdown('> one\ntwo')).toBe('one\ntwo');
    expect(unquoteMarkdown('Intro\n> quote')).toBe('Intro\n\nquote');
  });

  it('unquotes a quote inside a list item, keeping the item', () => {
    expect(unquoteMarkdown('- item\n\n  > quoted\n  > more')).toBe('- item\n\n  quoted\n  more');
  });

  it('gives rich text with the draft and no quote around it', () => {
    const html = replyHtml(unquoteMarkdown(REPLY));
    expect(html).not.toContain('blockquote');
    expect(html).toMatch(/<p>Hi team,<\/p>\s*<p>The release is <strong>ready<\/strong>\. Run <code style="[^"]*monospace">npm test<\/code> first\.<\/p>/);
    expect(html).toMatch(/<li>\s*<p>Step one<\/p>\s*<ul>\s*<li>nested a<\/li>\s*<li>nested b<\/li>\s*<\/ul>\s*<\/li>/);
    expect(html).toMatch(/<li>\s*<p>Step two<\/p>\s*<p>Indented under step two\.<\/p>\s*<\/li>/);
    expect(html).toMatch(/<p>Thanks!<\/p>\s*<p>Done\.<\/p>$/);
  });
});
