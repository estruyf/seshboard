import { describe, expect, it } from 'vitest';
import { filesActionLabel, filesMenu, filesMenuThere } from './filesMenu.ts';

describe('the Files menu', () => {
  it('adds a file or a folder to the message first', () => {
    expect(filesMenu({ kind: 'file', path: 'src/a.ts' })[0]).toBe('add-file');
    expect(filesMenu({ kind: 'folder', path: 'src' }).slice(0, 2)).toEqual(['add-folder', 'search-folder']);
    // Search in files leaves out what git ignores.
    expect(filesMenu({ kind: 'folder', path: 'dist', unsearched: true })).not.toContain('search-folder');
  });

  it('offers the selected lines in the viewer only when lines are picked', () => {
    const picked = { kind: 'viewer' as const, path: '/r/a.ts', lines: { start: 6, end: 12 } };
    expect(filesMenu(picked).slice(0, 3)).toEqual(['add-lines', 'ask-lines', 'add-file']);
    expect(filesActionLabel('add-lines', picked, 'Finder')).toBe('Add lines 6–12 to message');
    expect(filesActionLabel('ask-lines', picked, 'Finder')).toBe('Ask about lines 6–12');
    expect(filesMenu({ ...picked, lines: null })[0]).toBe('add-file');
  });

  it('copies the link and the selected text in the viewer first', () => {
    const viewer = { kind: 'viewer' as const, path: '/r/a.md', lines: null };
    expect(filesMenu({ ...viewer, copy: true, link: 'https://example.com' }).slice(0, 5)).toEqual(['copy-link', 'copy', 'new-session', 'separator', 'add-file']);
    expect(filesMenu({ ...viewer, copy: true }).slice(0, 3)).toEqual(['copy', 'new-session', 'separator']);
    expect(filesMenu(viewer)).not.toContain('copy');
    // New session from selection only with text selected.
    expect(filesMenu(viewer)).not.toContain('new-session');
    expect(filesActionLabel('new-session', viewer, 'Finder')).toBe('New session from selection');
    expect(filesActionLabel('copy-link', viewer, 'Finder')).toBe('Copy link');
  });

  it('lists the open files and closing the others only with more than one tab', () => {
    expect(filesMenu({ kind: 'tab', path: '/r/a.ts', tabs: 3 })).toEqual(expect.arrayContaining(['add-open-files', 'close-others', 'close-all']));
    expect(filesMenu({ kind: 'tab', path: '/r/a.ts', tabs: 1 })).not.toContain('add-open-files');
    expect(filesActionLabel('reveal', { kind: 'file', path: 'a' }, 'File Explorer')).toBe('Show in File Explorer');
  });

  it('leaves out what needs this computer’s disk for a file on another one, and what needs a message box without one', () => {
    expect(filesMenuThere({ kind: 'folder', path: 'src' }, true)).toEqual(['add-folder', 'search-folder', 'separator', 'copy-relative-path']);
    expect(filesMenuThere({ kind: 'file', path: 'a.ts' }, false)).toEqual(['open', 'open-full', 'separator', 'copy-relative-path']);
    expect(filesMenuThere({ kind: 'tab', path: '/a.ts', tabs: 1 }, false)).toEqual(['close', 'separator', 'copy-relative-path']);
  });
});
