import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { describe, expect, it } from 'vitest';
import { remarkSessionFiles } from './remarkSessionFiles.ts';

const render = (text: string) => renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm, remarkSessionFiles] }, text));

describe('remarkSessionFiles', () => {
  it('marks a path in a sentence, leaving the full stop after it', () => {
    expect(render('Nothing was changed. The list is in /tmp/claude-501/p/s/scratchpad/code-review.md.')).toBe(
      '<p>Nothing was changed. The list is in <span data-session-file="/tmp/claude-501/p/s/scratchpad/code-review.md">/tmp/claude-501/p/s/scratchpad/code-review.md</span>.</p>',
    );
  });

  it('marks inline code that is only a path, not code with more in it', () => {
    expect(render('Open `/a/review.md` or run `cat /a/review.md`.')).toBe('<p>Open <code data-session-file="/a/review.md">/a/review.md</code> or run <code>cat /a/review.md</code>.</p>');
  });

  it('leaves links, code blocks and files that do not open as they are', () => {
    const html = render('[the review](/a/review.md) and /a/report.pdf\n\n```\n/a/review.md\n```');
    expect(html).not.toContain('data-session-file');
  });

  it('marks paths inside emphasis and list items', () => {
    expect(render('- **See /a/b.md**')).toContain('<strong>See <span data-session-file="/a/b.md">/a/b.md</span></strong>');
  });
});

describe('remarkSessionFiles for a computer that says which paths open', () => {
  const asking = (text: string) => renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm, [remarkSessionFiles, { asks: true }]] }, text));
  const marked = (text: string) => [...asking(text).matchAll(/data-session-file="([^"]*)"/g)].map((m) => m[1]);

  it('marks relative paths in inline code, with their line, and files of any kind', () => {
    expect(asking('Klaar: `coach/ride.zwo`.')).toBe('<p>Klaar: <code data-session-file="coach/ride.zwo">coach/ride.zwo</code>.</p>');
    expect(asking('See `src/a.ts:12-14`')).toContain('<code data-session-file="src/a.ts" data-session-file-line="12" data-session-file-end-line="14">src/a.ts:12-14</code>');
    expect(marked('In /a/report.zwo and C:\\work\\a.ts:3')).toEqual(['/a/report.zwo', 'C:\\work\\a.ts']);
  });

  it('marks a link to a file, and leaves web links and code blocks', () => {
    expect(asking('[the plan](docs/plan.md#L4)')).toBe('<p><span data-session-file="docs/plan.md" data-session-file-line="4">the plan</span></p>');
    expect(marked('[docs](https://example.com/a.md) https://example.com/b.md `https://example.com/c.md`\n\n```\nsrc/a.ts\n```')).toEqual([]);
  });
});

