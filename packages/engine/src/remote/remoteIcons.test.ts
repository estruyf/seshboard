import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readIcons } from './remoteIcons.ts';

const ID = 'a'.repeat(16);
const image = (dataUrl: string) => ({ id: ID, hash: 'h', icon: { kind: 'image', dataUrl } });
const svg = (text: string, encoding: 'utf8' | 'utf16le' = 'utf8') => image(`data:image/svg+xml;base64,${Buffer.from(text, encoding).toString('base64')}`);
const emoji = (value: string) => ({ id: ID, hash: 'h', icon: { kind: 'emoji', value } });
const kept = (item: unknown) => readIcons({ icons: [item], more: false })!.icons.length === 1;

describe('project icons from another computer', () => {
  it('keeps what it can show, and names what it can’t so it isn’t sent again', () => {
    const good = { ...emoji('🚀'), id: 'b'.repeat(16) };
    const gone = { id: 'c'.repeat(16), hash: '', icon: null };
    const newer = { id: ID, hash: 'h', icon: { kind: 'symbol', name: 'bolt' } };
    expect(readIcons({ icons: [newer, 'nonsense', { ...good, id: '../x' }, good, gone], more: true })).toEqual({ icons: [good, gone], refused: [{ id: ID, hash: 'h' }], more: true });
    expect(readIcons({ icons: 'none', more: false })).toBeNull();
  });

  it('takes only an image in the answer itself', () => {
    expect(kept(image('data:image/png;base64,QUJD'))).toBe(true);
    for (const dataUrl of ['https://evil.example/pixel.png', 'data:text/html;base64,QUJD', 'data:image/png;base64,QUJD" onerror="x', 'data:image/png,QUJD']) expect(kept(image(dataUrl))).toBe(false);
  });

  it('leaves out an SVG built to grow while it is drawn', () => {
    const ns = 'xmlns="http://www.w3.org/2000/svg"';
    const uses = (count: number, tag = 'use') => `<svg ${ns} xmlns:s="http://www.w3.org/2000/svg">${`<${tag} href="#a"/>`.repeat(count)}</svg>`;
    const refs = (element: string, attribute: string, count: number) => `<svg ${ns}><${element} id="a"/>${`<g ${attribute}/>`.repeat(count)}</svg>`;
    expect(kept(svg(uses(8)))).toBe(true);
    expect(kept(svg(refs('mask', 'mask="url(#a)"', 8)))).toBe(true);
    const heavy = {
      use: uses(9),
      prefix: uses(9, 's:use'),
      'a prefix with a byte that reads as a space': uses(9, 'à:use'),
      mask: refs('mask', 'mask="url(#a)"', 9),
      clipPath: refs('clipPath', 'clip-path="url(#a)"', 9),
      'a variable': refs('mask', 'style="mask:var(--a)"', 9),
      'inherited': refs('mask', 'mask="inherit"', 9),
      'a style sheet': `<svg ${ns}><style>g{mask:url(#a)}</style><mask id="a"/></svg>`,
      marker: `<svg ${ns}><marker id="a"/><path marker-mid="url(#a)"/></svg>`,
      'an SVG inside': `<svg ${ns}><image href="data:image/svg+xml;base64,QUJD"/></svg>`,
      'an SVG as a background': `<svg ${ns}><g style="mask:url(data:image/svg+xml;base64,QUJD)"/></svg>`,
      'an escape': `<svg ${ns}><g style="mask:\\75 rl(#a)"/></svg>`,
      'a character by number': `<svg ${ns}><g style="mask:&#117;rl(#a)"/></svg>`,
      entity: '<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg>&a;</svg>',
      'a default from the document type': `<!DOCTYPE svg [<!ATTLIST g mask CDATA "url(#a)">]><svg ${ns}><mask id="a"/></svg>`,
      'a document type that hides its brackets': `<!DOCTYPE svg SYSTEM ">" [<!ATTLIST g mask CDATA "url(#a)">]><svg ${ns}/>`,
      pattern: `<svg ${ns}><pattern id="a"/><g fill="url(#a)"/></svg>`,
      filter: `<svg ${ns}><filter id="a"><feBlend in="b" in2="b" result="b"/></filter></svg>`,
      'a chain of shadows': `<svg ${ns}><filter id="a">${'<feDropShadow/>'.repeat(5)}</filter></svg>`,
      'a filter in a style sheet': `<svg ${ns}><style>g{filter/**/:drop-shadow(0 0 1px red)}</style></svg>`,
      'a word cut in two by a comment': `<svg ${ns}><style>g{fil<!-- -->ter:drop-shadow(0 0 1px red)}</style></svg>`,
      'a gradient’s name for a mask': `<svg ${ns}><style>g{--fill:url(#a);mask:var(--fill)}</style></svg>`,
      'a filter without an element': `<svg ${ns}><g filter="drop-shadow(0 0 1px red)"/></svg>`,
      animation: `<svg ${ns}><path><set attributeName="x" begin="a.end"/></path></svg>`,
      'tiny dashes': `<svg ${ns}><path stroke-dasharray=".00001"/></svg>`,
      'a prefix that ends as a tag does': `<svg ${ns}><g\u1680:set/></svg>`,
      'a style sheet of its own': '<?xml-stylesheet href="#a"?><svg/>',
      encoding: '<?xml version="1.0" encoding="ISO-2022-JP"?><svg/>',
    };
    for (const [name, text] of Object.entries(heavy)) expect(kept(svg(text)), name).toBe(false);
    expect(kept(svg('<svg/>', 'utf16le'))).toBe(false);
  });

  it('keeps an ordinary SVG: gradients, a cut-out, a style sheet', () => {
    const gradients = Array.from({ length: 20 }, (_, i) => `<linearGradient id="g${i}"/><path fill="url(#g${i})"/>`).join('');
    expect(kept(svg(`<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><!-- An icon --><svg><style><![CDATA[.a{fill:url(#g0)}]]></style>${gradients}</svg>`))).toBe(true);
    expect(kept(svg('<svg><title>Café</title><g clip-path="url(#c)"><path fill="url(#g)"/></g><defs><clipPath id="c"><rect/></clipPath></defs></svg>'))).toBe(true);
  });

  it('keeps Seshboard’s own icon, with its shadows and gradients', () => {
    expect(kept(svg(readFileSync(new URL('../../../../apps/remote/public/favicon.svg', import.meta.url), 'utf8')))).toBe(true);
  });

  it('takes one sign for an emoji, not a word', () => {
    for (const value of ['🚀', '👩‍💻', '🇧🇪', '❤', '1️⃣']) expect(kept(emoji(value))).toBe(true);
    for (const value of ['WWWWWWWW', '🚀🚀', '﷽', '\n']) expect(kept(emoji(value))).toBe(false);
  });
});
