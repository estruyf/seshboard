import { describe, expect, it } from 'vitest';
import { pickedProject, pickerProjects, viewPageKey } from './canvasView.ts';

const added = [
  { root: '/blog', name: 'Blog' },
  { root: '/site', name: 'Site' },
  { root: '/app', name: 'App' },
];

describe('the canvas view\'s project picker', () => {
  it('offers nothing with no project or one', () => {
    expect(pickerProjects('none', added)).toEqual([]);
    expect(pickerProjects([{ folder: '/blog', remote: null }], added)).toEqual([]);
    expect(pickedProject('none', [], undefined)).toBeNull();
    expect(pickedProject([{ folder: '/blog', remote: null }], [], undefined)).toBe('/blog');
  });

  it('offers the canvas\'s projects, with their names, or every project for any', () => {
    expect(pickerProjects([{ folder: '/blog', remote: null }, { folder: '/gone/notes', remote: null }], added)).toEqual([
      { root: '/blog', name: 'Blog' },
      { root: '/gone/notes', name: 'notes' },
    ]);
    expect(pickerProjects(undefined, added)).toEqual(added);
  });

  it('keeps the pick while it is offered, else the first', () => {
    expect(pickedProject(undefined, added, '/site')).toBe('/site');
    expect(pickedProject(undefined, added, '/elsewhere')).toBe('/blog');
    expect(pickedProject(undefined, [], undefined)).toBeNull();
  });

  it('keys the view\'s page apart from a session\'s', () => {
    expect(viewPageKey('~a', '/blog')).not.toBe(viewPageKey('~a', '/site'));
    expect(viewPageKey('~a', null)).toBe('view\n~a\n');
  });
});
