import { describe, expect, it } from 'vitest';
import { findInNotes, indexLine, notePath, noteTitle, readIndex, withIndexLine } from './companionNotes.ts';

describe('companion notes', () => {
  it('keeps paths inside the notes folder, as Markdown', () => {
    expect(notePath('projects/acme-store.md')).toEqual({ path: 'projects/acme-store.md' });
    expect(notePath('notes\\people\\elio.md')).toEqual({ path: 'people/elio.md' });
    for (const bad of ['../secret.md', 'projects/../../x.md', '/etc/passwd.md', 'C:\\x.md', '~/x.md', 'projects/x.txt', '', 'a//b.md', './a.md']) expect(notePath(bad)).toHaveProperty('error');
  });

  it('writes and reads index lines, and puts a changed one in place of the old', () => {
    expect(noteTitle('projects/acme-store.md')).toBe('Acme store');
    const line = indexLine('projects/acme-store.md', 'Acme store', 'branch from dev,\n small PRs');
    expect(line).toBe('- [Acme store](projects/acme-store.md): branch from dev, small PRs');
    let index = "# Nova's notes\n";
    index = withIndexLine(index, 'projects/acme-store.md', line);
    index = withIndexLine(index, 'people/elio.md', indexLine('people/elio.md', 'Elio', 'likes short replies'));
    index = withIndexLine(index, 'projects/acme-store.md', indexLine('projects/acme-store.md', 'Acme store', 'branch from main now'));
    expect(index).toBe("# Nova's notes\n- [Acme store](projects/acme-store.md): branch from main now\n- [Elio](people/elio.md): likes short replies\n");
    expect(readIndex(index)).toEqual([
      { title: 'Acme store', path: 'projects/acme-store.md', summary: 'branch from main now' },
      { title: 'Elio', path: 'people/elio.md', summary: 'likes short replies' },
    ]);
  });

  it('finds a word in every file, with the line', () => {
    const found = findInNotes([{ path: 'a.md', text: 'one\nBranch from DEV\n' }, { path: 'b.md', text: 'dev only' }], 'dev');
    expect(found).toEqual([{ path: 'a.md', line: 2, text: 'Branch from DEV' }, { path: 'b.md', line: 1, text: 'dev only' }]);
    expect(findInNotes([{ path: 'a.md', text: 'x' }], '  ')).toEqual([]);
  });
});
