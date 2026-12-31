import { describe, expect, it } from 'vitest';
import { chosenProjects, sameProjects } from './chosenProjects.ts';

const known = [
  { root: '/code/web', name: 'web', exists: true },
  { root: '/code/api', name: 'api', exists: true },
  { root: '/work/api', name: 'api', exists: true },
  { root: '/old/tools', name: 'Tools', exists: false },
];

describe('chosenProjects', () => {
  it('names each one, by name', () => {
    expect(chosenProjects(['/code/web', '/code/api'], known).map((r) => [r.name, r.gone, r.folder])).toEqual([['api', null, null], ['web', null, null]]);
  });
  it('puts the ones that are gone first and says why', () => {
    expect(chosenProjects(['/code/web', '/gone/thing', '/old/tools'], known).map((r) => [r.name, r.gone])).toEqual([['thing', 'No longer in Seshboard'], ['Tools', 'Its folder is gone'], ['web', null]]);
  });
  it('says nothing is gone while the projects load', () => {
    expect(chosenProjects(['/code/web'], null)).toEqual([{ root: '/code/web', name: 'web', gone: null, folder: null }]);
  });
  it('tells two of the same name apart by their folder, on Windows too', () => {
    expect(chosenProjects(['/code/api', '/work/api'], known).map((r) => r.folder)).toEqual(['code', 'work']);
    expect(chosenProjects(['C:\\a\\api', 'C:\\b\\api\\'], null).map((r) => r.folder)).toEqual(['a', 'b']);
  });
});

describe('sameProjects', () => {
  it('ignores the order', () => {
    expect(sameProjects(['/a', '/b'], ['/b', '/a'])).toBe(true);
    expect(sameProjects(['/a'], ['/a', '/b'])).toBe(false);
    expect(sameProjects([], [])).toBe(true);
  });
});
