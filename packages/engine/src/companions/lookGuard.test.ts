import { describe, expect, it } from 'vitest';
import { lookAllows } from './lookGuard.ts';

describe('the background look’s hook', () => {
  it('refuses every write: edits, commands, and the companion’s tools that start, message or save', () => {
    expect(lookAllows('Write', { file_path: '/w/app/a.ts', content: 'x' })).toBe(false);
    expect(lookAllows('Edit', { file_path: '/w/app/a.ts' })).toBe(false);
    expect(lookAllows('Bash', { command: 'rm -rf /w/app' })).toBe(false);
    expect(lookAllows('Bash', { command: 'git commit -am x' })).toBe(false);
    expect(lookAllows('Bash', { command: 'git log --output=/tmp/x' })).toBe(false);
    for (const tool of ['start_session', 'start_orchestrator', 'message_session', 'save_pipeline', 'run_action', 'delete']) expect(lookAllows(`mcp__seshboard__${tool}`, {})).toBe(false);
    expect(lookAllows('mcp__browser__click', {})).toBe(false);
  });

  it('lets reading and the look’s own tools through', () => {
    expect(lookAllows('Read', { file_path: '/w/app/a.ts' })).toBe(true);
    expect(lookAllows('Grep', { pattern: 'x' })).toBe(true);
    expect(lookAllows('Bash', { command: 'git status' })).toBe(true);
    for (const tool of ['suggest', 'project_state', 'read_session', 'read_notes', 'write_notes', 'find_notes', 'notify_me']) expect(lookAllows(`mcp__seshboard__${tool}`, {})).toBe(true);
  });
});
