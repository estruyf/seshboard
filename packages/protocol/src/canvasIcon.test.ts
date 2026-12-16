import { describe, expect, it } from 'vitest';
import { canvasIconUrl, checkCanvasIcon, isCanvasIconName } from './canvasIcon.ts';

const GOOD = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16v16H4z"/><circle cx="12" cy="12" r="2" fill="currentColor"/></svg>';

describe('a canvas\'s icon.svg', () => {
  it('takes a line icon on a 24 grid, without its size so it scales', () => {
    const checked = checkCanvasIcon(`<?xml version="1.0"?>\n<!-- mine -->\n${GOOD}`);
    expect('svg' in checked && checked.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"')).toBe(true);
    expect('svg' in checked && /\s(?:width|height)=/.test(checked.svg.slice(0, checked.svg.indexOf('>')))).toBe(false);
    expect('svg' in checked && checked.svg.includes('<path d="M4 4h16v16H4z"/>')).toBe(true);
  });

  it('adds the namespace a mask needs', () => {
    const checked = checkCanvasIcon('<svg viewBox="0 0 24 24"><path d="M1 1h2"/></svg>');
    expect('svg' in checked && checked.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox')).toBe(true);
  });

  it('says why it refuses one', () => {
    const problem = (source: string) => ('problem' in checkCanvasIcon(source) ? (checkCanvasIcon(source) as { problem: string }).problem : null);
    expect(problem('<svg viewBox="0 0 48 48"><path d="M1 1"/></svg>')).toMatch(/viewBox="0 0 24 24"/);
    expect(problem('<div/>')).toMatch(/not an SVG/);
    expect(problem(`<svg viewBox="0 0 24 24"><path d="${'M1 1 '.repeat(2000)}"/></svg>`)).toMatch(/over 8 KB/);
    expect(problem('<svg viewBox="0 0 24 24"><script>alert(1)</script></svg>')).toMatch(/<script>/);
    expect(problem('<svg viewBox="0 0 24 24"><foreignObject/></svg>')).toMatch(/<foreignObject>/);
    expect(problem('<svg viewBox="0 0 24 24"><text>A</text></svg>')).toMatch(/<text>/);
    expect(problem('<svg viewBox="0 0 24 24"><linearGradient id="g"/></svg>')).toMatch(/<linearGradient>/);
    expect(problem('<svg viewBox="0 0 24 24"><path onclick="x()" d="M1 1"/></svg>')).toMatch(/event handler/);
    expect(problem('<svg viewBox="0 0 24 24"><a href="https://example.com"><path d="M1 1"/></a></svg>')).toMatch(/links outside/);
    expect(problem('<svg viewBox="0 0 24 24"><path style="fill:url(https://x/y)" d="M1 1"/></svg>')).toMatch(/outside the picture/);
    expect(problem('<!DOCTYPE svg [<!ENTITY x "y">]><svg viewBox="0 0 24 24"/>')).toMatch(/DOCTYPE/);
  });

  it('knows the lucide names a canvas can use, and makes a mask URL', () => {
    expect(isCanvasIconName('newspaper')).toBe(true);
    expect(isCanvasIconName('Newspaper')).toBe(false);
    expect(canvasIconUrl('<svg/>')).toBe('url("data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E")');
  });
});
