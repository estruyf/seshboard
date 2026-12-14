import { describe, expect, it } from 'vitest';
import { plainRepo } from '../../system/testing.ts';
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
    for (const line of ["grep '#' f", 'sort -k2 a', 'ls', 'ls -la src', 'cat a.txt | wc -l', 'grep -rn "a|b" src && head -5 x', "grep 'end$' f", 'find . -name "*.ts"', 'sort -u a', 'uniq a']) expect(vibeCommandReadsOnly(line, 'darwin'), line).toBe(true);
    const repo = plainRepo();
    for (const line of ['git status', 'git log --oneline -5']) expect(vibeCommandReadsOnly(line, 'darwin', repo), line).toBe(true);
  });

  it('refuses a git read with no folder, whose config it cannot check', () => {
    expect(vibeCommandReadsOnly('git status', 'darwin')).toBe(false);
  });

  it('refuses anything that writes, runs or expands', () => {
    for (const line of ['rm -rf x', 'echo hi > a.txt', 'cat a > b', 'ls; rm x', 'ls | xargs rm', 'find . -delete', 'find . -exec rm {} ;', 'sort -o out a', 'sort -uo out a', 'uniq a b', 'uniq -- a -b', 'less -o log a', 'date -s 1', 'ls $(rm x)', 'ls `rm x`', 'cat "$HOME"', 'ls &', 'FOO=1 ls', 'find . *', 'git commit -m x', 'git log --output=x', "ls 'open", 'npm test', '']) expect(vibeCommandReadsOnly(line, 'darwin'), line).toBe(false);
  });

  it('refuses a comment, whose quote would hide the commands after it', () => {
    expect(vibeCommandReadsOnly("ls #'\nrm -rf src\n#'", 'darwin')).toBe(false);
    expect(vibeCommandReadsOnly('ls #"\nrm -rf src\n#"', 'darwin')).toBe(false);
    expect(vibeCommandReadsOnly('ls # just a note', 'darwin')).toBe(false);
  });

  it('refuses an option that runs a program or writes, by its shortest prefix too', () => {
    for (const line of ["date '+touch pwned%n' | sort -S 1 --compress-program=sh", 'sort --co=sh a', 'sort --out=x a', 'less --log=x a', 'less --LOG-FILE=x a', "less '+!rm x' a", 'file --comp a', 'date --se=1']) expect(vibeCommandReadsOnly(line, 'darwin'), line).toBe(false);
  });

  it('refuses a pager, whose lesskey can run any command, and the readers that can set the clock or run decompressors', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      for (const line of ["less --lesskey-content='#env\nLESSOPEN=|touch pwned %s' README.md", 'less -k x a', 'less --lesskey-src=x a', 'more a', 'date', 'file a']) expect(vibeCommandReadsOnly(line, platform), `${platform}: ${line}`).toBe(false);
    }
  });

  it('refuses an option a backslash hides, as bash takes it off', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      for (const line of ['find . \\-delete', 'sort \\--co=sh f', 'sort \\-o out a', 'find . -\\exec x']) expect(vibeCommandReadsOnly(line, platform), `${platform}: ${line}`).toBe(false);
    }
    // A Windows path keeps its backslashes.
    expect(vibeCommandReadsOnly('type src\\app\\a.ts', 'win32')).toBe(true);
    expect(vibeCommandReadsOnly('find src\\app -name a.ts', 'win32')).toBe(true);
  });

  it('on Windows takes only one command of plain words', () => {
    for (const line of ['type a.txt', 'dir src', 'findstr /s foo *.ts']) expect(vibeCommandReadsOnly(line, 'win32'), line).toBe(true);
    expect(vibeCommandReadsOnly('git status', 'win32', plainRepo())).toBe(true);
    for (const line of ["type 'a & del x'", 'type "a" & del x', 'type a | more', 'type a; del x', 'type %TEMP%', 'type a^&b', 'type `$(rm x)', 'type @a', 'del x']) expect(vibeCommandReadsOnly(line, 'win32'), line).toBe(false);
  });
});

describe('vibeReadsOnly', () => {
  it("is a reader, Vibe's to-dos, a skill, a question, its explore subagent; never an unknown tool", () => {
    expect(vibeReadsOnly({ name: 'Read', input: { file_path: 'a' } }, null)).toBe(true);
    expect(vibeReadsOnly({ name: 'TodoWrite', input: {} }, null)).toBe(true);
    expect(vibeReadsOnly({ name: 'Agent', input: { subagent_type: 'explore' } }, null)).toBe(true);
    expect(vibeReadsOnly({ name: 'Agent', input: { subagent_type: 'default' } }, null)).toBe(false);
    expect(vibeReadsOnly({ name: 'Write', input: { file_path: 'a' } }, null)).toBe(false);
    expect(vibeReadsOnly({ name: 'WebFetch', input: { url: 'https://x' } }, null)).toBe(false);
    expect(vibeReadsOnly({ name: 'mcp__db__drop', input: {} }, null)).toBe(false);
    expect(vibeReadsOnly({ name: 'file_system.something_new', input: {} }, null)).toBe(false);
  });
});

describe('vibeRanUnasked', () => {
  it('names a tool that changes something and ran on Vibe’s own config or bypass', () => {
    expect(vibeRanUnasked(effect('file_system.write_file', { path: 'a.txt', content: 'x' }, 'config', { kind: 'file_write' }))).toBe('Write');
    expect(vibeRanUnasked(effect('file_system.bash', { command: 'rm a.txt' }, 'bypass', { kind: 'shell' }))).toBe('Bash');
  });

  it('counts any source but an answered callback as unasked', () => {
    expect(vibeRanUnasked(effect('file_system.write_file', { path: 'a' }, 'something-new', { kind: 'file_write' }))).toBe('Write');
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
