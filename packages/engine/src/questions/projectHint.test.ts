import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listQuestionFiles, looksLikeProject } from './projectHint.ts';

describe('This looks like a project', () => {
  it('stays quiet for an empty folder and for notes', () => {
    expect(looksLikeProject([])).toBe(false);
    expect(looksLikeProject(['notes.md', 'answer.txt', 'more/ideas.markdown', '.DS_Store', 'a.md', 'b.md', 'c.md'])).toBe(false);
    // One or two other files are still an answer: a downloaded image, a JSON sample.
    expect(looksLikeProject(['sample.json', 'diagram.png'])).toBe(false);
  });

  it('speaks up for a project file, anywhere in the folder', () => {
    expect(looksLikeProject(['package.json'])).toBe(true);
    expect(looksLikeProject(['nuphy-light/package.json'])).toBe(true);
    expect(looksLikeProject(['Cargo.toml'])).toBe(true);
    expect(looksLikeProject(['.git'])).toBe(true);
  });

  it('speaks up for a source file', () => {
    expect(looksLikeProject(['notes.md', 'light.py'])).toBe(true);
    expect(looksLikeProject(['src/index.ts'])).toBe(true);
  });

  it('speaks up for several other files', () => {
    expect(looksLikeProject(['a.json', 'b.yaml', 'c.png'])).toBe(true);
  });
});

describe('listQuestionFiles', () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

  it('lists files a few folders down, a .git folder by name, and never looks into node_modules', () => {
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-hint-'));
    dirs.push(dir);
    writeFileSync(join(dir, 'notes.md'), '');
    mkdirSync(join(dir, 'app', 'node_modules', 'x'), { recursive: true });
    writeFileSync(join(dir, 'app', 'package.json'), '{}');
    writeFileSync(join(dir, 'app', 'node_modules', 'x', 'index.js'), '');
    mkdirSync(join(dir, '.git'));
    expect(listQuestionFiles(dir).sort()).toEqual(['.git', 'app/package.json', 'notes.md']);
    expect(listQuestionFiles(join(dir, 'missing'))).toEqual([]);
  });
});
