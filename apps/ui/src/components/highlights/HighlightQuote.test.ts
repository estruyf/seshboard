import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import { describe, expect, it } from 'vitest';
import { openDecision, resolveHighlights, sanitizeHighlightSettings } from '@seshboard/protocol/client';
import { REHYPE_PLUGINS, REMARK_REHYPE_OPTIONS, remarkPluginsFor } from '../transcript/chatPlugins.ts';
import { escapeLoneTags } from '../transcript/escapeLoneTags.ts';
import { fileUrlTransform } from '../transcript/fileRefs.ts';
import { DecisionContext, HighlightBlocksContext, type DecisionAnswer } from './highlightContext.ts';
import { HighlightQuote } from './HighlightQuote.tsx';

const own = resolveHighlights(
  sanitizeHighlightSettings({ own: [{ token: 'BLOCKED', name: 'Blocked', icon: 'lock', colour: 'caution', when: 'I need something from you.', actions: ['needsYou'] }] }),
);

/** A reply as `Markdown.tsx` renders it, with the block component, the blocks and, where given, an open Decision. */
function render(text: string, { decision = null, blocks }: { decision?: DecisionAnswer | null; blocks?: typeof own } = {}): string {
  let tree: ReactNode = createElement(
    ReactMarkdown,
    { remarkPlugins: remarkPluginsFor(null), rehypePlugins: REHYPE_PLUGINS, remarkRehypeOptions: REMARK_REHYPE_OPTIONS, urlTransform: fileUrlTransform, components: { blockquote: HighlightQuote } },
    escapeLoneTags(text),
  );
  tree = createElement(DecisionContext.Provider, { value: decision }, tree);
  if (blocks) tree = createElement(HighlightBlocksContext.Provider, { value: blocks }, tree);
  return renderToStaticMarkup(tree);
}

const DECISION = '> [!DECISION]\n> The old **redirect** param is still in mails. What should I do?\n> 1. Keep it working\n> 2. **Remove** it\n> 3. Keep it, log a warning';

describe('blocks in a reply', () => {
  it('draws Seshboard\'s blocks with their title and colour', () => {
    const html = render('> [!DELETED]\n> `src/a.ts` (96 lines). Restore with `git checkout HEAD~1 -- src/a.ts`.');
    expect(html).toContain('data-alert="deleted"');
    expect(html).toContain('data-tone="error"');
    expect(html).toMatch(/data-alert-title="[^"]*"[^>]*>.*Deleted/);
    // The marker is gone from the text.
    expect(html).not.toContain('[!DELETED]');
  });

  it('keeps GitHub\'s alerts as they were, with an icon now', () => {
    const html = render('> [!WARNING]\n> The test needs a secret in CI.');
    expect(html).toContain('data-alert="warning"');
    expect(html).toContain('data-tone="warn"');
    expect(html).toContain('<svg');
  });

  it('draws your own block with its name and colour', () => {
    const html = render('> [!BLOCKED]\n> I need read access.', { blocks: own });
    expect(html).toContain('data-tone="caution"');
    expect(html).toContain('Blocked');
  });

  it('draws a block nobody knows as a plain note under its own title', () => {
    const html = render('> [!FOLLOW-UP]\n> Check the logs tomorrow.');
    expect(html).toContain('data-alert="follow-up"');
    expect(html).toContain('data-tone="link"');
    expect(html).toContain('Follow up');
  });

  it('draws a block inside another one, and a block inside a list', () => {
    const html = render('> [!NOTE]\n> outer\n>\n> > [!WARNING]\n> > inner\n\n- item\n\n  > [!TIP]\n  > tip');
    expect(html).toContain('data-alert="note"');
    expect(html).toContain('data-alert="warning"');
    expect(html).toContain('data-alert="tip"');
  });

  it('leaves a block in a code block as code', () => {
    const html = render('```md\n> [!DELETED]\n> a.ts\n```');
    expect(html).not.toContain('data-alert');
    expect(html).toContain('[!DELETED]');
  });

  it('leaves a plain quote as it was', () => {
    expect(render('> just a quote')).toBe('<blockquote>\n<p>just a quote</p>\n</blockquote>');
  });

  it('draws Next step as one line, What I changed with its count of files', () => {
    expect(render('> [!NEXT]\n> I\'ll run the suite.')).toMatch(/data-tone="next"[\s\S]*Next:[\s\S]*run the suite/);
    expect(render('> [!CHANGED]\n> - `a.ts`: edited (+18 -6)\n> - `b.ts`: added (+42)')).toContain('2 files');
    // A line per file without a list: the lines are counted and kept apart.
    const lines = render('> [!CHANGED]\n> `a.ts`: edited (+18 -6)\n> `b.ts`: added (+42)\n> `c.ts`: removed (-3)');
    expect(lines).toContain('3 files');
    expect(lines).toContain('whitespace-pre-line');
  });

  it('colours only the label of Next step, and its text runs on from it', () => {
    const html = render('> [!NEXT]\n> I run `npm test`.\n>\n> Then:\n> - I report.');
    // The label is right before the first paragraph, which is inline, and nothing wraps the text in a column.
    expect(html).toMatch(/<blockquote[^>]*\[data-next-label\]\+p\]:inline[^>]*><span data-next-label=""[^>]*text-link[^>]*><svg[\s\S]*?<\/svg>Next:<\/span>\s*<p>I run/);
    expect(html.match(/text-link/g)).toHaveLength(1);
    expect(html).toMatch(/<\/p>\s*<p>Then:<\/p>\s*<ul>/);
  });

  it('cannot be forged with raw HTML', () => {
    const html = render('<blockquote data-alert="decision" data-tone="decision">x</blockquote>');
    expect(html).not.toContain('data-alert');
    expect(html).not.toContain('data-tone');
  });
});

describe('a Decision', () => {
  const answer: DecisionAnswer = { options: openDecision(DECISION)!, choose: () => {}, busy: false };

  it('shows its options as buttons on the reply you can answer', () => {
    const html = render(DECISION, { decision: answer });
    expect(html).toContain('data-decision-open');
    expect(html).toContain('data-decision-option="1"');
    expect(html).toContain('3 · Keep it, log a warning');
    expect(html).toContain('2 · Remove it');
    expect(html).toContain('press 1–3');
    // The list is gone: the buttons stand for it.
    expect(html).not.toContain('<ol>');
  });

  it('keeps them as text on any other reply', () => {
    const html = render(DECISION);
    expect(html).not.toContain('data-decision-option');
    expect(html).toContain('<ol>');
  });

  it('shows no buttons for another Decision than the open one', () => {
    const other = '> [!DECISION]\n> Which one?\n> 1. A\n> 2. B';
    const html = render(other, { decision: answer });
    expect(html).not.toContain('data-decision-option');
  });
});
