import { describe, expect, it } from 'vitest';
import { plainIcon } from './plainSvg.ts';

// What an SVG may have is tested where it is used: remote/remoteIcons.test.ts and projects/projects.test.ts.
describe('plainIcon', () => {
  it('reads a hostile 200 KB file at once: it runs in the engine, for every project list', () => {
    const size = 199_000;
    const fill = (text: string) => text.repeat(Math.ceil(size / text.length));
    const texts = {
      xml: fill('<?xml '),
      'xml encoding': `<?xml ${fill('encoding ')}`,
      doctype: fill('<!DOCTYPE '),
      style: fill('<style>'),
      'style and spaces': `<svg><style>${fill(' ')}</svg>`,
      'style and CDATA': `<svg><style>${fill(' <![CDATA[')}</svg>`,
      filter: `<svg ${fill('filter ')}/>`,
      'filter and spaces': `<svg filter${fill(' ')}/>`,
      'filter reference': `<svg ${fill('filter="url(#')}/>`,
      fill: `<svg ${fill('fill ')}/>`,
      'fill and spaces': `<svg fill${fill(' ')}/>`,
    };
    for (const [name, text] of Object.entries(texts)) {
      const start = performance.now();
      plainIcon(`data:image/svg+xml;base64,${Buffer.from(text).toString('base64')}`);
      // A few ms each; the slow patterns took 2 to 17 seconds.
      expect(performance.now() - start, name).toBeLessThan(1_000);
    }
  });
});
