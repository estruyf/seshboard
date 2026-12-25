import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { remoteContract } from '@seshboard/protocol';
import { canSymlink } from '../util/canSymlink.ts';
import { FileIndex } from './files.ts';
import { readPreview } from './filePreview.ts';
import { writeFileContent } from './fileWrite.ts';
import { grep } from './grep.ts';
import { ignoredAmong, listTree, MAX_FOLDER_ENTRIES, readFolder, TreeListings, walkTree } from './treeListing.ts';

/** Every folder Node listed, so a test can say one was never looked into. */
const readDirs: string[] = [];
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return { ...fs, readdir: (path: string, ...rest: unknown[]) => (readDirs.push(String(path)), (fs.readdir as (...args: unknown[]) => unknown)(path, ...rest)) };
});

const cleanups: string[] = [];
afterEach(() => {
  readDirs.length = 0;
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A folder with `files` (made-up contents), in git with `git`. */
function project(files: Record<string, string>, options: { git?: boolean } = {}): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-tree-')));
  cleanups.push(dir);
  for (const [path, text] of Object.entries(files)) {
    const full = join(dir, ...path.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
  if (options.git) execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

const REPO = {
  '.gitignore': '.env*\nnode_modules/\ndist/\n*.log\n',
  '.env': 'MADE_UP_KEY=not-a-secret\n',
  '.github/ci.yml': '',
  'src/app.ts': 'export const word = 1;\n',
  'src/.env.local': 'MADE_UP_KEY=word\n',
  'node_modules/zod/index.js': '',
  'dist/app.js': '',
  'logs/run.log': '',
  '.DS_Store': '',
  // Nothing ignores this one, and its own .gitignore ignores another.
  'packages/web/coverage/report.html': '',
  'packages/web/.gitignore': 'private/\nlocal.json\n',
  'packages/web/private/notes.md': '',
  'packages/web/local.json': '',
  'packages/web/index.ts': '',
};

describe('the Files panel\'s tree in git', () => {
  it('has the ignored files, and the ignored and heavy folders closed', async () => {
    const dir = project(REPO, { git: true });
    const tree = await listTree(dir);
    expect(tree.files).toEqual(['.github/ci.yml', '.gitignore', 'packages/web/.gitignore', 'packages/web/index.ts', 'src/app.ts']);
    // `logs` holds only ignored files: the folder itself is an ordinary one.
    expect(tree.ignored).toEqual(['.env', 'logs/run.log', 'packages/web/local.json', 'src/.env.local']);
    expect(Object.fromEntries(tree.closed.map((c) => [c.path, c.kind]))).toEqual({ node_modules: 'ignored', dist: 'ignored', 'packages/web/private': 'ignored', 'packages/web/coverage': 'heavy' });
    expect(tree.truncated).toBe(false);
  });

  it('keeps a tracked file out of the ignored ones, in a build folder too', async () => {
    const dir = project({ 'build/make.sh': '', 'build/new.sh': '', 'dist/kept.js': '', 'dist/app.js': '', '.gitignore': 'dist/\n' }, { git: true });
    execFileSync('git', ['add', '-f', 'build/make.sh', 'dist/kept.js'], { cwd: dir });
    const tree = await listTree(dir);
    expect(tree.files).toEqual(['.gitignore', 'build/make.sh', 'build/new.sh', 'dist/kept.js']);
    expect(tree.ignored).toEqual(['dist/app.js']);
    expect(tree.closed).toEqual([]);
  });

  it('never looks into a heavy folder, ignored or not', async () => {
    const dir = project({ '.gitignore': 'node_modules/\n', 'a.ts': '', 'node_modules/p/i.js': '', 'web/.venv/lib/x.py': '' }, { git: true });
    const tree = await listTree(dir);
    expect(readDirs).toEqual([]);
    expect(JSON.stringify(tree)).not.toContain('i.js');
    expect(JSON.stringify(tree)).not.toContain('x.py');
  });

  it('has git visit no folder inside a big node_modules, ignored or not', async () => {
    const dir = project({ '.gitignore': 'node_modules/\n', 'src/a.ts': '', 'web/b.ts': '' }, { git: true });
    for (const heavy of ['node_modules', 'coverage']) for (let i = 0; i < 200; i++) mkdirSync(join(dir, heavy, `p${i}`, 'lib'), { recursive: true });
    for (const heavy of ['node_modules', 'coverage']) for (let i = 0; i < 200; i++) writeFileSync(join(dir, heavy, `p${i}`, 'lib', 'i.js'), '');
    const trace = join(project({}), 'trace.json');
    vi.stubEnv('GIT_TRACE2_EVENT', trace);
    const tree = await listTree(dir).finally(() => vi.unstubAllEnvs());
    expect(tree.closed.map((c) => `${c.path} ${c.kind}`).sort()).toEqual(['coverage heavy', 'node_modules ignored']);
    // git counts the folders it goes into, for each of the two listings of untracked files.
    const visited = readFileSync(trace, 'utf8').split('\n').filter((line) => line.includes('directories-visited')).map((line) => Number((JSON.parse(line) as { value: string }).value));
    expect(visited).toHaveLength(2);
    expect(Math.max(...visited)).toBeLessThanOrEqual(5);
  });

  it('closes a repository inside this one, and lists the first level of a folder that is ignored itself', async () => {
    const dir = project({ '.gitignore': 'out/\n', 'out/a.js': '', 'out/deep/b.js': '', 'inner/c.ts': '' }, { git: true });
    execFileSync('git', ['init', '-q'], { cwd: join(dir, 'inner') });
    expect((await listTree(dir)).closed).toEqual(expect.arrayContaining([{ path: 'inner', kind: 'plain' }]));
    expect(await listTree(join(dir, 'out'))).toEqual({ files: [], ignored: ['a.js'], closed: [{ path: 'deep', kind: 'ignored' }], truncated: false });
  });

  it('shows a link to a dependencies folder as a folder', async () => {
    if (!canSymlink()) return;
    const dir = project({ '.gitignore': 'node_modules\n', 'real/zod/index.js': '' }, { git: true });
    symlinkSync(join(dir, 'real'), join(dir, 'node_modules'));
    expect((await listTree(dir)).closed).toEqual([{ path: 'node_modules', kind: 'ignored' }]);
    expect((await readFolder(dir, 'node_modules')).entries).toEqual([{ name: 'zod', dir: true, kind: 'plain' }]);
  });
});

describe('the Files panel\'s tree outside git', () => {
  it('has the dotfiles, and reads nothing of a heavy folder', async () => {
    const dir = project({ '.env': 'MADE_UP=1', '.vscode/settings.json': '', 'a.ts': '', 'node_modules/p/i.js': '', 'x/.venv/y.py': '', '.git/config': '', 'Thumbs.db': '' });
    const tree = await walkTree(dir);
    expect(tree).toEqual({ files: ['.env', '.vscode/settings.json', 'a.ts'], ignored: [], closed: [{ path: 'node_modules', kind: 'heavy' }, { path: 'x/.venv', kind: 'heavy' }], truncated: false });
    expect(readDirs.map((d) => relative(dir, d).split(sep).join('/')).sort()).toEqual(['', '.vscode', 'x']);
  });

  it('leaves the home folder\'s guarded and dot folders unread until they are opened', async () => {
    const home = project({ 'Library/Caches/x': '', 'Documents/taxes.md': '', '.cargo/bin/x': '', '.zshrc': '', 'code/a.ts': '' });
    const tree = await walkTree(home, { home });
    expect(tree.files).toEqual(['.zshrc', 'code/a.ts']);
    expect(tree.closed.map((c) => `${c.path} ${c.kind}`).sort()).toEqual(['.cargo plain', 'Documents plain', 'Library plain']);
    expect(readDirs.map((d) => relative(home, d)).sort()).toEqual(['', 'code']);
    expect((await readFolder(home, 'Documents')).entries).toEqual([{ name: 'taxes.md', dir: false, kind: 'plain' }]);
  });

  it('keeps them closed when the home folder is a git checkout', async () => {
    const home = project({ 'Documents/taxes.md': '', 'Library/x': '', '.zshrc': '' }, { git: true });
    const tree = await listTree(home, home);
    expect(tree.files).toEqual(['.zshrc']);
    expect(tree.closed.map((c) => `${c.path} ${c.kind}`).sort()).toEqual(['Documents plain', 'Library plain']);
  });

  it('closes the folders it has no time for', async () => {
    const dir = project({ 'a.ts': '', 'deep/b.ts': '' });
    expect(await walkTree(dir, { budgetMs: -1 })).toEqual({ files: ['a.ts'], ignored: [], closed: [{ path: 'deep', kind: 'plain' }], truncated: false });
  });
});

describe('readFolder', () => {
  it('reads one level, and says what git ignores', async () => {
    // A name git would read as pathspec magic; Windows has no colon in a file name.
    const odd = process.platform === 'win32' ? '!odd.txt' : ':odd.txt';
    const dir = project({ '.gitignore': 'secret.txt\n', 'sub/secret.txt': '', [`sub/${odd}`]: '', 'sub/in/deep.ts': '', 'sub/node_modules/p/i.js': '' }, { git: true });
    const { entries, truncated } = await readFolder(dir, 'sub');
    expect(entries.sort((a, b) => (a.name < b.name ? -1 : 1))).toEqual([
      { name: odd, dir: false, kind: 'plain' },
      { name: 'in', dir: true, kind: 'plain' },
      { name: 'node_modules', dir: true, kind: 'heavy' },
      { name: 'secret.txt', dir: false, kind: 'ignored' },
    ]);
    expect(truncated).toBe(false);
    expect(readDirs).toEqual([join(dir, 'sub')]);
  });

  it('refuses a path out of the folder, into .git, or to no folder', async () => {
    const dir = project({ 'a.ts': '' }, { git: true });
    for (const path of ['..', '../x', 'a/../..', '.git', './a', '/etc', 'a//b', 'gone', 'a.ts']) await expect(readFolder(dir, path), path).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('stops at its limit', async () => {
    const dir = project({});
    mkdirSync(join(dir, 'big'));
    for (let i = 0; i <= MAX_FOLDER_ENTRIES; i++) writeFileSync(join(dir, 'big', `${i}`), '');
    const read = await readFolder(dir, 'big');
    expect(read.entries).toHaveLength(MAX_FOLDER_ENTRIES);
    expect(read.truncated).toBe(true);
  });
});

describe('who else reads the project', () => {
  it('keeps ignored files out of mentions, Quick open, links, the plain list and Search', async () => {
    const dir = project(REPO, { git: true });
    const index = new FileIndex();
    await listTree(dir);
    expect(await index.search(dir, '.env', 50)).toEqual([]);
    expect(await index.search(dir, 'zod', 50)).toEqual([]);
    expect(await index.resolve(dir, ['.env.local', 'local.json'])).toEqual([null, null]);
    const listed = ['.DS_Store', '.github/ci.yml', '.gitignore', 'packages/web/.gitignore', 'packages/web/coverage/report.html', 'packages/web/index.ts', 'src/app.ts'];
    expect([...(await index.list(dir))].sort()).toEqual(listed);
    expect((await index.listAll(dir)).files).toEqual(listed.slice(1));
    const found = await grep({ cwd: dir, query: 'word', regex: false, caseSensitive: false, wholeWord: false, include: '', exclude: '', limit: 50, git: true, files: () => index.list(dir) });
    expect(found.matches.map((m) => m.path)).toEqual(['src/app.ts']);
  });

  it('is read by the Files panel only: no agent, companion, sync, backup or canvas asks for it', () => {
    const repo = join(import.meta.dirname, '..', '..', '..', '..');
    const sources = ['packages', 'apps'].flatMap((top) =>
      readdirSync(join(repo, top)).flatMap((name) => {
        const src = join(repo, top, name, 'src');
        if (!existsSync(src)) return [];
        return (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)).map((f) => join(src, f));
      }),
    );
    const using = (pattern: RegExp) => sources.filter((f) => pattern.test(readFileSync(f, 'utf8'))).map((f) => relative(repo, f).split(sep).join('/')).sort();
    expect(sources.length).toBeGreaterThan(500);
    // The requests: declared, answered by the engine, called by the panel.
    expect(using(/['"]files\.(tree|folder)['"]/)).toEqual(['apps/ui/src/components/files/useProjectTree.ts', 'packages/engine/src/engine.ts', 'packages/protocol/src/contract.ts']);
    // The listing: the engine's two handlers.
    expect(using(/from '.*treeListing\.ts'/)).toEqual(['packages/engine/src/engine.ts']);
    const engine = readFileSync(join(repo, 'packages/engine/src/engine.ts'), 'utf8');
    expect(engine.match(/\bfileTrees\b/g)).toHaveLength(2);
    expect(engine.match(/\breadFolder\b/g)).toHaveLength(2);
    // It reads every source file of the app: a busy runner needs more than the usual 5 seconds.
  }, 30_000);

  it('has no request for the tree on a phone or another computer', () => {
    const offered = Object.keys(remoteContract.requests);
    expect(offered).toContain('files.read');
    // `files.list`, `files.search` and `files.grep` go by the plain list, without ignored files (`remoteHub.test.ts`).
    expect(offered.filter((name) => /^files\./.test(name)).sort()).toEqual(['files.grep', 'files.image', 'files.list', 'files.read', 'files.resolve', 'files.search']);
  });

  it('reads and saves an ignored .env as any text file', async () => {
    const dir = project(REPO, { git: true });
    const path = join(dir, '.env');
    const read = await readPreview(path);
    expect(read).toMatchObject({ kind: 'text', content: 'MADE_UP_KEY=not-a-secret\n' });
    const mode = statSync(path).mode;
    await writeFileContent({ path, content: 'MADE_UP_KEY=changed\n', expectedModified: read.modified }, [dir]);
    expect(readFileSync(path, 'utf8')).toBe('MADE_UP_KEY=changed\n');
    expect(statSync(path).mode).toBe(mode);
    expect(readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });
});

describe('TreeListings', () => {
  it('reads once for two windows asking at the same time, and again later', async () => {
    let reads = 0;
    const listings = new TreeListings(async () => (reads++, { files: [], ignored: [], closed: [], truncated: false }));
    await Promise.all([listings.tree('/a'), listings.tree('/a')]);
    expect(reads).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await listings.tree('/a');
    expect(reads).toBe(2);
  });
});

describe('ignoredAmong', () => {
  it('answers nothing outside git', async () => {
    expect(await ignoredAmong(project({ a: '' }), ['a'])).toEqual(new Set());
  });
});
