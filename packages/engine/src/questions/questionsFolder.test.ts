import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openCacheDatabase } from '../db/database.ts';
import { createProjectResolver } from '../claude/projectResolver.ts';
import { foldQuestions, moveFolder, QuestionsFolder, suggestedPlace } from './questionsFolder.ts';

const dirs: string[] = [];
const caches: Array<{ close(): void }> = [];
// Windows can't delete a folder while the SQLite file inside it is open: close first.
afterEach(() => {
  caches.splice(0).forEach((c) => c.close());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});

/** A temporary home: never the real `~/.seshboard`. */
function setup() {
  const home = mkdtempSync(join(tmpdir(), 'seshboard-questions-'));
  dirs.push(home);
  const cache = openCacheDatabase(join(home, 'data', 'cache.sqlite'));
  caches.push(cache);
  const questions = new QuestionsFolder(join(home, '.seshboard', 'questions'), join(home, 'data', 'questions'), cache.db);
  return { home, cache, questions };
}

describe('QuestionsFolder', () => {
  const day = new Date(2026, 11, 14, 9);

  it('makes one folder per question, unique, and records it with its session', () => {
    const { questions, home } = setup();
    const a = questions.create('NuPhy lighting', day);
    const b = questions.create('NuPhy lighting', day);
    expect(a).toBe(join(home, '.seshboard', 'questions', '2026-12-14-nuphy-lighting'));
    expect(b).toBe(`${a}-2`);
    // A folder made some other way is never taken over.
    mkdirSync(`${a}-3`);
    expect(questions.create('NuPhy lighting', day)).toBe(`${a}-4`);
    questions.attach(a, 'session-a', 100);
    questions.touch('session-a', 500);
    questions.touch('session-a', 200);
    expect(questions.ofSession('session-a')).toEqual({ path: a, sessionId: 'session-a', createdAt: day.getTime(), lastActivity: 500, hint: null, movedTo: null });
    // The seam for a later cleanup: every folder with its session and last activity.
    expect(questions.list().map((r) => r.path)).toEqual([a, b, `${a}-3`, `${a}-4`]);
  });

  it('knows both folders, and only their roots start a new question', () => {
    const { questions, home } = setup();
    const own = questions.create('x', day);
    expect(questions.contains(own)).toBe(true);
    expect(questions.contains(join(home, 'data', 'questions', 'nuphy-light'))).toBe(true);
    expect(questions.contains(join(home, 'Developer'))).toBe(false);
    expect(questions.isRoot(questions.path)).toBe(true);
    expect(questions.isRoot(`${questions.legacy}/`)).toBe(true);
    expect(questions.isRoot(own)).toBe(false);
  });

  it('files every question under the new folder for the sidebar', () => {
    const { questions, home } = setup();
    const resolver = foldQuestions(createProjectResolver(home), questions);
    expect(resolver.resolve(questions.create('x', day)).root).toBe(questions.path);
    expect(resolver.resolve(questions.legacy).root).toBe(questions.path);
    const elsewhere = join(home, 'Developer', 'app');
    expect(resolver.resolve(elsewhere).root).toBe(elsewhere);
  });

  it('keeps the hint off once dismissed, and notes where a folder moved', () => {
    const { questions } = setup();
    const a = questions.create('a', day);
    questions.dismiss(a);
    expect(questions.ofPath(a)?.hint).toBe('dismissed');
    questions.moved(a, '/elsewhere');
    expect(questions.ofPath(a)).toMatchObject({ hint: 'moved', movedTo: '/elsewhere' });
  });
});

describe('Move', () => {
  it('suggests ~/Developer/<slug>, free', () => {
    const { home } = setup();
    expect(suggestedPlace('/q/2026-12-14-nuphy-lighting', home)).toBe(join(home, 'Developer', 'nuphy-lighting'));
    mkdirSync(join(home, 'Developer', 'nuphy-lighting'), { recursive: true });
    expect(suggestedPlace('/q/2026-12-14-nuphy-lighting', home)).toBe(join(home, 'Developer', 'nuphy-lighting-2'));
  });

  it('renames the folder with what it holds, and never onto something', () => {
    const { questions, home } = setup();
    const from = questions.create('nuphy', new Date());
    writeFileSync(join(from, 'package.json'), '{}');
    const to = join(home, 'Developer', 'nuphy');
    moveFolder(from, to);
    expect(existsSync(from)).toBe(false);
    expect(existsSync(join(to, 'package.json'))).toBe(true);
    const other = questions.create('other', new Date());
    expect(() => moveFolder(other, to)).toThrow(/already/);
    expect(existsSync(other)).toBe(true);
  });
});
