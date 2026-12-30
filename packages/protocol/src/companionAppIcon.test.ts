import { describe, expect, it } from 'vitest';
import { appIconBackground, appIconSvg } from './companionAppIcon.ts';

const look = { name: 'Coach', body: 'robot', color: 'violet' };

describe('the icon of a companion’s app', () => {
  it('fills the square with the face, or with a letter that is escaped', () => {
    expect(appIconSvg(look)).toContain('<rect width="120" height="120"');
    expect(appIconSvg(look)).not.toContain('<text');
    expect(appIconSvg({ ...look, name: '<b', initial: true })).toContain('&#60;</text>');
  });

  it('draws a body or colour from a later version as its letter', () => {
    expect(appIconSvg({ ...look, body: 'from-later' })).toContain('>C</text>');
    expect(appIconBackground({ ...look, color: 'from-later' })).toMatch(/^#[0-9a-f]{6}$/);
  });
});
