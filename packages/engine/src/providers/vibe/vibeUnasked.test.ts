import { describe, expect, it } from 'vitest';
import { vibeCommandReadsOnly, vibeRanUnasked, vibeReadsOnly } from './vibeUnasked.ts';

/** An `effect` entry as Vibe 3.2.3 leaves it once the tool ran (`fixtures/liveTurn.json`). */
const effect = (toolName: string, input: Record<string, unknown>, approvalSource: string | null, extra: Record<string, unknown> = {}) => ({
  id: 'effect-1',
  type: 'effect',
  title: toolName,
  detail: { toolName, input, ...extra },
  state: { status: 'completed', decision: 'execute', approvalType: 'always', ...(approvalSource ? { approvalSource } : {}) },
});

describe('vibeCommandReadsOnly', () => {
  it("takes Vibe's own readers, piped and chained, and git's reads", () => {
    for (const line of ['ls', 'ls -la src', 'cat a.txt | wc -l', 'grep -rn "a|b" src && head -5 x', "grep 'end$' f", 'find . -name "*.ts"', 'git status', 'git log --oneline -5', 'sort -u a', 'uniq a']) expect(vibeCommandReadsOnly(line), line).toBe(true);
  });

  it('refuses anything that writes, runs or expands', () => {
    for (const line of ['rm -rf x', 'echo hi > a.txt', 'cat a > b', 'ls; rm x', 'ls | xargs rm', 'find . -delete', 'find . -exec rm {} ;', 'sort -o out a', 'sort -uo out a', 'uniq a b', 'less -o log a', 'date -s 1', 'ls $(rm x)', 'ls `rm x`', 'cat "$HOME"', 'ls &', 'FOO=1 ls', 'find . *', 'git commit -m x', 'git log --output=x', "ls 'open", 'npm test', '']) expect(vibeCommandReadsOnly(line), line).toBe(false);
  });
});

describe('vibeReadsOnly', () => {
  it("is a reader, Vibe's to-dos, a skill, a question, its explore subagent; never an unknown tool", () => {
    expect(vibeReadsOnly({ name: 'Read', input: { file_path: 'a' } })).toBe(true);
    expect(vibeReadsOnly({ name: 'TodoWrite', input: {} })).toBe(true);
    expect(vibeReadsOnly({ name: 'Agent', input: { subagent_type: 'explore' } })).toBe(true);
    expect(vibeReadsOnly({ name: 'Agent', input: { subagent_type: 'default' } })).toBe(false);
    expect(vibeReadsOnly({ name: 'Write', input: { file_path: 'a' } })).toBe(false);
    expect(vibeReadsOnly({ name: 'WebFetch', input: { url: 'https://x' } })).toBe(false);
    expect(vibeReadsOnly({ name: 'mcp__db__drop', input: {} })).toBe(false);
    expect(vibeReadsOnly({ name: 'file_system.something_new', input: {} })).toBe(false);
  });
});

describe('vibeRanUnasked', () => {
  it('names a tool that changes something and ran on Vibe’s own config or bypass', () => {
    expect(vibeRanUnasked(effect('file_system.write_file', { path: 'a.txt', content: 'x' }, 'config', { kind: 'file_write' }))).toBe('Write');
    expect(vibeRanUnasked(effect('file_system.bash', { command: 'rm a.txt' }, 'bypass', { kind: 'shell' }))).toBe('Bash');
  });

  it('lets through a read, a call you answered, one that never ran, and one still running', () => {
    expect(vibeRanUnasked(effect('file_system.bash', { command: 'ls' }, 'config', { kind: 'shell' }))).toBeNull();
    expect(vibeRanUnasked(effect('file_system.write_file', { path: 'a' }, 'user', { kind: 'file_write' }))).toBeNull();
    expect(vibeRanUnasked({ ...effect('file_system.write_file', { path: 'a' }, 'config'), state: { status: 'skipped', decision: 'skip', approvalSource: 'config' } })).toBeNull();
    expect(vibeRanUnasked({ ...effect('file_system.write_file', { path: 'a' }, null), state: { status: 'running' } })).toBeNull();
    expect(vibeRanUnasked({ id: 'm', type: 'message', role: 'assistant' })).toBeNull();
  });

  it('asks the caller what else it allows', () => {
    expect(vibeRanUnasked(effect('mcp_look.suggest', {}, 'config'), (tool) => tool === 'mcp_look.suggest')).toBeNull();
  });
});
