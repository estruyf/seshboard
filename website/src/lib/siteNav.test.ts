import { describe, expect, it } from 'vitest';
import { currentOf, sectionOf, siteLinks } from './siteNav.ts';

const link = (label: string) => siteLinks.find((l) => l.label === label)!;

describe('the site bar', () => {
  it('knows which section a page is in', () => {
    expect(sectionOf('')).toBeNull();
    expect(sectionOf('index')).toBeNull();
    expect(sectionOf('404')).toBeNull();
    expect(sectionOf('features')).toBe('features');
    expect(sectionOf('changelog/')).toBe('changelog');
    expect(sectionOf('sessions/sidebar')).toBe('docs');
  });

  it('marks the page itself as page, and the rest of a section as true', () => {
    expect(currentOf(link('Features'), 'features')).toBe('page');
    expect(currentOf(link('Docs'), 'getting-started/install')).toBe('page');
    expect(currentOf(link('Docs'), 'sessions/sidebar')).toBe('true');
    expect(currentOf(link('Docs'), 'changelog')).toBeUndefined();
    expect(currentOf(link('GitHub'), 'sessions/sidebar')).toBeUndefined();
  });
});
