import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LinkedText } from './LinkedText.tsx';

const render = (text: string) => renderToStaticMarkup(createElement(LinkedText, { text }));

describe('LinkedText', () => {
  it('makes the address in a prompt a link that opens outside the app', () => {
    expect(render('Make the review come out green for https://github.com/involv-intranet/intranet/pull/2942.')).toBe(
      'Make the review come out green for <a href="https://github.com/involv-intranet/intranet/pull/2942" target="_blank" rel="noreferrer" class="text-link underline decoration-link/40 underline-offset-2" data-text-link="true">https://github.com/involv-intranet/intranet/pull/2942</a>.',
    );
  });

  it('never turns the text into HTML', () => {
    expect(render('<img src=x onerror=alert(1)> https://a.dev/x"><script>')).toBe(
      '&lt;img src=x onerror=alert(1)&gt; <a href="https://a.dev/x" target="_blank" rel="noreferrer" class="text-link underline decoration-link/40 underline-offset-2" data-text-link="true">https://a.dev/x</a>&quot;&gt;&lt;script&gt;',
    );
  });
});
