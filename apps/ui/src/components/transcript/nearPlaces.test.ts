import { describe, expect, it } from 'vitest';
import { MAX_NEAR_FILES } from '@seshboard/protocol/client';
import { nearPlaces } from './nearPlaces.ts';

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
    expect(nearPlaces([bash('cd - && cd && abcd /no && echo hi')]).folders).toEqual([]);
  });

  it('has the folder a search looked in, but no other path', () => {
    expect(nearPlaces([tool('Grep', { pattern: 'x', path: '/repos/api' }), tool('mcp__x__y', { path: '/elsewhere' })])).toEqual({ files: [], folders: ['/repos/api'] });
  });

  it('skips what is no path and keeps to what the engine takes', () => {
    expect(nearPlaces([tool('Read', null), tool('Read', { file_path: 3 }), tool('Read', { file_path: '' }), tool('Read', { file_path: `/${'x'.repeat(1024)}` })])).toEqual({ files: [], folders: [] });
    const many = Array.from({ length: MAX_NEAR_FILES + 5 }, (_, i) => tool('Read', { file_path: `/a/${i}.ts` }));
    const { files } = nearPlaces(many);
    expect(files).toHaveLength(MAX_NEAR_FILES);
    expect(files[0]).toBe(`/a/${many.length - 1}.ts`);
  });
});
