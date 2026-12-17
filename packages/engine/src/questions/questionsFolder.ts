import { existsSync, mkdirSync, renameSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { basename, dirname, join } from 'node:path';
import { isSameOrInside, RpcError } from '@seshboard/protocol';
import type { ProjectResolver } from '../claude/projectResolver.ts';
import { questionFolderName, uniqueName } from './questionNames.ts';

/** The folder in Seshboard's home folder that new questions get their own folder in. */
export const QUESTIONS_FOLDER = 'questions';

/**
 * What a quick question's session reads after its agent's system prompt: it works in a scratch folder, so a request to
 * build something lasting is asked about first.
 */
export const QUESTION_SYSTEM_TEXT =
  'You are answering a quick question in a scratch folder that Seshboard made for it, not in a project. If the user asks you to build something that will become a project (code, a tool, a repository), ask where it should live before you create files, or suggest they use Move in Seshboard to give this folder a place of its own.';

/** What is kept about one question's own folder (`question_folders`). */
export interface QuestionFolderRecord {
  path: string;
  sessionId: string | null;
  createdAt: number;
  lastActivity: number;
  /** `dismissed`: "Don't ask for this question". `moved`: Move took it to `movedTo`. */
  hint: 'dismissed' | 'moved' | null;
  movedTo: string | null;
}

type Row = { path: string; session_id: string | null; created_at: number; last_activity: number; hint: string | null; moved_to: string | null };

const toRecord = (row: Row): QuestionFolderRecord => ({
  path: row.path,
  sessionId: row.session_id,
  createdAt: row.created_at,
  lastActivity: row.last_activity,
  hint: row.hint === 'dismissed' || row.hint === 'moved' ? row.hint : null,
  movedTo: row.moved_to,
});

/**
 * Where quick questions run. A new question gets a folder of its own in Seshboard's home folder
 * (`~/.seshboard/questions/<day>-<slug>`, `~/.seshboard-dev/questions` for a development build), so what it makes stays
 * apart and is easy to find. Questions from before kept the one folder they shared in the app's data folder (`legacy`):
 * Claude Code ties a session's history to its folder, so they stay there and are still read. Claude Code sees an
 * ordinary folder either way; Seshboard only makes sure neither becomes a project.
 *
 * Each new folder is recorded (`question_folders`) with its session and last activity, so a later cleanup can find
 * question folders that went quiet and never became a project.
 */
export class QuestionsFolder {
  private readonly statements;
  /** The sessions with a folder of their own: `touch` runs for every session's change of state, and skips the rest. */
  private readonly sessions = new Set<string>();

  constructor(
    /** The folder new questions get their own folder in. */
    readonly path: string,
    /** The folder every question used to share. */
    readonly legacy: string,
    db: DatabaseSync,
  ) {
    this.statements = {
      insert: db.prepare('INSERT INTO question_folders (path, session_id, created_at, last_activity) VALUES (?, NULL, ?, ?)'),
      byPath: db.prepare('SELECT * FROM question_folders WHERE path = ?'),
      bySession: db.prepare('SELECT * FROM question_folders WHERE session_id = ?'),
      setSession: db.prepare('UPDATE question_folders SET session_id = ?, last_activity = ? WHERE path = ?'),
      touch: db.prepare('UPDATE question_folders SET last_activity = MAX(last_activity, ?) WHERE session_id = ?'),
      setHint: db.prepare('UPDATE question_folders SET hint = ?, moved_to = ? WHERE path = ?'),
      all: db.prepare('SELECT * FROM question_folders ORDER BY created_at'),
    };
    for (const row of db.prepare('SELECT session_id FROM question_folders WHERE session_id IS NOT NULL').all() as Array<{ session_id: string }>) this.sessions.add(row.session_id);
  }

  /** Creates the folder new questions go in when it is missing, and returns its path. */
  ensure(): string {
    mkdirSync(this.path, { recursive: true });
    return this.path;
  }

  /** Either questions folder, or a folder inside one (a question's own, or one Claude made and went into). */
  contains(path: string): boolean {
    return isSameOrInside(path, this.path) || isSameOrInside(path, this.legacy);
  }

  /** One of the two questions folders itself: where New session starts a question, never a question's own folder. */
  isRoot(path: string): boolean {
    const same = (a: string, b: string) => isSameOrInside(a, b) && isSameOrInside(b, a);
    return same(path, this.path) || same(path, this.legacy);
  }

  /** Refuses anything that would make a questions folder a project (add, rename, icon, profile, defaults). */
  assertNotProject(root: string): void {
    if (this.contains(root)) throw new RpcError('INVALID', 'Quick questions are not a project');
  }

  /**
   * Makes a new question's own folder, named by the day and a few words of `text` (its title or first prompt), with
   * `-2`, `-3`… when that name is taken, and records it. The name stays when the session's title changes later.
   */
  create(text: string | null | undefined, now = new Date()): string {
    this.ensure();
    const base = questionFolderName(now, text);
    // mkdir without `recursive` claims the name: two questions started at once never share a folder.
    for (;;) {
      const name = uniqueName(base, (candidate) => this.statements.byPath.get(join(this.path, candidate)) !== undefined);
      const path = join(this.path, name);
      try {
        mkdirSync(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          // On disk but not recorded (made by hand, or by another copy of the app): recorded as taken, then the next name.
          this.statements.insert.run(path, now.getTime(), now.getTime());
          continue;
        }
        throw error;
      }
      this.statements.insert.run(path, now.getTime(), now.getTime());
      return path;
    }
  }

  /** The session that runs in a question's folder, once it has an id. */
  attach(path: string, sessionId: string, at = Date.now()): void {
    this.statements.setSession.run(sessionId, at, path);
    this.sessions.add(sessionId);
  }

  /** The session did something: its folder's last activity, for a later cleanup. */
  touch(sessionId: string, at = Date.now()): void {
    if (!this.sessions.has(sessionId)) return;
    try {
      this.statements.touch.run(at, sessionId);
    } catch {
      // The cache closed under a late event (the engine stopping): only a last-activity time is lost.
    }
  }

  /** The record of a question's own folder, by its session (null for a question from before, in the shared folder). */
  ofSession(sessionId: string): QuestionFolderRecord | null {
    const row = this.statements.bySession.get(sessionId) as Row | undefined;
    return row ? toRecord(row) : null;
  }

  ofPath(path: string): QuestionFolderRecord | null {
    const row = this.statements.byPath.get(path) as Row | undefined;
    return row ? toRecord(row) : null;
  }

  /** "Don't ask for this question". */
  dismiss(path: string): void {
    this.statements.setHint.run('dismissed', null, path);
  }

  /** Move took the folder to `to`. */
  moved(path: string, to: string): void {
    this.statements.setHint.run('moved', to, path);
  }

  /** Every question folder made here, oldest first: what a later cleanup goes through. */
  list(): QuestionFolderRecord[] {
    return (this.statements.all.all() as Row[]).map(toRecord);
  }
}

/**
 * Every folder in the questions folders resolves to the new questions folder: the sidebar keeps one "Questions" entry
 * whether a question has its own folder or shares the old one, and no question folder is ever its own project.
 */
export function foldQuestions(inner: ProjectResolver, questions: QuestionsFolder): ProjectResolver {
  return { ...inner, resolve: (cwd) => (questions.contains(cwd) ? { root: questions.path, gitDir: null, worktree: null } : inner.resolve(cwd)) };
}

/** The question's folder name without its day: `2026-12-14-nuphy-lighting` is `nuphy-lighting`. */
export const nameWithoutDay = (folderName: string): string => folderName.replace(/^\d{4}-\d{2}-\d{2}-/, '') || folderName;

/**
 * Where Move offers to put a question's folder: `~/Developer/<slug>` (with `-2`… when that is taken). The person can
 * pick another place before moving.
 */
export function suggestedPlace(folder: string, home: string): string {
  const parent = join(home, 'Developer');
  return join(parent, uniqueName(nameWithoutDay(basename(folder)), (name) => existsSync(join(parent, name))));
}

/**
 * Moves a question's folder to `to` by renaming it (its parent is made when missing). Refused for a place that is taken,
 * and for one on another disk: a copy would have to delete the original, which Seshboard only ever puts in the Trash.
 */
export function moveFolder(from: string, to: string): void {
  if (existsSync(to)) throw new RpcError('INVALID', `There is something at ${to} already. Pick another place.`);
  mkdirSync(dirname(to), { recursive: true });
  try {
    renameSync(from, to);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EXDEV') throw new RpcError('INVALID', 'That place is on another disk. Pick a folder on the same disk.');
    if (code === 'ENOENT') throw new RpcError('NOT_FOUND', `The question's folder is gone: ${from}`);
    throw new RpcError('INVALID', `Could not move the folder: ${(error as Error).message}`);
  }
}
