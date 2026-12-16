import { describe, expect, it } from 'vitest';
import { BARE_TAG_PROJECTS, MAX_TAG_PROJECTS, taggableProjects } from './projectTags.ts';

const roots = ['/p/seshboard', '/p/website', '/p/demo-time', '/p/frontmatter', '/p/notes', '/p/slides', '/p/site-two'];
const nameOf = (root: string) => root.slice(root.lastIndexOf('/') + 1);
const list = (query: string, current: string | null = null) => taggableProjects({ ordered: roots, query, current, nameOf, home: null });

describe('taggableProjects', () => {
  it('lists the first projects in order for a bare @', () => {
    expect(list('')).toEqual(roots.slice(0, BARE_TAG_PROJECTS));
  });

  it('leaves out the project already picked', () => {
    expect(list('', '/p/seshboard')).toEqual(['/p/website', '/p/demo-time', '/p/frontmatter']);
    expect(list('sesh', '/p/seshboard')).toEqual([]);
  });

  it('matches a word against names, best first', () => {
    expect(list('front')[0]).toBe('/p/frontmatter');
    expect(list('site')).toContain('/p/website');
  });

  it('lists none for a path, which is a file', () => {
    expect(list('src/')).toEqual([]);
    expect(list('README.md')).toEqual([]);
  });

  it('caps a match at the most it shows', () => {
    expect(list('e').length).toBeLessThanOrEqual(MAX_TAG_PROJECTS);
  });
});
