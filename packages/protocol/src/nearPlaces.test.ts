import { describe, expect, it } from 'vitest';
import { MAX_NEAR_FILES, MAX_NEAR_FOLDERS } from './fileRefs.ts';
import { isGuess, nearPlaces } from './nearPlaces.ts';

const tool = (name: string, input: unknown) => ({ kind: 'tool', name, input });
const bash = (command: string) => tool('Bash', { command });

describe('nearPlaces', () => {
  it('has the files of the tools, the latest first and each once', () => {
    const items = [tool('Read', { file_path: '/a/one.ts' }), tool('Edit', { file_path: '/b/two.ts' }), { kind: 'text' }, tool('NotebookEdit', { notebook_path: '/c/three.ipynb' }), tool('Read', { file_path: '/a/one.ts' })];
    expect(nearPlaces(items)).toEqual({ files: ['/a/one.ts', '/c/three.ipynb', '/b/two.ts'], folders: [] });
  });

  it('has the folders commands went to, and the files they name in full', () => {
    expect(nearPlaces([bash("cd /repos/dashboard && sed -i '' 's/a/b/' design/tenants.html && git diff")]).folders).toEqual(['/repos/dashboard']);
    expect(nearPlaces([bash('git -C ../api status; (cd "/My Files/x" && ls) && pushd ~/y\ncd \'/z z\'; cd /One\\ Drive/w')]).folders).toEqual(['../api', '/My Files/x', '~/y', '/z z', '/One Drive/w']);
    expect(nearPlaces([bash('cp /repos/a/x.ts ~/b/y.ts')])).toEqual({ files: ['/repos/a/x.ts', '~/b/y.ts'], folders: [] });
    // Quoted in part: not the part before the quote.
    expect(nearPlaces([bash('cd ~/"My Files" && ls'), bash('cd "/x/y"/z')]).folders).toEqual([]);
    expect(nearPlaces([bash('cd - && cd && abcd /no && echo hi')]).folders).toEqual([]);
  });

  it('has the folder a Codex command ran in, and what it goes to from there', () => {
    expect(nearPlaces([tool('Bash', { command: 'npm test', cwd: '/repos/api' })])).toEqual({ files: [], folders: ['/repos/api'] });
    expect(nearPlaces([tool('Grep', { pattern: 'x', cwd: '/repos/api' })])).toEqual({ files: [], folders: ['/repos/api'] });
    expect(nearPlaces([tool('Bash', { command: 'cd web && ls; cd /abs; cd ~/home', cwd: '/repos' })]).folders).toEqual(['/repos/web', '/abs', '~/home', '/repos']);
  });

  it('has the folder or file a search looked in, but no other path', () => {
    expect(nearPlaces([tool('Grep', { pattern: 'x', path: '/repos/api' }), tool('mcp__x__y', { path: '/elsewhere' })])).toEqual({ files: ['/repos/api'], folders: ['/repos/api'] });
    for (const name of ['Glob', 'LS']) expect(nearPlaces([tool(name, { path: '/repos/api' })]).folders).toEqual(['/repos/api']);
  });

  it('skips what is no path and keeps to what the engine takes', () => {
    expect(nearPlaces([tool('Read', null), tool('Read', { file_path: 3 }), tool('Read', { file_path: '' }), tool('Read', { file_path: `/${'x'.repeat(1024)}` })])).toEqual({ files: [], folders: [] });
    const many = Array.from({ length: MAX_NEAR_FILES + 5 }, (_, i) => tool('Read', { file_path: `/a/${i}.ts` }));
    const { files } = nearPlaces(many);
    expect(files).toHaveLength(MAX_NEAR_FILES);
    expect(files[0]).toBe(`/a/${many.length - 1}.ts`);
    expect(nearPlaces(Array.from({ length: MAX_NEAR_FOLDERS + 5 }, (_, i) => bash(`cd /a/${i}`))).folders).toHaveLength(MAX_NEAR_FOLDERS);
  });
});

describe('isGuess', () => {
  it('is one for a relative path found anywhere but right in the folder', () => {
    expect(isGuess('/repo', 'src/a.ts', '/repo/src/a.ts')).toBe(false);
    expect(isGuess('C:\\repo', 'src/a.ts', 'C:\\repo\\src\\a.ts')).toBe(false);
    expect(isGuess('/repo', 'src/a.ts', '/other/src/a.ts')).toBe(true);
    expect(isGuess('/repo', 'a.ts', '/repo/src/a.ts')).toBe(true);
    expect(isGuess(null, 'a.ts', '/other/a.ts')).toBe(true);
    for (const path of ['/other/a.ts', '~/a.ts', 'C:\\a.ts']) expect(isGuess('/repo', path, '/other/a.ts')).toBe(false);
  });
});
