import { describe, expect, it } from 'vitest';
import { buildTree, openLazyFolders, parentFolders, treeKey, visibleRows, type FolderContents, type TreeExtra } from './fileTree.ts';

const FILES = ['src/cart/CartButton.tsx', 'README.md', 'src/cart/useCart.ts', 'package.json', 'src/i18n/en.json', 'src/App.tsx', 'tests/cart.test.ts'];

describe('the file tree', () => {
  it('puts folders first, then files, by name', () => {
    const root = buildTree(FILES);
    expect(root.children.map((c) => c.name)).toEqual(['src', 'tests', 'package.json', 'README.md']);
    expect(root.children[0]!.children.map((c) => c.name)).toEqual(['cart', 'i18n', 'App.tsx']);
  });

  it('shows what is in the open folders only', () => {
    const root = buildTree(FILES);
    expect(visibleRows(root, new Set()).map((r) => r.path)).toEqual(['src', 'tests', 'package.json', 'README.md']);
    const rows = visibleRows(root, new Set(['src', 'src/cart']));
    expect(rows.map((r) => `${'  '.repeat(r.depth)}${r.name}`)).toEqual(['src', '  cart', '    CartButton.tsx', '    useCart.ts', '  i18n', '  App.tsx', 'tests', 'package.json', 'README.md']);
    expect(rows[0]!.open).toBe(true);
    expect(rows[4]!.open).toBe(false);
  });

  it('filters by path and opens the folders of what matches', () => {
    const rows = visibleRows(buildTree(FILES), new Set(), 'cartbu');
    expect(rows.map((r) => r.path)).toEqual(['src', 'src/cart', 'src/cart/CartButton.tsx']);
    expect(rows.every((r) => !r.dir || r.open)).toBe(true);
    expect(visibleRows(buildTree(FILES), new Set(), 'nothing-like-this')).toEqual([]);
  });

  it('closes a folder by hand while filtering', () => {
    const rows = visibleRows(buildTree(FILES), new Set(), 'cartbu', undefined, new Set(['src/cart']));
    expect(rows.map((r) => [r.path, r.open])).toEqual([['src', true], ['src/cart', false]]);
  });

  it('names the folders a path is in', () => {
    expect(parentFolders('a/b/c.ts')).toEqual(['a', 'a/b']);
    expect(parentFolders('c.ts')).toEqual([]);
  });

  it('moves, opens and closes with the keys of the tree pattern', () => {
    const rows = visibleRows(buildTree(FILES), new Set(['src']));
    expect(treeKey('ArrowDown', rows, 0)).toEqual({ kind: 'move', index: 1 });
    expect(treeKey('ArrowRight', rows, 1)).toEqual({ kind: 'toggle', path: 'src/cart', open: true });
    expect(treeKey('ArrowRight', rows, 0)).toEqual({ kind: 'move', index: 1 });
    expect(treeKey('ArrowLeft', rows, 0)).toEqual({ kind: 'toggle', path: 'src', open: false });
    expect(treeKey('ArrowLeft', rows, 3)).toEqual({ kind: 'move', index: 0 });
    expect(treeKey('Enter', rows, 3)).toEqual({ kind: 'open', path: 'src/App.tsx' });
  });
});

describe('the file tree with ignored files', () => {
  const extra = (contents: FolderContents = new Map()): TreeExtra => ({
    ignored: ['.env', 'src/.env.local'],
    closed: [{ path: 'node_modules', kind: 'ignored' }, { path: 'coverage', kind: 'heavy' }, { path: 'vendor/lib', kind: 'plain' }],
    contents,
  });
  const folder = (entries: Array<[name: string, dir: boolean]>) => ({ entries: entries.map(([name, dir]) => ({ name, dir, kind: 'plain' as const })), truncated: false });

  it('dims ignored files and closed folders, among the others', () => {
    const rows = visibleRows(buildTree(FILES, extra()), new Set(['src', 'vendor']));
    expect(rows.filter((r) => r.dim).map((r) => [r.path, r.dim])).toEqual([['coverage', 'heavy'], ['node_modules', 'ignored'], ['src/.env.local', 'ignored'], ['.env', 'ignored']]);
    expect(rows.find((r) => r.path === 'vendor/lib')).toMatchObject({ dir: true, open: false, lazy: { state: 'unread' } });
    expect(rows.find((r) => r.path === 'vendor/lib')!.dim).toBeUndefined();
  });

  it('reads only the closed folders that are open and on screen', () => {
    const root = buildTree(FILES, extra());
    expect(openLazyFolders(root, new Set())).toEqual([]);
    // Open inside a folder that is closed: not on screen, so not read.
    expect(openLazyFolders(root, new Set(['src', 'vendor/lib']))).toEqual([]);
    expect(openLazyFolders(root, new Set(['src', 'node_modules'])).map((n) => n.path)).toEqual(['node_modules']);
  });

  it('shows one level of an opened folder, all of it ignored, with its folders closed', () => {
    const root = buildTree(FILES, extra(new Map([['node_modules', folder([['zod', true], ['.package-lock.json', false]])]])));
    const rows = visibleRows(root, new Set(['node_modules'])).filter((r) => r.path.startsWith('node_modules'));
    expect(rows.map((r) => [r.path, r.depth, r.dim, r.lazy?.state])).toEqual([
      ['node_modules', 0, 'ignored', 'read'],
      ['node_modules/zod', 1, 'ignored', 'unread'],
      ['node_modules/.package-lock.json', 1, 'ignored', undefined],
    ]);
    expect(openLazyFolders(root, new Set(['node_modules', 'node_modules/zod'])).map((n) => n.lazy!.state)).toEqual(['read', 'unread']);
  });

  it('says a folder is being read, or why it could not be', () => {
    const contents: FolderContents = new Map<string, 'loading' | { failed: string }>([['node_modules', 'loading'], ['coverage', { failed: 'No access' }]]);
    const rows = visibleRows(buildTree([], extra(contents)), new Set());
    expect(rows.filter((r) => r.lazy).map((r) => [r.path, r.lazy!.state])).toEqual([['coverage', 'failed'], ['node_modules', 'loading']]);
  });

  it('finds an ignored file with the filter', () => {
    expect(visibleRows(buildTree(FILES, extra()), new Set(), 'env').map((r) => r.path)).toEqual(['src', 'src/.env.local', '.env']);
  });
});
