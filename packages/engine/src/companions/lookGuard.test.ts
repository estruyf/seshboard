import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lookAllows, workAllows, workBuiltins } from './lookGuard.ts';
import { sourceTools } from '@seshboard/protocol';

describe('the background look’s hook', () => {
  it('refuses every write: edits, commands, and the companion’s tools that start, message or save', () => {
    expect(lookAllows('Write', { file_path: '/w/app/a.ts', content: 'x' }, null)).toBe(false);
    expect(lookAllows('Edit', { file_path: '/w/app/a.ts' }, null)).toBe(false);
    expect(lookAllows('Bash', { command: 'rm -rf /w/app' }, null)).toBe(false);
    expect(lookAllows('Bash', { command: 'git commit -am x' }, null)).toBe(false);
    expect(lookAllows('Bash', { command: 'git log --output=/tmp/x' }, null)).toBe(false);
    for (const tool of ['start_session', 'start_orchestrator', 'message_session', 'save_pipeline', 'run_action', 'delete']) expect(lookAllows(`mcp__seshboard__${tool}`, {}, null)).toBe(false);
    expect(lookAllows('mcp__browser__click', {}, null)).toBe(false);
  });

  it('lets reading and the look’s own tools through', () => {
    expect(lookAllows('Read', { file_path: '/w/app/a.ts' }, null)).toBe(true);
    expect(lookAllows('Grep', { pattern: 'x' }, null)).toBe(true);
    const repo = mkdtempSync(join(tmpdir(), 'seshboard-look-'));
    execFileSync('git', ['init', '-q', repo]);
    expect(lookAllows('Bash', { command: 'git status' }, repo)).toBe(true);
    rmSync(repo, { recursive: true, force: true });
    for (const tool of ['suggest', 'project_state', 'read_session', 'read_notes', 'write_notes', 'find_notes', 'notify_me']) expect(lookAllows(`mcp__seshboard__${tool}`, {}, null)).toBe(true);
  });
});

describe('workAllows', () => {
  it('lets through reading and the run’s own tools only', () => {
    const allows = workAllows(['report_action', 'mcp__claude_ai_Gmail__search_threads', 'WebSearch']);
    expect(allows('Read', { file_path: '/x' }, null)).toBe(true);
    expect(allows('mcp__seshboard__report_action', {}, null)).toBe(true);
    expect(allows('mcp__seshboard__start_session', {}, null)).toBe(false);
    expect(allows('mcp__claude_ai_Gmail__search_threads', {}, null)).toBe(true);
    expect(allows('mcp__claude_ai_Gmail__send_message', {}, null)).toBe(false);
    expect(allows('WebSearch', {}, null)).toBe(true);
    expect(allows('Bash', { command: 'gh pr list' }, null)).toBe(false);
  });
  it('lets GitHub’s source read with gh at Read, and run any gh command at Act, never other shell', () => {
    const read = workAllows(['Bash(gh:read)']);
    expect(read('Bash', { command: 'gh pr list --json number' }, null)).toBe(true);
    expect(read('Bash', { command: 'gh api repos/o/r/pulls' }, null)).toBe(true);
    expect(read('Bash', { command: 'gh api -X POST repos/o/r/issues' }, null)).toBe(false);
    expect(read('Bash', { command: 'gh pr merge 3' }, null)).toBe(false);
    expect(read('Bash', { command: 'gh pr list; rm -rf /' }, null)).toBe(false);
    const act = workAllows(['Bash(gh)']);
    expect(act('Bash', { command: 'gh pr merge 3' }, null)).toBe(true);
    expect(act('Bash', { command: 'curl example.com' }, null)).toBe(false);
  });
  it('lets a GitHub duty’s try read gh, filter with a quoted --jq, and load its deferred tools with ToolSearch', () => {
    // A try of “GitHub to-do report”: GitHub at Act, the outcome Tell me, so the run reads.
    const allowed = sourceTools([{ id: 's', kind: 'builtin', ref: 'github', on: true, level: 'act', notes: '' }], 'read');
    const allows = workAllows(allowed);
    for (const command of [
      'gh pr list --repo estruyf/seshboard --state open --json number,title,author',
      "gh issue list -R estruyf/seshboard --json number,title,comments --jq '.[] | select(.comments | length > 0) | .title'",
      'gh search prs --review-requested @me --state open',
      'gh search issues --owner estruyf --state open --sort created',
      'gh api repos/estruyf/seshboard/issues --jq ".[] | .title"',
    ]) expect(allows('Bash', { command }, null), command).toBe(true);
    for (const command of [
      'gh pr list | head -5',
      'gh pr list --json number 2>&1',
      "gh pr list --jq '.[]' ; rm -rf /",
      'gh api "repos/$(whoami)/x"',
      "gh api 'repos/o/r/issues' '-X' POST",
      "gh pr list --jq '.[]",
      'gh pr merge 3',
    ]) expect(allows('Bash', { command }, null), command).toBe(false);
    // Claude Code defers the seshboard server's tools: without ToolSearch the run can't load duty_result.
    expect(allows('ToolSearch', { query: 'select:mcp__seshboard__duty_result' }, null)).toBe(true);
    expect(allows('mcp__seshboard__duty_result', { found: false, summary: 'nothing new' }, null)).toBe(true);
    expect(lookAllows('ToolSearch', { query: 'select:mcp__seshboard__suggest' }, null)).toBe(true);
  });
});

describe('workBuiltins', () => {
  it('gives a run reading, the shell, ToolSearch and its sources’ agent tools, nothing else', () => {
    expect(workBuiltins(['Bash(gh:read)', 'duty_result', 'mcp__gmail__search'])).toEqual(['Read', 'Grep', 'Glob', 'Bash', 'ToolSearch']);
    expect(workBuiltins(['Skill', 'WebSearch', 'WebFetch'])).toEqual(['Read', 'Grep', 'Glob', 'Bash', 'ToolSearch', 'Skill', 'WebSearch', 'WebFetch']);
    expect(workBuiltins(undefined)).not.toContain('Edit');
  });
});
