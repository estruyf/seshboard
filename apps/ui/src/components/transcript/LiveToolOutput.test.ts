import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LiveOutputView } from './LiveToolOutput.tsx';

describe('LiveOutputView', () => {
  it('wraps a long token and keeps the block to its lines, however long they wrap', () => {
    const html = renderToStaticMarkup(createElement(LiveOutputView, { output: { kind: 'output', text: `${'x'.repeat(500)}\nb\nc\nd\ne\n` }, lines: 4 }));
    expect(html).toContain('[overflow-wrap:anywhere]');
    expect(html).toContain('max-height:calc(6.5em + 0.75rem)');
    expect(html).toContain('justify-end');
    expect(html).toContain('>b\nc\nd\ne</span>');
  });
});
