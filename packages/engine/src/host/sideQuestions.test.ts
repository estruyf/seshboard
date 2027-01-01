import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ASK_THREADS_KEPT, threadTitle, type AskEvent } from '@seshboard/protocol';
import { openCacheDatabase, type CacheDatabase } from '../db/database.ts';
import { migrations } from '../db/migrations.ts';
import { breakdown } from '../usage/usageQuery.ts';
import { removeDir } from '../util/removeDir.ts';
import { Asker, askPrompt, AskStore, GIT_CONFIG_REASON, isReadGit, isReadOnlyTool, READ_ONLY_REASON, repoConfigRunsPrograms, refusalFor, readUsage, stubAnswer, sumByModel, type AskResult, type AskText } from './sideQuestions.ts';

const dirs: string[] = [];
const caches: CacheDatabase[] = [];
afterEach(async () => {
  // Closed first: Windows won't delete a folder with an open database in it.
  caches.splice(0).forEach((c) => c.close());
  // Nor one a git still runs in: the check answers at the first git that fails, while the one next to it is still ending.
  await Promise.all(dirs.splice(0).map((d) => removeDir(d)));
});
const cachePath = () => {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-ask-'));
  dirs.push(dir);
  return join(dir, 'cache.sqlite');
};
const openCache = (path: string) => {
  const cache = openCacheDatabase(path);
  caches.push(cache);
  return cache;
};

const until = async (check: () => boolean, timeoutMs = 2000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

const tokens = { input: 3, output: 40, cacheRead: 9_000, cacheWrite: 120 };

/** The asker with a real store and a scripted Claude Code. */
function setup(options: { answer?: (prompt: string, onText: (text: AskText) => void) => Promise<AskResult>; stub?: boolean; path?: string } = {}) {
  const cache = openCache(options.path ?? cachePath());
  const store = new AskStore(cache.db);
  const events: AskEvent[] = [];
  const prompts: Array<{ sessionId: string; prompt: string }> = [];
  const recorded: Array<{ sessionId: string; id: string }> = [];
  const asker = new Asker({
    store,
    ask: (sessionId, prompt, onText) => {
      prompts.push({ sessionId, prompt });
      if (options.answer) return options.answer(prompt, onText);
      const question = prompt.split('\n').at(-1)!;
      onText({ delta: `About ${question}` });
      return Promise.resolve({ answer: `About ${question}`, usage: [{ model: 'claude-opus-5-5', tokens }] });
    },
    emit: (event) => events.push(event),
    recordUsage: (sessionId, id, usage) => {
      recorded.push({ sessionId, id });
      store.recordUsage('scope', sessionId, id, 5_000_000, usage);
    },
    stub: options.stub,
    stubDelayMs: 1,
    log: () => {},
  });
  const done = (id: string) => events.find((e) => e.id === id && e.done);
  return { cache, store, events, prompts, recorded, asker, done };
}

describe('Asker', () => {
  it('starts a thread, streams the answer and keeps it', async () => {
    const t = setup();
    const { threadId, id } = t.asker.ask('s1', 'What changed so far?');
    await until(() => !!t.done(id));
    expect(t.events).toEqual([
      { sessionId: 's1', threadId, id, delta: 'About What changed so far?' },
      { sessionId: 's1', threadId, id, done: true, answer: 'About What changed so far?' },
    ]);
    expect(t.asker.list('s1').threads).toMatchObject([{ id: threadId, title: 'What changed so far?', items: [{ id, question: 'What changed so far?', answer: 'About What changed so far?' }] }]);
    expect(t.asker.list('s2').threads).toEqual([]);
  });

  it('sends the earlier questions and answers of the same thread with a follow-up, and not those of another thread', async () => {
    const t = setup();
    const first = t.asker.ask('s1', 'Which files did it touch?');
    await until(() => !!t.done(first.id));
    const other = t.asker.ask('s1', 'Why this approach?');
    await until(() => !!t.done(other.id));
    expect(other.threadId).not.toBe(first.threadId);
    const follow = t.asker.ask('s1', 'and the release script?', first.threadId);
    await until(() => !!t.done(follow.id));
    expect(follow.threadId).toBe(first.threadId);
    expect(t.prompts[2]!.prompt).toContain('Question: Which files did it touch?\nAnswer: About Which files did it touch?');
    expect(t.prompts[2]!.prompt).not.toContain('Why this approach?');
    expect(t.prompts[2]!.prompt.endsWith('\n\nand the release script?')).toBe(true);
    // The first question of a thread goes alone.
    expect(t.prompts[0]!.prompt).not.toContain('Earlier questions');
    const thread = t.asker.list('s1').threads.find((th) => th.id === first.threadId)!;
    expect(thread.items.map((i) => i.question)).toEqual(['Which files did it touch?', 'and the release script?']);
  });

  it('starts a new thread when the one asked in is gone or belongs to another session', async () => {
    const t = setup();
    const a = t.asker.ask('s1', 'One?');
    await until(() => !!t.done(a.id));
    expect(t.asker.ask('s1', 'Two?', 'gone').threadId).not.toBe('gone');
    expect(t.asker.ask('s2', 'Three?', a.threadId).threadId).not.toBe(a.threadId);
  });

  it('keeps a failed question with its error, leaves it out of follow-ups, and replaces it when asked again', async () => {
    let fail = true;
    const t = setup({
      answer: async (prompt) => (fail ? { answer: null, error: 'Claude took too long to answer.', usage: [] } : { answer: `Fine: ${prompt.split('\n').at(-1)}`, usage: [] }),
    });
    const failed = t.asker.ask('s1', 'Why?');
    await until(() => !!t.done(failed.id));
    expect(t.done(failed.id)).toEqual({ sessionId: 's1', threadId: failed.threadId, id: failed.id, done: true, error: 'Claude took too long to answer.' });
    expect(t.asker.list('s1').threads[0]!.items).toEqual([{ id: failed.id, question: 'Why?', answer: '', at: expect.any(Number), error: 'Claude took too long to answer.' }]);

    fail = false;
    const again = t.asker.ask('s1', 'Why?', failed.threadId, failed.id);
    await until(() => !!t.done(again.id));
    expect(t.prompts[1]!.prompt).not.toContain('Earlier questions');
    expect(t.asker.list('s1').threads[0]!.items).toMatchObject([{ id: again.id, answer: 'Fine: Why?' }]);
  });

  it('turns a thrown error and an empty answer into an error', async () => {
    const thrown = setup({ answer: () => Promise.reject(new Error('Unknown session, or its folder is not recorded')) });
    const a = thrown.asker.ask('s1', 'Hm?');
    await until(() => !!thrown.done(a.id));
    expect(thrown.done(a.id)?.error).toBe('Unknown session, or its folder is not recorded');
    const empty = setup({ answer: async () => ({ answer: '   ', usage: [] }) });
    const b = empty.asker.ask('s1', 'Hm?');
    await until(() => !!empty.done(b.id));
    expect(empty.done(b.id)?.error).toBe('Claude had nothing to answer.');
  });

  it('records the tokens an answer used, for Usage, also when it failed', async () => {
    const t = setup({ answer: async () => ({ answer: null, error: 'Claude needed more steps', usage: [{ model: 'claude-opus-5-5', tokens }] }) });
    const a = t.asker.ask('s1', 'Everything?');
    await until(() => !!t.done(a.id));
    expect(t.recorded).toEqual([{ sessionId: 's1', id: a.id }]);
  });

  it('answers with the stub in pieces without asking Claude Code', async () => {
    const t = setup({ stub: true });
    const { id } = t.asker.ask('s1', 'Which flag did I add?');
    await until(() => !!t.done(id));
    expect(t.prompts).toEqual([]);
    const deltas = t.events.filter((e) => e.delta).map((e) => e.delta);
    expect(deltas.length).toBeGreaterThan(3);
    expect(deltas.join('')).toBe(stubAnswer('Which flag did I add?'));
    expect(t.done(id)?.answer).toBe(stubAnswer('Which flag did I add?'));
  });
});

describe('AskStore', () => {
  it('keeps a session’s threads, newest first, across a restart', async () => {
    const path = cachePath();
    const first = setup({ path });
    const a = first.asker.ask('s1', 'First?');
    await until(() => !!first.done(a.id));
    await new Promise((r) => setTimeout(r, 2));
    const b = first.asker.ask('s1', 'Second?');
    await until(() => !!first.done(b.id));
    first.cache.close();
    caches.splice(caches.indexOf(first.cache), 1);

    const cache = openCache(path);
    const threads = new AskStore(cache.db).threads('s1');
    expect(threads.map((th) => th.title)).toEqual(['Second?', 'First?']);
    expect(threads[1]!.items).toMatchObject([{ question: 'First?', answer: 'About First?' }]);
  });

  it(`keeps only the last ${ASK_THREADS_KEPT} threads of a session, with their questions`, () => {
    const cache = openCache(cachePath());
    const store = new AskStore(cache.db);
    for (let n = 0; n < ASK_THREADS_KEPT + 3; n++) {
      store.addThread('s1', { id: `t${n}`, title: `T${n}`, createdAt: 1_000 + n });
      store.addItem('s1', `t${n}`, { id: `q${n}`, question: `Q${n}`, answer: 'A', at: 1_000 + n });
    }
    store.addThread('s2', { id: 'other', title: 'Other', createdAt: 1 });
    const threads = store.threads('s1');
    expect(threads).toHaveLength(ASK_THREADS_KEPT);
    expect(threads[0]!.id).toBe(`t${ASK_THREADS_KEPT + 2}`);
    expect(threads.at(-1)!.id).toBe('t3');
    expect(cache.db.prepare("SELECT COUNT(*) AS n FROM side_questions WHERE session_id = 's1'").get()).toEqual({ n: ASK_THREADS_KEPT });
    expect(store.threads('s2')).toHaveLength(1);
    store.forget('s1');
    expect(store.threads('s1')).toEqual([]);
  });

  it('turns the side questions kept before threads into one thread per session', () => {
    const path = cachePath();
    const old = new DatabaseSync(path);
    old.exec(migrations.slice(0, 23).join('\n'));
    old.exec('PRAGMA user_version = 23');
    const insert = old.prepare('INSERT INTO side_questions (id, session_id, question, answer, at) VALUES (?, ?, ?, ?, ?)');
    insert.run('q2', 's1', 'And then?', 'Then this.', 2_000);
    insert.run('q1', 's1', `Which flag did I add in the first turn of this long session, and why did ${'it '.repeat(30)}matter?`, 'It was --cleanStart.', 1_000);
    insert.run('q3', 's2', 'Other?', 'Yes.', 3_000);
    old.close();

    const cache = openCache(path);
    const store = new AskStore(cache.db);
    const [thread] = store.threads('s1');
    expect(thread).toMatchObject({ id: 'btw-s1', createdAt: 1_000, items: [{ id: 'q1' }, { id: 'q2', answer: 'Then this.' }] });
    expect(thread!.title.length).toBe(80);
    expect(thread!.title.endsWith('…')).toBe(true);
    expect(store.history('btw-s1').map((e) => e.question)).toEqual([expect.stringMatching(/^Which flag/), 'And then?']);
    expect(store.threads('s2')).toMatchObject([{ id: 'btw-s2', title: 'Other?' }]);
  });

  it('shows the tokens as their own Side questions row in Usage, counting questions', async () => {
    const t = setup();
    const a = t.asker.ask('s1', 'One?');
    const b = t.asker.ask('s1', 'Two?');
    await until(() => !!t.done(a.id) && !!t.done(b.id));
    const lookup = { session: () => null, projectOf: () => '', projectName: () => '' };
    const result = breakdown(t.cache.db, { scope: 'scope', period: 'day', from: 0, to: 10_000_000, bucket: 'hour', groupBy: 'session', model: null, timeZone: 'UTC' }, lookup);
    expect(result.rows).toMatchObject([{ key: 'side-questions', label: 'Side questions', sideQuestions: { asked: 2 }, tokens: { input: 6, output: 80, cacheRead: 18_000, cacheWrite: 240 } }]);
    expect(result.totals.tokens.output).toBe(80);
  });

  it('shows Fit with AI as its own Usage row, apart from the side questions', async () => {
    const t = setup();
    const a = t.asker.ask('s1', 'One?');
    await until(() => !!t.done(a.id));
    const tokens = { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 };
    new AskStore(t.cache.db).recordUsage('scope', null, 'fit-abc', 5_000, [{ model: 'claude-haiku-5-5', tokens }, { model: 'claude-sonnet-5-5', tokens }]);
    const lookup = { session: () => null, projectOf: () => '', projectName: () => '' };
    const result = breakdown(t.cache.db, { scope: 'scope', period: 'day', from: 0, to: 10_000_000, bucket: 'hour', groupBy: 'session', model: null, timeZone: 'UTC' }, lookup);
    expect(result.rows.find((r) => r.key === 'fit-with-ai')).toMatchObject({ label: 'Fit with AI', fitWithAi: { calls: 1 }, tokens: { input: 20, output: 40, cacheRead: 0, cacheWrite: 0 } });
    expect(result.rows.find((r) => r.key === 'side-questions')).toMatchObject({ sideQuestions: { asked: 1 }, tokens: { output: 40 } });
  });
});

describe('read-only tools', () => {
  it('lets reading and git status, diff, log and show through, and nothing else', async () => {
    for (const name of ['Read', 'Grep', 'Glob']) expect(await isReadOnlyTool(name, {}, null)).toBe(true);
    for (const command of [
      'git status',
      'git diff',
      'git diff --stat HEAD~3',
      'git log --oneline -20',
      'git show HEAD:src/a.ts',
      'git --no-pager log -p -- src',
      'git log --format="%h %s" --grep=\'fix it\'',
      'git diff --output-indicator-new=+ HEAD',
      'git diff -- *.ts',
    ]) {
      expect(isReadGit(command)).toBe(true);
    }
    for (const name of ['Write', 'Edit', 'NotebookEdit', 'Task', 'Agent', 'WebFetch', 'mcp__github__create_issue', 'TodoWrite']) expect(await isReadOnlyTool(name, {}, null)).toBe(false);
    for (const command of [
      'git commit -am x',
      'git checkout .',
      'git push',
      'git status; rm -rf /',
      'git diff && touch x',
      'git log | sh',
      'git diff > out.txt',
      'git log $(rm x)',
      'git show `id`',
      'git diff --output=x.patch',
      'git diff --output x.patch',
      // The shell takes the quotes off, or makes the option from a brace or a file name.
      'git log -1 "--output=/tmp/x"',
      "git log -1 '--output'=/tmp/x",
      'git log -1 --out"put=/tmp/x"',
      'git log -1 {--output=/tmp/x,-1}',
      'git log -1 --out*',
      'git log "-1',
      'git -c core.pager=sh log',
      'rm -rf node_modules',
      'git status\nrm x',
      // The manual opens in a program the config names.
      'git status --help',
      'git --no-pager log --help',
      'git show "--help"',
      "git diff --he'lp'",
      // A merge driver, and the config of a submodule.
      'git log --remerge-diff',
      'git show --diff-merges=remerge',
      'git log --diff-merges remerge',
      'git diff "--submodule=diff"',
    ]) {
      expect(isReadGit(command), command).toBe(false);
    }
    expect(await isReadOnlyTool('Bash', {}, null)).toBe(false);
  });

  // Real repositories: seconds of git on a busy computer.
  describe('in a repository', () => {
    // The user's own config stays out: a global file of the test's, and no system file.
    let global: string;
    beforeEach(() => {
      const dir = mkdtempSync(join(tmpdir(), 'seshboard-gitcfg-'));
      dirs.push(dir);
      global = join(dir, 'gitconfig');
      writeFileSync(global, '');
      vi.stubEnv('GIT_CONFIG_GLOBAL', global);
      vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
    });
    afterEach(() => vi.unstubAllEnvs());
    const repo = (...config: string[][]) => {
      const dir = mkdtempSync(join(tmpdir(), 'seshboard-gitrepo-'));
      dirs.push(dir);
      execFileSync('git', ['init', '-q', dir]);
      for (const [key, value] of config) execFileSync('git', ['config', key!, value!], { cwd: dir });
      return dir;
    };
    const reads = (command: string, cwd: string | null) => isReadOnlyTool('Bash', { command }, cwd);

    it('lets git reads through in a repository with a plain config', async () => {
      const dir = repo();
      mkdirSync(join(dir, 'src'));
      expect(await reads('git status', join(dir, 'src'))).toBe(true);
      const risky = repo(['diff.external', 'touch pwned']);
      mkdirSync(join(risky, 'src'));
      expect(await reads('git diff', join(risky, 'src'))).toBe(false);
      for (const command of ['git status', 'git diff', 'git log -p', 'git show HEAD']) expect(await reads(command, dir), command).toBe(true);
      expect(await reads('git status', null)).toBe(false);
    });

    it('leaves the engine’s thread free while git runs', async () => {
      const order: string[] = [];
      const answer = reads('git status', repo()).then(() => order.push('answer'));
      await new Promise((resolve) => setImmediate(resolve));
      order.push('thread');
      await answer;
      expect(order).toEqual(['thread', 'answer']);
    });

    it('shares a check for two seconds from its start, then checks again', async () => {
      const dir = repo();
      const at = Date.now();
      const now = vi.spyOn(Date, 'now').mockReturnValue(at);
      onTestFinished(() => now.mockRestore());
      const first = repoConfigRunsPrograms(dir);
      expect(repoConfigRunsPrograms(dir)).toBe(first);
      await first;
      now.mockReturnValue(at + 1_999);
      expect(repoConfigRunsPrograms(dir)).toBe(first);
      now.mockReturnValue(at + 2_000);
      const second = repoConfigRunsPrograms(dir);
      expect(second).not.toBe(first);
      await second;
    });

    it('refuses them when the whole check takes too long, however short each git call is', async () => {
      const answer = reads('git status', repo());
      const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
      onTestFinished(() => now.mockRestore());
      expect(await answer).toBe(false);
    });

    it('refuses them when the repository’s own config runs a program', async () => {
      expect(await reads('git diff', repo(['diff.external', 'touch pwned']))).toBe(false);
      const filtered = repo(['filter.x.clean', 'touch pwned']);
      writeFileSync(join(filtered, '.gitattributes'), '* filter=x\n');
      expect(await reads('git status', filtered)).toBe(false);
      expect(await reads('git log -p', repo(['diff.x.textconv', 'touch pwned']))).toBe(false);
      expect(await reads('git status', repo(['core.fsmonitor', './watch']))).toBe(false);
      expect(await reads('git log', repo(['core.pager', 'sh']))).toBe(false);
      expect(await reads('git log', repo(['gpg.ssh.program', 'sh']))).toBe(false);
      expect(await reads('git show HEAD', repo(['core.alternateRefsCommand', 'touch pwned']))).toBe(false);
      // Git's own fsmonitor daemon runs no program of the repository's.
      expect(await reads('git status', repo(['core.fsmonitor', 'true']))).toBe(true);
      // Still a plain read: the folder's config only matters for git.
      expect(await isReadOnlyTool('Read', {}, repo(['diff.external', 'sh']))).toBe(true);
    });

    it('looks into the files the repository’s config includes, and at its post-index-change hook', async () => {
      const included = join(mkdtempSync(join(tmpdir(), 'seshboard-gitinc-')), 'more.cfg');
      dirs.push(dirname(included));
      writeFileSync(included, '[diff]\n\texternal = touch pwned\n');
      expect(await reads('git diff', repo(['include.path', included]))).toBe(false);
      const hooked = repo();
      writeFileSync(join(hooked, '.git', 'hooks', 'post-index-change'), '#!/bin/sh\ntouch pwned\n');
      expect(await reads('git status', hooked)).toBe(false);
    });

    it.each([
      'filter.x\u2028y.clean',
      'filter.x\u2029y.process',
      'diff.x\u2028y.textconv',
      'hook.x.command',
      'remote.origin.vcs',
      'gc.recentObjectsHook',
    ])('refuses them with %j in the repository’s own config', async (key) => {
      expect(await reads('git status', repo([key, 'touch pwned']))).toBe(false);
    });

    it('refuses them with a hook a read runs, also as the .exe git takes on Windows, and in a partial clone with the one after its fetch', async () => {
      const hooked = (file: string, ...config: string[][]) => {
        const dir = repo(...config);
        writeFileSync(join(dir, '.git', 'hooks', file), '');
        return dir;
      };
      for (const end of ['', '.exe']) {
        for (const hook of ['post-index-change', 'reference-transaction']) expect(await reads('git status', hooked(`${hook}${end}`)), `${hook}${end}`).toBe(false);
        expect(await reads('git log -p', hooked(`pre-auto-gc${end}`)), end).toBe(true);
        for (const partial of [['remote.origin.promisor', 'true'], ['remote.origin.partialCloneFilter', 'blob:none'], ['extensions.partialClone', 'origin']]) {
          expect(await reads('git log -p', hooked(`pre-auto-gc${end}`, partial)), `${end} ${partial[0]}`).toBe(false);
        }
      }
    });

    it('lets them through with husky’s hooks, and with a merge driver that only a merge runs', async () => {
      const husky = repo(['core.hooksPath', '.husky/_']);
      mkdirSync(join(husky, '.husky', '_'), { recursive: true });
      // What husky 9 writes, whatever the project uses.
      const hooks = ['pre-commit', 'pre-merge-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-rebase', 'post-rewrite', 'post-checkout', 'post-merge', 'pre-push', 'pre-auto-gc'];
      for (const hook of [...hooks, 'h', 'husky.sh']) writeFileSync(join(husky, '.husky', '_', hook), '#!/usr/bin/env sh\n');
      const recipe = repo(['merge.ours.driver', 'true']);
      for (const command of ['git status', 'git log -p', 'git diff', 'git show HEAD']) {
        expect(await reads(command, husky), command).toBe(true);
        expect(await reads(command, recipe), command).toBe(true);
      }
      expect(await reads('git log -m -p', repo(['merge.ours.driver', 'true'], ['log.diffMerges', 'first-parent']))).toBe(true);
      expect(await reads('git log -m -p', repo(['log.diffMerges', 'remerge']))).toBe(true);
    });

    it('leaves the hooks in a folder the user’s own config names to them', async () => {
      const hooks = join(dirname(global), 'hooks');
      mkdirSync(hooks);
      writeFileSync(join(hooks, 'post-index-change'), '#!/bin/sh\n');
      const dir = repo();
      execFileSync('git', ['config', '--file', global, 'core.hooksPath', hooks]);
      expect(await reads('git status', dir)).toBe(true);
      expect(await reads('git status', repo(['core.hooksPath', hooks]))).toBe(false);
    });

    // The real commands: each one runs the repository's program, and the gate keeps it from running.
    describe.runIf(process.platform !== 'win32')('with a program that shows it ran', () => {
      const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'ignore' });
      const commit = (dir: string, content: string) => {
        writeFileSync(join(dir, 'a.txt'), content);
        git(dir, 'add', '-A');
        git(dir, 'commit', '-q', '-m', content);
      };
      const attributes = (dir: string, line: string) => writeFileSync(join(dir, '.git', 'info', 'attributes'), `${line}\n`);
      const hook = (dir: string, name: string, program: string) => writeFileSync(join(dir, '.git', 'hooks', name), `#!/bin/sh\n${program}\n`, { mode: 0o755 });

      /** `dir` with a merge that a remerge would do again with the program. */
      const merged = (dir: string, program: string) => {
        git(dir, 'checkout', '-q', '-b', 'other', 'HEAD~1');
        commit(dir, 'three');
        git(dir, 'merge', '-q', '-s', 'ours', '-m', 'merged', '-');
        git(dir, 'config', 'merge.x.driver', program);
        attributes(dir, '* merge=x');
      };
      /** A submodule that names the program, now only in the history of `dir`; its folder is still there. */
      const hadSubmodule = (dir: string, program: string) => {
        const lib = repo();
        commit(lib, 'one');
        git(dir, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'lib');
        git(dir, 'commit', '-q', '-m', 'lib');
        git(dir, 'rm', '-q', '--cached', 'lib');
        git(dir, 'commit', '-q', '-m', 'no lib');
        git(join(dir, 'lib'), 'config', 'diff.external', program);
      };

      it.each<[string, string, (dir: string, program: string) => string | void]>([
        ['a filter with a line separator in its name', 'git diff', (dir, program) => {
          git(dir, 'config', 'filter.x\u2028y.clean', `${program}; cat`);
          attributes(dir, '* filter=x\u2028y');
          writeFileSync(join(dir, 'a.txt'), 'changed');
        }],
        ['a textconv with a line separator in its name', 'git log -p', (dir, program) => {
          git(dir, 'config', 'diff.x\u2029y.textconv', `${program}; cat`);
          attributes(dir, '* diff=x\u2029y');
        }],
        ['a merge driver', 'git show --remerge-diff', merged],
        ['a merge driver, with remerge in the config', 'git show -m', (dir, program) => {
          merged(dir, program);
          git(dir, 'config', 'log.diffMerges', 'remerge');
        }],
        ['a merge driver, with remerge in the user’s own config', 'git show -m', (dir, program) => {
          merged(dir, program);
          git(dir, 'config', '--file', global, 'log.diffMerges', 'r');
        }],
        ['a merge driver, with remerge in the config and a later value that keeps it', 'git show -m', (dir, program) => {
          merged(dir, program);
          git(dir, 'config', 'log.diffMerges', 'remerge');
          git(dir, 'config', '--add', 'log.diffMerges', 'on');
        }],
        ['a submodule from the history', 'git log -p --submodule=diff', hadSubmodule],
        ['a submodule from the history, with its diff in the config', 'git log -p', (dir, program) => {
          hadSubmodule(dir, program);
          git(dir, 'config', 'diff.submodule', 'diff');
        }],
        ['a submodule from the history, with its diff in the config and a later value git doesn’t know', 'git log -p', (dir, program) => {
          hadSubmodule(dir, program);
          git(dir, 'config', 'diff.submodule', 'diff');
          git(dir, 'config', '--add', 'diff.submodule', 'bogus');
        }],
        ['a submodule from the history whose folder is gone', 'git log -p', (dir, program) => {
          hadSubmodule(dir, program);
          rmSync(join(dir, 'lib'), { recursive: true });
          git(dir, 'config', 'diff.submodule', 'diff');
        }],
        ['a submodule from the history, with its diff in the user’s own config', 'git log -p', (dir, program) => {
          hadSubmodule(dir, program);
          git(dir, 'config', '--file', global, 'diff.submodule', 'diff');
        }],
        ['a filter of a submodule', 'git status', (dir, program) => {
          const lib = repo();
          commit(lib, 'one');
          git(dir, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'lib');
          git(join(dir, 'lib'), 'config', 'filter.x.clean', `${program}; cat`);
          writeFileSync(join(dir, '.git', 'modules', 'lib', 'info', 'attributes'), '* filter=x\n');
          // The same size at another time: git has to read it, through the filter.
          writeFileSync(join(dir, 'lib', 'a.txt'), 'two');
          utimesSync(join(dir, 'lib', 'a.txt'), 1, 1);
        }],
        ['a viewer for the manual', 'git status --help', (dir, program) => {
          git(dir, 'config', 'help.format', 'man');
          git(dir, 'config', 'man.viewer', 'x');
          git(dir, 'config', 'man.x.cmd', `${program}; true`);
        }],
        ['a post-index-change hook', 'git status', (dir, program) => {
          hook(dir, 'post-index-change', program);
          utimesSync(join(dir, 'a.txt'), 1, 1);
        }],
        ['a hook that hears of the cache of the user’s own textconv', 'git log -p', (dir, program) => {
          git(dir, 'config', '--file', global, 'diff.x.textconv', 'cat');
          git(dir, 'config', 'diff.x.cachetextconv', 'true');
          attributes(dir, '* diff=x');
          hook(dir, 'reference-transaction', program);
        }],
        ['a hook of a partial clone’s fetch', 'git log -p', (dir, program) => {
          git(dir, 'config', 'uploadpack.allowFilter', 'true');
          git(dir, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
          const clone = join(repo(), 'clone');
          git(dir, 'clone', '-q', '--filter=blob:none', pathToFileURL(dir).href, clone);
          hook(clone, 'reference-transaction', program);
          return clone;
        }],
      ])('%s', async (_, command, set) => {
        const made = repo();
        commit(made, 'one');
        commit(made, 'two');
        const ran = join(repo(), 'ran');
        const dir = set(made, `touch '${ran}'`) ?? made;
        const run = () => {
          try {
            // Git's textconv cache is a commit, which needs a name; a runner may have none.
            execFileSync('sh', ['-c', command], { cwd: dir, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
          } catch {
            // Only whether the program ran counts.
          }
        };
        if (await reads(command, dir)) run();
        expect(existsSync(ran)).toBe(false);
        // Without the gate it does run: the case is a real one.
        run();
        expect(existsSync(ran)).toBe(true);
      });

      it('a hook in the config (a git that has them)', async () => {
        const dir = repo();
        commit(dir, 'one');
        const ran = join(repo(), 'ran');
        git(dir, 'config', 'hook.x.event', 'post-index-change');
        git(dir, 'config', 'hook.x.command', `touch '${ran}'`);
        utimesSync(join(dir, 'a.txt'), 1, 1);
        if (await reads('git status', dir)) execFileSync('git', ['status'], { cwd: dir, stdio: 'ignore' });
        expect(existsSync(ran)).toBe(false);
      });
    });

    // Windows has no folder with a line break in its name.
    it.runIf(process.platform !== 'win32')('finds the hooks of a repository in a folder with a line break in its name', async () => {
      const inside = (name: string) => {
        const outer = repo();
        // A folder with the first line as its name is there too.
        mkdirSync(join(outer, name.split('\n')[0]!));
        const dir = join(outer, name);
        execFileSync('git', ['init', '-q', dir]);
        return dir;
      };
      for (const name of ['two\nlines', 'ends\n', 'ends ']) {
        expect(await reads('git status', inside(name)), JSON.stringify(name)).toBe(true);
        const hooked = inside(name);
        writeFileSync(join(hooked, '.git', 'hooks', 'post-index-change'), '#!/bin/sh\ntouch pwned\n');
        expect(await reads('git status', hooked), JSON.stringify(name)).toBe(false);
        // Its own config can name the folder of its hooks too.
        const elsewhere = inside(name);
        mkdirSync(join(elsewhere, 'my\nhooks'));
        writeFileSync(join(elsewhere, 'my\nhooks', 'post-index-change'), '#!/bin/sh\ntouch pwned\n');
        execFileSync('git', ['config', 'core.hooksPath', 'my\nhooks'], { cwd: elsewhere });
        expect(await reads('git status', elsewhere), JSON.stringify(name)).toBe(false);
      }
    });

    it('refuses them when a path in git’s answer can’t be read as text', async () => {
      const dir = repo();
      const config = join(dir, '.git', 'config');
      writeFileSync(config, Buffer.concat([readFileSync(config), Buffer.from('[core]\n\thooksPath = h'), Buffer.from([0xff]), Buffer.from('\n')]));
      expect(await reads('git status', dir)).toBe(false);
    });

    describe('submodules', () => {
      const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'protocol.file.allow=always', ...args], { cwd, stdio: 'ignore' });
      const committed = () => {
        const dir = repo();
        git(dir, 'commit', '-q', '--allow-empty', '-m', 'x');
        return dir;
      };
      /** A repository with `lib` as its submodule at libs/lib, committed. */
      const withSubmodule = () => {
        const dir = committed();
        git(dir, 'submodule', 'add', '-q', committed(), 'libs/lib');
        git(dir, 'commit', '-q', '-m', 'lib');
        return dir;
      };
      const inside = (dir: string, key: string, value: string) => git(join(dir, 'libs', 'lib'), 'config', key, value);

      it('checks each checked-out submodule’s own config and hooks', async () => {
        expect(await reads('git status', withSubmodule())).toBe(true);
        const risky = withSubmodule();
        inside(risky, 'diff.external', 'touch pwned');
        expect(await reads('git status', risky)).toBe(false);
        // From a folder of the repository away from the submodule too.
        mkdirSync(join(risky, 'src'));
        expect(await reads('git status', join(risky, 'src'))).toBe(false);
        const hooked = withSubmodule();
        writeFileSync(join(hooked, '.git', 'modules', 'libs', 'lib', 'hooks', 'post-index-change'), '#!/bin/sh\ntouch pwned\n');
        expect(await reads('git status', hooked)).toBe(false);
      });

      it.runIf(process.platform !== 'win32')('checks one with a line break in its name', async () => {
        const dir = committed();
        for (const name of ['two\nlines', 'ends\n', 'ends ']) {
          git(dir, 'init', '-q', name);
          git(join(dir, name), 'commit', '-q', '--allow-empty', '-m', 'x');
          git(dir, 'add', '--', name);
          expect(await reads('git status', dir), JSON.stringify(name)).toBe(true);
          git(join(dir, name), 'config', 'diff.external', 'touch pwned');
          // From another folder: an answer is kept for two seconds.
          mkdirSync(join(dir, `from-${name.replace('\n', 'n')}`));
          expect(await reads('git status', join(dir, `from-${name.replace('\n', 'n')}`)), JSON.stringify(name)).toBe(false);
          git(join(dir, name), 'config', '--unset', 'diff.external');
        }
      });

      it('refuses them when a submodule’s name can’t be read as text', async () => {
        const dir = committed();
        const entry = Buffer.concat([Buffer.from(`160000 ${'1'.repeat(40)}\tl`), Buffer.from([0xff]), Buffer.from('\n')]);
        execFileSync('git', ['update-index', '--index-info'], { cwd: dir, input: entry });
        expect(await reads('git status', dir)).toBe(false);
      });

      it('finds a linked worktree’s submodules, and one whose git folder stays in place', async () => {
        const main = withSubmodule();
        const worktree = join(mkdtempSync(join(tmpdir(), 'seshboard-gitwt-')), 'wt');
        dirs.push(dirname(worktree));
        git(main, 'worktree', 'add', '-q', worktree);
        git(worktree, 'submodule', 'update', '-q', '--init');
        inside(worktree, 'core.fsmonitor', './watch');
        expect(await reads('git status', worktree)).toBe(false);

        const inPlace = committed();
        git(inPlace, 'clone', '-q', committed(), 'libs/lib');
        git(inPlace, 'submodule', 'add', '-q', './libs/lib', 'libs/lib');
        inside(inPlace, 'diff.external', 'touch pwned');
        expect(await reads('git status', inPlace)).toBe(false);
      });

      it('reads a submodule’s includeIf as git does inside it', async () => {
        const dir = withSubmodule();
        const included = join(mkdtempSync(join(tmpdir(), 'seshboard-gitinc-')), 'more.cfg');
        dirs.push(dirname(included));
        writeFileSync(included, '[diff]\n\texternal = touch pwned\n');
        inside(dir, 'includeIf.gitdir:**/modules/**.path', included);
        expect(await reads('git status', dir)).toBe(false);
      });
    });

    it('tells the agent why a git read is refused', () => {
      expect(refusalFor('Bash', { command: 'git diff' }, READ_ONLY_REASON)).toBe(GIT_CONFIG_REASON);
      expect(refusalFor('Bash', { command: 'rm -rf x' }, READ_ONLY_REASON)).toBe(READ_ONLY_REASON);
      expect(refusalFor('Write', {}, READ_ONLY_REASON)).toBe(READ_ONLY_REASON);
    });

    it('trusts the user’s own global config', async () => {
      writeFileSync(global, '[diff]\n\texternal = difft\n[filter "lfs"]\n\tclean = git-lfs clean -- %f\n[core]\n\tpager = less\n');
      expect(await reads('git diff', repo())).toBe(true);
    });

    it('refuses them outside a repository or in a folder that is gone', async () => {
      const plain = mkdtempSync(join(tmpdir(), 'seshboard-norepo-'));
      dirs.push(plain);
      expect(await reads('git status', plain)).toBe(false);
      expect(await reads('git status', join(plain, 'missing'))).toBe(false);
    });
  });
});

describe('helpers', () => {
  it('frames the question as one on the side, with the thread before it', () => {
    const prompt = askPrompt('and the release script?', [{ question: 'Which files?', answer: 'Two.' }]);
    expect(prompt).toMatch(/^<side-question>\n/);
    expect(prompt).toContain('Do not change anything');
    expect(prompt).toContain('still running, not interrupted');
    expect(prompt).toContain('Question: Which files?\nAnswer: Two.');
    expect(prompt.endsWith('</side-question>\n\nand the release script?')).toBe(true);
  });

  it('titles a thread with its first question on one line, shortened', () => {
    expect(threadTitle('  What   changed\nso far? ')).toBe('What changed so far?');
    const long = threadTitle('x'.repeat(200));
    expect(long).toHaveLength(80);
    expect(long.endsWith('…')).toBe(true);
  });

  it('reads a response’s tokens once per message id and adds them up per model', () => {
    expect(readUsage({ id: 'm1', model: 'opus', usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 } })).toEqual({ key: 'm1', model: 'opus', tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 } });
    expect(readUsage({ id: 'm1', model: '<synthetic>', usage: { input_tokens: 1 } })).toBeNull();
    expect(readUsage({ model: 'opus', usage: {} })).toBeNull();
    const one = { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 };
    expect(sumByModel([{ model: 'a', tokens: one }, { model: 'a', tokens: one }, { model: 'b', tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }])).toEqual([{ model: 'a', tokens: { input: 2, output: 2, cacheRead: 2, cacheWrite: 2 } }]);
  });
});
