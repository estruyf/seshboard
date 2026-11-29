import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CanvasSource, canvasNameOf, settingsIn, settingsOut, syncablePath, type CanvasProjectIds } from './canvasItems.ts';
import { newVersion } from './itemFormat.ts';

const here = (map: Record<string, string>): CanvasProjectIds => ({
  idOf: (folder) => Object.entries(map).find(([, f]) => f === folder)?.[0] ?? null,
  folderOf: (id) => map[id] ?? null,
});

describe('a canvas settings.json as it syncs', () => {
  const mac = here({ 'github.com/me/blog': '/Users/me/code/blog' });
  const pc = here({ 'github.com/me/blog': 'C:\\code\\blog' });

  it('sends projects by id, never by path, and brings them back as this computer\'s folders', () => {
    const local = JSON.stringify({ version: 1, projects: [{ folder: '/Users/me/code/blog', remote: 'github.com/me/blog' }], values: { tag: 'news' } });
    const out = settingsOut(local, mac);
    expect(out).not.toContain('/Users/me');
    expect(JSON.parse(out).projects).toEqual([{ folder: 'seshboard-project:github.com/me/blog', remote: 'github.com/me/blog' }]);
    expect(JSON.parse(settingsIn(out, null, pc)).projects).toEqual([{ folder: 'C:\\code\\blog', remote: 'github.com/me/blog' }]);
  });

  it('reads back to the same text on the other computer, so nothing syncs back and forth', () => {
    const out = settingsOut(JSON.stringify({ projects: [{ folder: '/Users/me/code/blog', remote: 'github.com/me/blog' }] }), mac);
    const written = settingsIn(out, null, pc);
    expect(settingsOut(written, pc)).toBe(out);
  });

  it('uses the remote when the folder is no synced project, and leaves a project that is not here as it came', () => {
    const out = settingsOut(JSON.stringify({ projects: [{ folder: '/Users/me/side', remote: 'github.com/Me/Side' }] }), here({}));
    expect(JSON.parse(out).projects[0].folder).toBe('seshboard-project:github.com/me/side');
    const written = settingsIn(out, null, here({}));
    expect(JSON.parse(written).projects[0].folder).toBe('seshboard-project:github.com/me/side');
    expect(settingsOut(written, here({}))).toBe(out);
  });

  it('keeps this computer\'s folder for a project it has but sync does not know', () => {
    const current = JSON.stringify({ projects: [{ folder: '/Users/me/side', remote: 'github.com/me/side' }, { folder: '/Users/me/scratch', remote: null }] });
    const incoming = JSON.stringify({ projects: [{ folder: 'seshboard-project:github.com/me/side', remote: 'github.com/me/side' }, { folder: 'seshboard-project:', remote: null }], values: { tag: 'new' } });
    expect(JSON.parse(settingsIn(incoming, current, here({}))).projects).toEqual([
      { folder: '/Users/me/side', remote: 'github.com/me/side' },
      { folder: '/Users/me/scratch', remote: null },
    ]);
  });

  it('leaves settings without projects, and text that is not JSON, as they are', () => {
    expect(settingsOut('{"projects":"none"}', mac)).toBe('{"projects":"none"}');
    expect(settingsOut('not json', mac)).toBe('not json');
    expect(settingsIn('not json', null, mac)).toBe('not json');
  });
});

describe('canvas item paths', () => {
  it('takes canvas names and plain paths only', () => {
    expect(canvasNameOf('canvas/blog-posts')).toBe('blog-posts');
    expect(canvasNameOf('canvas/Blog')).toBeNull();
    expect(canvasNameOf('canvas/a/b')).toBeNull();
    expect(syncablePath('web/index.html')).toBe(true);
    expect(syncablePath('../x')).toBe(false);
    expect(syncablePath('.env')).toBe(false);
    expect(syncablePath('node_modules/x/index.js')).toBe(false);
  });
});

describe('your canvases as sync items', () => {
  const setup = () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'canvas-sync-')));
    const folder = join(root, 'canvases');
    const trashed: string[] = [];
    const changed: string[] = [];
    const source = new CanvasSource({
      folder: () => folder,
      projects: here({ 'github.com/me/blog': join(root, 'blog') }),
      trash: async (paths) => {
        trashed.push(...paths);
        for (const p of paths) rmSync(p, { recursive: true, force: true });
      },
      changed: (f) => changed.push(f),
    });
    const write = (rel: string, text: string | Buffer) => {
      const path = join(folder, ...rel.split('/'));
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, text);
    };
    return { root, folder, source, trashed, changed, write, done: () => rmSync(root, { recursive: true, force: true }) };
  };

  it('reads each canvas with its text files, without node_modules, hidden or binary files', async () => {
    const t = setup();
    try {
      t.write('blog/canvas.mjs', 'export {}');
      t.write('blog/web/index.html', '<p>hi</p>');
      t.write('blog/icon.svg', '<svg/>');
      t.write('blog/settings.json', JSON.stringify({ projects: [{ folder: join(t.root, 'blog'), remote: 'github.com/me/blog' }] }));
      t.write('blog/node_modules/js-yaml/index.js', 'x');
      t.write('blog/.env', 'TOKEN=1');
      t.write('blog/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]));
      t.write('no-entry/readme.md', 'not a canvas');
      t.write('Bad Name/canvas.mjs', 'x');
      const read = await t.source.read();
      expect(read.items.map((i) => i.id)).toEqual(['canvas/blog']);
      const files = read.items[0]!.files;
      expect(Object.keys(files).sort()).toEqual(['canvas.mjs', 'icon.svg', 'settings.json', 'web/index.html']);
      expect(files['settings.json']).toContain('seshboard-project:github.com/me/blog');
      expect(files['settings.json']).not.toContain(t.root);
    } finally {
      t.done();
    }
  });

  it('holds a canvas with a token in it, and the whole folder when it is a Git repository', async () => {
    const t = setup();
    try {
      t.write('blog/canvas.mjs', `const key = 'ghp_${'a'.repeat(36)}';`);
      const read = await t.source.read();
      expect(read.items).toEqual([]);
      expect(read.held.map((h) => h.id)).toEqual(['canvas/blog']);
      mkdirSync(join(t.folder, '.git'));
      const again = await t.source.read();
      expect(again.held.map((h) => h.id)).toEqual(['canvas/']);
      expect(t.source.owns('canvas/blog')).toBe(false);
    } finally {
      t.done();
    }
  });

  it('writes a canvas that came in, takes out its files the new version lacks, and keeps node_modules', async () => {
    const t = setup();
    try {
      t.write('blog/canvas.mjs', 'old');
      t.write('blog/lib/gone.mjs', 'gone');
      t.write('blog/node_modules/js-yaml/index.js', 'kept');
      const item = newVersion({ id: 'canvas/blog', files: { 'canvas.mjs': 'new', 'web/index.html': '<p/>', 'settings.json': `${JSON.stringify({ projects: [{ folder: 'seshboard-project:github.com/me/blog', remote: 'github.com/me/blog' }] }, null, 2)}\n` }, updatedAt: Date.now(), deviceId: 'other', label: 'Canvas blog' });
      expect(await t.source.write(item)).toEqual({});
      expect(readFileSync(join(t.folder, 'blog', 'canvas.mjs'), 'utf8')).toBe('new');
      expect(existsSync(join(t.folder, 'blog', 'lib', 'gone.mjs'))).toBe(false);
      expect(t.trashed).toEqual([join(t.folder, 'blog', 'lib', 'gone.mjs')]);
      expect(existsSync(join(t.folder, 'blog', 'node_modules', 'js-yaml', 'index.js'))).toBe(true);
      expect(JSON.parse(readFileSync(join(t.folder, 'blog', 'settings.json'), 'utf8')).projects[0].folder).toBe(join(t.root, 'blog'));
      expect(t.changed).toEqual([t.folder]);
      // What it wrote reads back as the same item: nothing goes back.
      const read = await t.source.read();
      expect(read.items[0]!.files).toEqual(item.files);
    } finally {
      t.done();
    }
  });

  it('takes a canvas deleted elsewhere to the Trash, and waits without a canvases folder', async () => {
    const t = setup();
    try {
      t.write('blog/canvas.mjs', 'x');
      await t.source.remove('canvas/blog');
      expect(t.trashed).toEqual([join(t.folder, 'blog')]);
      rmSync(t.folder, { recursive: true, force: true });
      expect(t.source.owns('canvas/blog')).toBe(false);
      const item = newVersion({ id: 'canvas/blog', files: { 'canvas.mjs': 'x' }, updatedAt: Date.now(), deviceId: 'other', label: 'Canvas blog' });
      expect((await t.source.write(item)).deferred).toBeTruthy();
    } finally {
      t.done();
    }
  });
});
