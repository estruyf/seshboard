import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lookCheck as lookCheckOn, NO_SCOPE, RUN_FOLDER_REASON, workBuiltins, workCheck as workCheckOn, type RunScope } from './lookGuard.ts';
import { sourceTools } from '@seshboard/protocol';

// The paths here are macOS's, so the checks run as on macOS, also when the tests run on Windows.
const lookCheck = (scope?: RunScope) => lookCheckOn(scope, 'darwin');
const workCheck = (allowed: readonly string[], scope?: RunScope) => workCheckOn(allowed, scope, 'darwin');
const SCOPE: RunScope = { ...NO_SCOPE, roots: ['/w'], home: '/home/me', github: { repos: ['estruyf/seshboard'], readAll: false } };
type Call = [name: string, input: Record<string, unknown>, cwd: string | null];
const lookAllows = async (...call: Call) => (await lookCheck(SCOPE)(...call)) === null;
const workAllows = (allowed: readonly string[], scope = SCOPE) => async (...call: Call) => (await workCheck(allowed, scope)(...call)) === null;

describe('the background look’s hook', () => {
  it('refuses every write: edits, commands, and the companion’s tools that start, message or save', async () => {
    expect(await lookAllows('Write', { file_path: '/w/app/a.ts', content: 'x' }, null)).toBe(false);
    expect(await lookAllows('Edit', { file_path: '/w/app/a.ts' }, null)).toBe(false);
    expect(await lookAllows('Bash', { command: 'rm -rf /w/app' }, null)).toBe(false);
    expect(await lookAllows('Bash', { command: 'git commit -am x' }, null)).toBe(false);
    expect(await lookAllows('Bash', { command: 'git log --output=/tmp/x' }, null)).toBe(false);
    for (const tool of ['start_session', 'start_orchestrator', 'message_session', 'save_pipeline', 'run_action', 'delete']) expect(await lookAllows(`mcp__seshboard__${tool}`, {}, null)).toBe(false);
    expect(await lookAllows('mcp__browser__click', {}, null)).toBe(false);
  });

  it('lets reading and the look’s own tools through', async () => {
    expect(await lookAllows('Read', { file_path: '/w/app/a.ts' }, null)).toBe(true);
    expect(await lookAllows('Grep', { pattern: 'x' }, null)).toBe(true);
    const repo = mkdtempSync(join(tmpdir(), 'seshboard-look-'));
    execFileSync('git', ['init', '-q', repo]);
    expect(await lookAllows('Bash', { command: 'git status' }, repo)).toBe(true);
    rmSync(repo, { recursive: true, force: true });
    for (const tool of ['suggest', 'project_state', 'read_session', 'read_notes', 'write_notes', 'find_notes', 'notify_me']) expect(await lookAllows(`mcp__seshboard__${tool}`, {}, null)).toBe(true);
  });
});

describe('workAllows', () => {
  it('lets through reading and the run’s own tools only', async () => {
    const allows = workAllows(['report_action', 'mcp__claude_ai_Gmail__search_threads', 'WebSearch']);
    expect(await allows('Read', { file_path: '/w/x' }, null)).toBe(true);
    expect(await allows('mcp__seshboard__report_action', {}, null)).toBe(true);
    expect(await allows('mcp__seshboard__start_session', {}, null)).toBe(false);
    expect(await allows('mcp__claude_ai_Gmail__search_threads', {}, null)).toBe(true);
    expect(await allows('mcp__claude_ai_Gmail__send_message', {}, null)).toBe(false);
    expect(await allows('WebSearch', {}, null)).toBe(true);
    expect(await allows('Bash', { command: 'gh pr list' }, null)).toBe(false);
  });
  it('lets GitHub’s source read with gh at Read, and change its repositories at Act, never other shell', async () => {
    const read = workAllows(['Bash(gh:read)']);
    expect(await read('Bash', { command: 'gh pr list --repo estruyf/seshboard --json number' }, null)).toBe(true);
    expect(await read('Bash', { command: 'gh api repos/estruyf/seshboard/pulls' }, null)).toBe(true);
    expect(await read('Bash', { command: 'gh api -X POST repos/estruyf/seshboard/issues' }, null)).toBe(false);
    expect(await read('Bash', { command: 'gh pr merge 3' }, null)).toBe(false);
    expect(await read('Bash', { command: 'gh pr list; rm -rf /' }, null)).toBe(false);
    const act = workAllows(['Bash(gh)']);
    expect(await act('Bash', { command: 'gh pr merge 3 --repo estruyf/seshboard' }, null)).toBe(true);
    expect(await act('Bash', { command: 'gh pr merge 3 --repo octo/thing' }, null)).toBe(false);
    expect(await act('Bash', { command: 'curl example.com' }, null)).toBe(false);
  });
  it('lets a GitHub duty’s try read gh, filter with a quoted --jq, and load its deferred tools with ToolSearch', async () => {
    // A try of “GitHub to-do report”: GitHub at Act, the outcome Tell me, so the run reads.
    const allowed = sourceTools([{ id: 's', kind: 'builtin', ref: 'github', on: true, level: 'act', notes: '' }], 'read');
    const allows = workAllows(allowed);
    for (const command of [
      'gh pr list --repo estruyf/seshboard --state open --json number,title,author',
      "gh issue list -R estruyf/seshboard --json number,title,comments --jq '.[] | select(.comments | length > 0) | .title'",
      'gh search prs --review-requested @me --state open --repo estruyf/seshboard',
      'gh api repos/estruyf/seshboard/issues --jq ".[] | .title"',
    ]) expect(await allows('Bash', { command }, null), command).toBe(true);
    for (const command of [
      'gh pr list | head -5',
      'gh pr list --json number 2>&1',
      "gh pr list --jq '.[]' ; rm -rf /",
      'gh api "repos/$(whoami)/x"',
      "gh api 'repos/o/r/issues' '-X' POST",
      "gh pr list --jq '.[]",
      'gh pr merge 3',
    ]) expect(await allows('Bash', { command }, null), command).toBe(false);
    // Claude Code defers the seshboard server's tools: without ToolSearch the run can't load duty_result.
    expect(await allows('ToolSearch', { query: 'select:mcp__seshboard__duty_result' }, null)).toBe(true);
    expect(await allows('mcp__seshboard__duty_result', { found: false, summary: 'nothing new' }, null)).toBe(true);
    expect(await lookAllows('ToolSearch', { query: 'select:mcp__seshboard__suggest' }, null)).toBe(true);
  });
});

describe('what a run of its own reads', () => {
  const own = '/home/me/.seshboard/companions/c1';
  const scope: RunScope = { ...SCOPE, roots: [own, '/w/app', '/home/me/.claude/skills/tasks'] };

  it('stays in its projects, its own folder and its skills’ folders, also through .. or a glob', async () => {
    for (const check of [lookCheck(scope), workCheck(['duty_result'], scope)]) {
      for (const input of [{ file_path: '/w/app/a.ts' }, { file_path: 'notes.md' }, { file_path: '/home/me/.claude/skills/tasks/api.md' }]) expect(await check('Read', input, own), JSON.stringify(input)).toBeNull();
      for (const input of [{ file_path: '/w/other/a.ts' }, { file_path: '/w/app/../other/a.ts' }, { file_path: '~/.ssh/id_ed25519' }, { file_path: '/home/me/.claude/skills/mail/key.json' }]) expect(await check('Read', input, own), JSON.stringify(input)).toBe(RUN_FOLDER_REASON);
      expect(await check('Grep', { pattern: 'x', path: '/w/other' }, own)).toBe(RUN_FOLDER_REASON);
      expect(await check('Glob', { pattern: '/w/**/*.ts' }, own)).toBe(RUN_FOLDER_REASON);
      expect(await check('Glob', { pattern: '../../../../w/other/*' }, own)).toBe(RUN_FOLDER_REASON);
      expect(await check('Glob', { pattern: '**/*.md' }, own)).toBeNull();
    }
  });
  it('stays in them on Windows too, with either slash and any case', async () => {
    const folder = 'C:\\Users\\me\\.seshboard\\companions\\c1';
    const windows: RunScope = { ...SCOPE, roots: [folder, 'D:\\w\\app'], home: 'C:\\Users\\me' };
    for (const check of [lookCheckOn(windows, 'win32'), workCheckOn(['duty_result'], windows, 'win32')]) {
      for (const file_path of ['D:\\w\\app\\a.ts', 'd:/W/app/a.ts', 'notes.md', `${folder}\\notes.md`]) expect(await check('Read', { file_path }, folder), file_path).toBeNull();
      for (const file_path of ['D:\\w\\other\\a.ts', 'D:\\w\\app\\..\\other\\a.ts', 'D:/w/application/a.ts', '~\\.ssh\\id_ed25519', '..\\c2\\notes.md']) expect(await check('Read', { file_path }, folder), file_path).toBe(RUN_FOLDER_REASON);
      expect(await check('Glob', { pattern: 'D:\\w\\**\\*.ts' }, folder)).toBe(RUN_FOLDER_REASON);
    }
  });
  it('reads a long output Claude Code kept for this run, never another folder’s', async () => {
    const kept = (folder: string) => `/home/me/.claude/projects/${folder}/5f0c/tool-results/b1.txt`;
    expect(await workCheck([], scope)('Read', { file_path: kept('-home-me--seshboard-companions-c1') }, own)).toBeNull();
    expect(await workCheck([], scope)('Read', { file_path: kept('-w-other') }, own)).toBe(RUN_FOLDER_REASON);
    expect(await workCheck([], scope)('Read', { file_path: `${kept('-home-me--seshboard-companions-c1')}/../../../../-w-other/x.jsonl` }, own)).toBe(RUN_FOLDER_REASON);
  });
  it('reads any folder with its reach set to Anywhere, and nothing but its own without a scope', async () => {
    expect(await workCheck([], { ...scope, reach: 'anywhere' })('Read', { file_path: '/etc/hosts' }, own)).toBeNull();
    expect(await workCheck(['Bash(gh)'])('Read', { file_path: '/w/app/a.ts' }, own)).toBe(RUN_FOLDER_REASON);
    expect(await workCheck(['Bash(gh)'])('Bash', { command: 'gh pr list --repo estruyf/seshboard' }, own)).toContain('Refused');
  });
  it('keeps gh in a skill’s shell to GitHub’s level and repositories', async () => {
    const both = workCheck(['Skill', 'Bash', 'Bash(gh:read)'], scope);
    expect(await both('Bash', { command: 'node task.mjs' }, own)).toBeNull();
    expect(await both('Bash', { command: 'gh pr merge 3 --repo estruyf/seshboard' }, own)).toContain('for reading');
    expect(await workCheck(['Skill', 'Bash'], scope)('Bash', { command: 'gh issue close 3 --repo octo/thing' }, own)).toContain('octo/thing');
  });
});

describe('workBuiltins', () => {
  it('gives a run reading, the shell, ToolSearch and its sources’ agent tools, nothing else', () => {
    expect(workBuiltins(['Bash(gh:read)', 'duty_result', 'mcp__gmail__search'])).toEqual(['Read', 'Grep', 'Glob', 'Bash', 'ToolSearch']);
    expect(workBuiltins(['Skill', 'WebSearch', 'WebFetch'])).toEqual(['Read', 'Grep', 'Glob', 'Bash', 'ToolSearch', 'Skill', 'WebSearch', 'WebFetch']);
    expect(workBuiltins(undefined)).not.toContain('Edit');
  });
});
