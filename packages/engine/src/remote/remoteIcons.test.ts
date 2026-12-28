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
    const uses = (count: number, tag = 'use') => `<svg xmlns:s="http://www.w3.org/2000/svg">${`<${tag} href="#a"/>`.repeat(count)}</svg>`;
    expect(kept(svg(uses(8)))).toBe(true);
    expect(kept(svg(uses(9)))).toBe(false);
    expect(kept(svg(uses(9, 's:use')))).toBe(false);
    expect(kept(svg(uses(9), 'utf16le'))).toBe(false);
    expect(kept(svg('<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg>&a;</svg>'))).toBe(false);
  });

  it('takes one sign for an emoji, not a word', () => {
    for (const value of ['🚀', '👩‍💻', '🇧🇪', 'S']) expect(kept(emoji(value))).toBe(true);
    expect(kept(emoji('WWWWWWWW'))).toBe(false);
  });
});
