import { describe, expect, it } from 'vitest';
import { decodeEntities, parseMarkdown, safeHref } from './markdown.ts';

describe('parseMarkdown', () => {
  it('reads headings, emphasis, inline code and lists', () => {
    expect(parseMarkdown('## Done\n\nIt is **fast** and *small*, see `limit.ts`.\n\n- one\n- two')).toEqual([
      { type: 'heading', depth: 2, children: [{ type: 'text', text: 'Done' }] },
      {
        type: 'paragraph',
        children: [
          { type: 'text', text: 'It is ' },
          { type: 'strong', children: [{ type: 'text', text: 'fast' }] },
          { type: 'text', text: ' and ' },
          { type: 'em', children: [{ type: 'text', text: 'small' }] },
          { type: 'text', text: ', see ' },
          { type: 'code', text: 'limit.ts' },
          { type: 'text', text: '.' },
        ],
      },
      { type: 'list', ordered: false, start: 1, items: [[{ type: 'paragraph', children: [{ type: 'text', text: 'one' }] }], [{ type: 'paragraph', children: [{ type: 'text', text: 'two' }] }]] },
    ]);
  });

  it('keeps numbered lists\' first number', () => {
    expect(parseMarkdown('3. three\n4. four')[0]).toMatchObject({ type: 'list', ordered: true, start: 3 });
  });

  it('reads code blocks and tables', () => {
    expect(parseMarkdown('```ts\nconst a = 1 < 2;\n```')).toEqual([{ type: 'code', lang: 'ts', text: 'const a = 1 < 2;' }]);
    expect(parseMarkdown('| a | b |\n|:-|-:|\n| `x` | y |')).toEqual([
      { type: 'table', align: ['left', 'right'], header: [[{ type: 'text', text: 'a' }], [{ type: 'text', text: 'b' }]], rows: [[[{ type: 'code', text: 'x' }], [{ type: 'text', text: 'y' }]]] },
    ]);
  });

  it('makes absolute paths to files that open into file nodes, not inside links or code with more in it', () => {
    expect(parseMarkdown('The list is in /tmp/claude-501/p/s/scratchpad/review.md. See `/a/shot.png`, `cat /a/b.md` and [/a/c.md](https://x.dev).')).toEqual([
      {
        type: 'paragraph',
        children: [
          { type: 'text', text: 'The list is in ' },
          { type: 'file', path: '/tmp/claude-501/p/s/scratchpad/review.md', code: false },
          { type: 'text', text: '. See ' },
          { type: 'file', path: '/a/shot.png', code: true },
          { type: 'text', text: ', ' },
          { type: 'code', text: 'cat /a/b.md' },
          { type: 'text', text: ' and ' },
          { type: 'link', href: 'https://x.dev/', children: [{ type: 'text', text: '/a/c.md' }] },
          { type: 'text', text: '.' },
        ],
      },
    ]);
    expect(parseMarkdown('**In /a/b.md** and /a/report.pdf')[0]).toEqual({
      type: 'paragraph',
      children: [{ type: 'strong', children: [{ type: 'text', text: 'In ' }, { type: 'file', path: '/a/b.md', code: false }] }, { type: 'text', text: ' and /a/report.pdf' }],
    });
  });

  it('takes everything with the shape of a path when the computer says which ones open', () => {
    const asks = (text: string) => parseMarkdown(text, { asks: true });
    expect(asks('Klaar: `coach/ride.zwo`, `src/a.ts:12` in /a/b.zwo:3.')).toEqual([
      {
        type: 'paragraph',
        children: [
          { type: 'text', text: 'Klaar: ' },
          { type: 'file', path: 'coach/ride.zwo', code: true },
          { type: 'text', text: ', ' },
          { type: 'file', path: 'src/a.ts', code: true, text: 'src/a.ts:12' },
          { type: 'text', text: ' in ' },
          { type: 'file', path: '/a/b.zwo', code: false, text: '/a/b.zwo:3' },
          { type: 'text', text: '.' },
        ],
      },
    ]);
    expect(asks('[the plan](docs/plan.md) [site](https://x.dev/a.md) [js](javascript:alert(1)) `npm test`')[0]).toEqual({
      type: 'paragraph',
      children: [
        { type: 'file', path: 'docs/plan.md', code: false, link: [{ type: 'text', text: 'the plan' }] },
        { type: 'text', text: ' ' },
        { type: 'link', href: 'https://x.dev/a.md', children: [{ type: 'text', text: 'site' }] },
        { type: 'text', text: ' ' },
        { type: 'link', href: null, children: [{ type: 'text', text: 'js' }] },
        { type: 'text', text: ' ' },
        { type: 'code', text: 'npm test' },
      ],
    });
    // An older computer isn't asked: a relative path stays the code it was.
    expect(parseMarkdown('`coach/ride.zwo`')).toEqual([{ type: 'paragraph', children: [{ type: 'code', text: 'coach/ride.zwo' }] }]);
  });

  it('keeps raw HTML as text, inline and as a block', () => {
    expect(parseMarkdown('Hi <b>there</b> <script>alert(1)</script>')).toEqual([{ type: 'paragraph', children: [{ type: 'text', text: 'Hi <b>there</b> <script>alert(1)</script>' }] }]);
    expect(parseMarkdown('<div onclick="x()">block</div>')).toEqual([{ type: 'paragraph', children: [{ type: 'text', text: '<div onclick="x()">block</div>' }] }]);
  });

  it('only links to web addresses', () => {
    const links = parseMarkdown('[ok](https://example.com/a) [js](javascript:alert(1)) [file](file:///etc/passwd) [rel](src/a.ts) ![pic](data:image/png;base64,AAAA)')[0];
    const hrefs = (links as { children: Array<{ type: string; href?: string | null }> }).children.filter((c) => c.type === 'link').map((c) => c.href);
    expect(hrefs).toEqual(['https://example.com/a', null, null, null]);
  });

  it('reads entities as the character they stand for', () => {
    expect(parseMarkdown('a &amp; b &lt;c&gt; &#x1F600;')).toEqual([{ type: 'paragraph', children: [{ type: 'text', text: 'a & b <c> 😀' }] }]);
    expect(decodeEntities('&bogus; &#0;')).toBe('&bogus; &#0;');
  });

  it('keeps quotes and rules', () => {
    expect(parseMarkdown('> careful\n\n---')).toEqual([{ type: 'quote', children: [{ type: 'paragraph', children: [{ type: 'text', text: 'careful' }] }] }, { type: 'rule' }]);
  });
});

describe('safeHref', () => {
  it('takes http and https only', () => {
    expect(safeHref('http://localhost:3000/x')).toBe('http://localhost:3000/x');
    expect(safeHref('JAVASCRIPT:alert(1)')).toBeNull();
    expect(safeHref('mailto:me@example.com')).toBeNull();
    expect(safeHref('/relative')).toBeNull();
  });
});
