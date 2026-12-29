import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normaliseMessage, type RawSessionMessage } from '../../claude/transcript.ts';
import { codexFirstPrompt, codexMessages, codexSubagentThread, diffEdits, shellCommand } from './codexEvents.ts';
import type { Turn } from './protocol.ts';

/** A made-up thread in the shapes `thread/turns/list` returns (codex-cli 0.167, `itemsView: 'full'`). */
const TURNS = JSON.parse(readFileSync(new URL('./fixtures/turns.json', import.meta.url), 'utf8')) as Turn[];
const [T1, T2, T3] = TURNS.map((t) => t.id);

const blocksOf = (messages: RawSessionMessage[]) => messages.map((m) => ({ role: m.type, uuid: m.uuid, blocks: normaliseMessage(m).blocks }));
const byUuid = (uuid: string) => blocksOf(codexMessages(TURNS)).find((m) => m.uuid === uuid);
const toolUse = (id: string) =>
  codexMessages(TURNS)
    .flatMap((m) => normaliseMessage(m).blocks)
    .find((b) => b.type === 'tool_use' && b.id === id);
const toolResult = (id: string) =>
  codexMessages(TURNS)
    .flatMap((m) => normaliseMessage(m).blocks)
    .find((b) => b.type === 'tool_result' && b.toolUseId === id);

describe('codexMessages', () => {
  it('turns prompts, reasoning and replies into transcript messages, leaving out what Codex injects', () => {
    expect(byUuid(`${T1}~item-1`)).toEqual({ role: 'user', uuid: `${T1}~item-1`, blocks: [{ type: 'text', text: 'Add logging to the worker\n\n[Image: /repo/screenshot.png]' }] });
    expect(byUuid(`${T1}~rs_01`)!.blocks).toEqual([{ type: 'thinking', text: '**Looking at the worker**' }]);
    expect(byUuid(`${T1}~item-2`)).toEqual({ role: 'assistant', uuid: `${T1}~item-2`, blocks: [{ type: 'text', text: 'Done. I added a logger to the worker.' }] });
  });

  it('gives every message a unique id that stays the same on the next read', () => {
    const uuids = codexMessages(TURNS).map((m) => m.uuid);
    expect(new Set(uuids).size).toBe(uuids.length);
    expect(codexMessages(TURNS)).toEqual(codexMessages(TURNS));
  });

  it('dates items by their own times, else by their turn', () => {
    const messages = codexMessages(TURNS);
    expect(messages.find((m) => m.uuid === `${T1}~item-1`)!.timestamp).toBe(new Date(1778592901000).toISOString());
    expect(messages.find((m) => m.uuid === `${T1}~call_read`)!.timestamp).toBe(new Date(1778592903000).toISOString());
    expect(messages.find((m) => m.uuid === `${T1}~call_read~result`)!.timestamp).toBe(new Date(1778592903040).toISOString());
    expect(messages.find((m) => m.uuid === `${T2}~item-1`)!.timestamp).toBe(new Date(1778593000 * 1000).toISOString());
  });

  it('shows a command that reads one file as a Read of it, and others as Bash without the shell around them', () => {
    expect(toolUse(`${T1}~call_read`)).toMatchObject({ name: 'Read', input: { file_path: '/repo/src/Worker.cs' } });
    expect(toolResult(`${T1}~call_read`)).toMatchObject({ isError: false, text: 'using System;\nclass Worker {}\n' });
    expect(toolUse(`${T1}~call_test`)).toMatchObject({ name: 'Bash', input: { command: "dotnet test --filter 'Worker'" } });
    // A non-zero exit code is a failure, as Claude Code's Bash shows one.
    expect(toolResult(`${T1}~call_test`)).toMatchObject({ isError: true, text: 'Failed: 1\n' });
  });

  it('shows file changes as Edit (MultiEdit for several hunks), Write and Delete cards, in one message', () => {
    const call = byUuid(`${T1}~call_patch`)!;
    expect(call.role).toBe('assistant');
    expect(call.blocks).toEqual([
      {
        type: 'tool_use',
        id: `${T1}~call_patch~0`,
        name: 'MultiEdit',
        input: {
          file_path: '/repo/src/Worker.cs',
          edits: [
            { old_string: 'using System;\nclass Worker {}', new_string: 'using System;\nusing Microsoft.Extensions.Logging;\nclass Worker {}' },
            { old_string: '    Run();', new_string: '    Run(logger);' },
          ],
        },
        truncated: false,
      },
      { type: 'tool_use', id: `${T1}~call_patch~1`, name: 'Write', input: { file_path: '/repo/src/Log.cs', content: 'static class Log {}\n' }, truncated: false },
      { type: 'tool_use', id: `${T1}~call_patch~2`, name: 'Delete', input: { file_path: '/repo/src/Old.cs' }, truncated: false },
    ]);
    expect(byUuid(`${T1}~call_patch~result`)!.blocks.map((b) => b.type === 'tool_result' && [b.toolUseId, b.text])).toEqual([
      [`${T1}~call_patch~0`, 'Updated /repo/src/Worker.cs'],
      [`${T1}~call_patch~1`, 'Created /repo/src/Log.cs'],
      [`${T1}~call_patch~2`, 'Deleted /repo/src/Old.cs'],
    ]);
    // One change keeps the item's id; a declined one is an error.
    expect(toolUse(`${T1}~call_rename`)).toMatchObject({ name: 'Edit', input: { file_path: '/repo/src/Program.cs', old_string: 'using Foo;\n', new_string: 'using Foo;\nusing Bar;\n' } });
    expect(toolResult(`${T1}~call_rename`)).toMatchObject({ isError: true, text: 'Declined' });
  });

  it('shows web searches, pages, MCP tools and plans with their cards', () => {
    expect(toolUse(`${T1}~ws_01`)).toMatchObject({ name: 'WebSearch', input: { query: 'serilog worker service', queries: ['serilog worker service', 'dotnet worker logging'] } });
    expect(toolUse(`${T1}~ws_02`)).toMatchObject({ name: 'WebFetch', input: { url: 'https://example.com/logging' } });
    expect(toolUse(`${T1}~call_mcp`)).toMatchObject({ name: 'mcp__docs__search', input: { q: 'ILogger' } });
    expect(toolResult(`${T1}~call_mcp`)).toMatchObject({ isError: false, text: 'ILogger<T> is the generic logger.' });
    expect(toolUse(`${T1}~plan-1`)).toMatchObject({ name: 'ExitPlanMode', input: { plan: '1. Add the logger\n2. Run the tests' } });
    expect(toolResult(`${T1}~plan-1`)).toBeUndefined();
  });

  it('shows a spawned agent as an Agent card, its report from a later call as its last result, and finds its thread', () => {
    expect(toolUse(`${T2}~call_spawn`)).toMatchObject({ name: 'Agent', input: { prompt: 'Review the logging change', model: 'gpt-5.5' } });
    const results = codexMessages(TURNS)
      .map((m) => ({ uuid: m.uuid, blocks: normaliseMessage(m).blocks }))
      .flatMap(({ uuid, blocks }) => blocks.flatMap((b) => (b.type === 'tool_result' && b.toolUseId === `${T2}~call_spawn` ? [[uuid, b.text, b.isError]] : [])));
    // The spawn's own result, then the report the wait heard, which the card shows (the last result wins).
    expect(results).toEqual([
      [`${T2}~call_spawn~result`, 'Agent started', false],
      [`${T2}~call_wait~report~019a0000-0000-7000-8000-00000000bbbb`, 'Looks good.', false],
    ]);
    expect(toolUse(`${T2}~call_wait`)).toMatchObject({ name: 'wait', input: { agents: ['019a0000-0000-7000-8000-00000000bbbb'] } });
    expect(codexSubagentThread(TURNS, `${T2}~call_spawn`)).toBe('019a0000-0000-7000-8000-00000000bbbb');
    expect(codexSubagentThread(TURNS, `${T2}~call_wait`)).toBeNull();
    expect(codexSubagentThread(TURNS, 'nope')).toBeNull();
  });

  it('shows compactions, stopped and failed turns as notices, and unknown items as generic cards', () => {
    const turn2 = blocksOf(codexMessages(TURNS)).filter((m) => m.uuid.startsWith(T2!));
    expect(turn2.find((m) => m.uuid === `${T2}~cc-1`)).toEqual({ role: 'system', uuid: `${T2}~cc-1`, blocks: [{ type: 'unknown', kind: 'compact_boundary' }] });
    expect(turn2.some((m) => m.uuid === `${T2}~sa-1`)).toBe(false);
    expect(toolUse(`${T2}~sl-1`)).toMatchObject({ name: 'sleep', input: { durationMs: 5000 } });
    // Nothing to show: left out.
    expect(turn2.some((m) => m.uuid === `${T2}~x-1`)).toBe(false);
    expect(turn2.at(-1)).toEqual({ role: 'user', uuid: `${T2}~end`, blocks: [{ type: 'text', text: '[Request interrupted by user]' }] });
    const last = blocksOf(codexMessages(TURNS)).at(-1);
    expect(last).toEqual({ role: 'system', uuid: `${T3}~end`, blocks: [{ type: 'text', text: 'Codex stopped with an error: Rate limit reached' }] });
  });

  it('leaves a running tool without a result, and ends one its turn left running as interrupted', () => {
    const running = { type: 'commandExecution', id: 'c', command: 'ls', cwd: '/r', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null };
    const spawn = { type: 'collabAgentToolCall', id: 's', tool: 'spawnAgent', status: 'inProgress', senderThreadId: 'a', receiverThreadIds: ['b'], prompt: 'Go', model: null };
    const plan = { type: 'plan', id: 'p', text: '1. Go' };
    const turn = (status: string) => ({ id: 't', items: [running, spawn, plan], itemsView: 'full', status, error: null, startedAt: 1, completedAt: null, durationMs: null }) as unknown as Turn;
    expect(codexMessages([turn('inProgress')]).map((m) => m.type)).toEqual(['assistant', 'assistant', 'assistant']);
    for (const status of ['interrupted', 'failed', 'completed']) {
      const blocks = codexMessages([turn(status)]).flatMap((m) => normaliseMessage(m).blocks);
      expect(blocks.filter((b) => b.type === 'tool_result').map((b) => b.type === 'tool_result' && [b.toolUseId, b.isError, b.text])).toEqual([
        ['t~c', true, 'Interrupted'],
        ['t~s', true, 'Interrupted'],
      ]);
    }
  });

  describe('commands as tool cards', () => {
    type Action = Record<string, unknown>;
    /** Codex's items for these commands, with the actions it parsed (as in its rollout files), run in /r. */
    /** Without a card's folder (`cwd`), tested on its own. `labels`: keep its `description` (its label), which the other tests leave out. */
    const cards = (rows: Array<[string, Action[], { exitCode?: number; status?: string }?]>, labels = false) => {
      const items = rows.map(([command, commandActions, over], i) => ({ type: 'commandExecution', id: `c${i}`, command, cwd: '/r', status: over?.status ?? 'completed', commandActions, aggregatedOutput: 'out', exitCode: over?.exitCode ?? 0, durationMs: 1 }));
      const turn = { id: 't', items, status: 'completed' } as unknown as Turn;
      const uses = codexMessages([turn]).flatMap((m) => normaliseMessage(m).blocks).filter((b) => b.type === 'tool_use');
      return uses.map((b) => {
        if (b.type !== 'tool_use') return false;
        const { description, cwd, ...rest } = b.input as Record<string, unknown>;
        return [b.name, labels && description !== undefined ? { ...rest, description } : rest];
      });
    };

    it('says where a command ran, for the files it names', () => {
      const card = (cwd: unknown, command = 'npm test', commandActions: object[] = []) => codexMessages([{ id: 't', items: [{ type: 'commandExecution', id: 'c', command, cwd, status: 'completed', commandActions, aggregatedOutput: '', exitCode: 0, durationMs: 1 }], status: 'completed' } as unknown as Turn]).flatMap((m) => normaliseMessage(m).blocks)[0];
      expect(card('/other/repo')).toMatchObject({ name: 'Bash', input: { command: 'npm test', cwd: '/other/repo' } });
      expect(card(null)).toMatchObject({ name: 'Bash', input: { command: 'npm test' } });
      expect((card(null) as { input: object }).input).not.toHaveProperty('cwd');
      expect(card('/other/repo', 'cat f.ts', [{ type: 'read' }])).toMatchObject({ name: 'Read', input: { cwd: '/other/repo' } });
      expect(card('/other/repo', 'rg -n tenants', [{ type: 'search' }])).toMatchObject({ name: 'Grep', input: { cwd: '/other/repo' } });
      expect(card('/other/repo', 'ls src', [{ type: 'listFiles' }])).toMatchObject({ name: 'LS', input: { path: '/other/repo/src', cwd: '/other/repo' } });
    });

    it('gives a Bash card a label when its command reads badly, and none when it reads well', () => {
      expect(
        cards(
          [
            ["/bin/zsh -lc 'COREPACK_HOME=/tmp/c pnpm biome:lint'", [{ type: 'unknown', cmd: 'x' }]],
            ["/bin/zsh -lc 'git status --short'", [{ type: 'unknown', cmd: 'x' }]],
          ],
          true,
        ),
      ).toEqual([
        ['Bash', { command: 'COREPACK_HOME=/tmp/c pnpm biome:lint', description: 'Run pnpm biome:lint' }],
        ['Bash', { command: 'git status --short' }],
      ]);
    });
    const read = (command: string, path = 'f.ts'): Action[] => [{ type: 'read', command, name: 'f.ts', path }];
    const search = (command: string): Action[] => [{ type: 'search', command, query: 'x', path: 'apps' }];

    it('shows a read of whole file or lines as Read with its range, and anything more as Bash', () => {
      expect(
        cards([
          ["/bin/zsh -lc 'cat f.ts'", read('cat f.ts')],
          ["/bin/zsh -lc \"sed -n '1,240p' apps/a.ts\"", read('x', 'apps/a.ts')],
          ["/bin/zsh -lc \"sed -n '10,20p' 'apps/a b.ts'\"", read('x', 'apps/a b.ts')],
          ["/bin/zsh -lc 'sed -n 5p /abs/f.ts'", read('x', '/abs/f.ts')],
          ["/bin/zsh -lc 'sed -n 7,\\$p f.ts'", read('x')],
          ["/bin/zsh -lc 'head -n 30 f.ts'", read('x')],
          ["/bin/zsh -lc 'head -5 f.ts'", read('x')],
          ["/bin/zsh -lc 'nl -ba f.ts | sed -n 1,80p'", read('x')],
          ["/bin/zsh -lc 'cat f.ts | head'", read('x')],
          // More than the card says.
          ["/bin/zsh -lc 'cat f.ts | grep x'", read('x')],
          ["/bin/zsh -lc \"cat f.ts | sed -n '55,210p;335,500p'\"", read('x')],
          ["/bin/zsh -lc 'cat f.ts > g.ts'", read('x')],
          ["/bin/zsh -lc 'cat f.ts; ls'", read('x')],
          ["/bin/zsh -lc 'cat -n f.ts'", read('x')],
          ["/bin/zsh -lc 'tail -n 5 f.ts'", read('x')],
          ["/bin/zsh -lc 'sed -i s/a/b/ f.ts'", read('x')],
          ["/bin/zsh -lc 'cat $F'", read('x')],
          ["/bin/zsh -lc 'cat *.ts'", read('x')],
        ]),
      ).toEqual([
        ['Read', { file_path: '/r/f.ts' }],
        ['Read', { file_path: '/r/apps/a.ts', offset: 1, limit: 240 }],
        ['Read', { file_path: '/r/apps/a b.ts', offset: 10, limit: 11 }],
        ['Read', { file_path: '/abs/f.ts', offset: 5, limit: 1 }],
        ['Read', { file_path: '/r/f.ts', offset: 7 }],
        ['Read', { file_path: '/r/f.ts', offset: 1, limit: 30 }],
        ['Read', { file_path: '/r/f.ts', offset: 1, limit: 5 }],
        ['Read', { file_path: '/r/f.ts', offset: 1, limit: 80 }],
        ['Read', { file_path: '/r/f.ts', offset: 1, limit: 10 }],
        ['Bash', { command: 'cat f.ts | grep x' }],
        ['Bash', { command: "cat f.ts | sed -n '55,210p;335,500p'" }],
        ['Bash', { command: 'cat f.ts > g.ts' }],
        ['Bash', { command: 'cat f.ts; ls' }],
        ['Bash', { command: 'cat -n f.ts' }],
        ['Bash', { command: 'tail -n 5 f.ts' }],
        ['Bash', { command: 'sed -i s/a/b/ f.ts' }],
        ['Bash', { command: 'cat $F' }],
        ['Bash', { command: 'cat *.ts' }],
      ]);
    });

    it('shows a search as Grep and a listing as LS', () => {
      expect(
        cards([
          [String.raw`/bin/zsh -lc 'rg -n '\''foo\(|bar'\'' apps/libraries'`, search('x')],
          ["/bin/zsh -lc 'rg -i -g *.ts foo'", search('x')],
          ["/bin/zsh -lc \"rg -l -g '*.ts' foo src\"", search('x')],
          ["/bin/zsh -lc 'grep -rn foo src'", search('x')],
          ["/bin/zsh -lc 'ls'", [{ type: 'listFiles', command: 'ls', path: null }]],
          ["/bin/zsh -lc 'ls -la apps'", [{ type: 'listFiles', command: 'ls', path: 'apps' }]],
          // More than the card says.
          ["/bin/zsh -lc 'rg foo | head -5'", search('x')],
          ["/bin/zsh -lc 'rg foo a b'", search('x')],
          ["/bin/zsh -lc 'rg -r bar foo'", search('x')],
          ["/bin/zsh -lc 'rg -A 3 foo'", search('x')],
          ["/bin/zsh -lc 'ls -R'", [{ type: 'listFiles', command: 'ls', path: null }]],
          ["/bin/zsh -lc 'ls a b'", [{ type: 'listFiles', command: 'ls', path: null }]],
        ]),
      ).toEqual([
        ['Grep', { pattern: String.raw`foo\(|bar`, path: '/r/apps/libraries', output_mode: 'content' }],
        ['Bash', { command: 'rg -i -g *.ts foo' }],
        ['Grep', { pattern: 'foo', path: '/r/src', glob: '*.ts', output_mode: 'files_with_matches' }],
        ['Grep', { pattern: 'foo', path: '/r/src', output_mode: 'content' }],
        ['LS', { path: '/r' }],
        ['LS', { path: '/r/apps' }],
        ['Bash', { command: 'rg foo | head -5' }],
        ['Bash', { command: 'rg foo a b' }],
        ['Bash', { command: 'rg -r bar foo' }],
        ['Bash', { command: 'rg -A 3 foo' }],
        ['Bash', { command: 'ls -R' }],
        ['Bash', { command: 'ls a b' }],
      ]);
    });

    it('keeps Bash for a second command a newline hides, and for odd whitespace', () => {
      const list = (command: string): Action[] => [{ type: 'listFiles', command, path: null }];
      expect(
        cards([
          ["/bin/zsh -lc 'ls\nwhoami'", list('ls')],
          ["/bin/zsh -lc 'rg foo\nmake'", search('x')],
          ["/bin/zsh -lc 'cat f.ts\r'", read('x')],
          ["/bin/zsh -lc 'cat f\\\n.ts'", read('x')],
          ['/bin/zsh -lc \'ls\u00a0x\'', list('ls')],
          ["/bin/zsh -lc 'ls\n'", list('ls')],
        ]),
      ).toEqual([
        ['Bash', { command: 'ls\nwhoami' }],
        ['Bash', { command: 'rg foo\nmake' }],
        ['Bash', { command: 'cat f.ts\r' }],
        ['Bash', { command: 'cat f\\\n.ts' }],
        ['Bash', { command: 'ls\u00a0x' }],
        ['LS', { path: '/r' }],
      ]);
    });

    it('cleans a path, and keeps Bash for one that climbs out, is empty or zsh expands', () => {
      const list = (command: string): Action[] => [{ type: 'listFiles', command, path: null }];
      expect(
        cards([
          ["/bin/zsh -lc 'cat ./src//a.ts'", read('x')],
          ["/bin/zsh -lc 'ls ./src/'", list('ls')],
          ["/bin/zsh -lc 'ls .'", list('ls')],
          ["/bin/zsh -lc 'rg foo .'", search('x')],
          ["/bin/zsh -lc 'cat ../x'", read('x')],
          ["/bin/zsh -lc 'cat src/../../x'", read('x')],
          ["/bin/zsh -lc 'ls ..'", list('ls')],
          ["/bin/zsh -lc \"rg foo ''\"", search('x')],
          ["/bin/zsh -lc \"ls ''\"", list('ls')],
          ["/bin/zsh -lc 'cat =ls'", read('x')],
          ["/bin/zsh -lc 'cat .'", read('x')],
        ]),
      ).toEqual([
        ['Read', { file_path: '/r/src/a.ts' }],
        ['LS', { path: '/r/src' }],
        ['LS', { path: '/r' }],
        ['Grep', { pattern: 'foo', output_mode: 'content' }],
        ['Bash', { command: 'cat ../x' }],
        ['Bash', { command: 'cat src/../../x' }],
        ['Bash', { command: 'ls ..' }],
        ['Bash', { command: "rg foo ''" }],
        ['Bash', { command: "ls ''" }],
        ['Bash', { command: 'cat =ls' }],
        ['Bash', { command: 'cat .' }],
      ]);
    });

    it('maps grep only when it is a recursive search ripgrep reads the same', () => {
      expect(
        cards([
          ["/bin/zsh -lc 'grep -rn foo src'", search('x')],
          ["/bin/zsh -lc 'grep -rni foo src'", search('x')],
          ["/bin/zsh -lc 'grep -n foo f.ts'", search('x')],
          ["/bin/zsh -lc 'grep -r foo'", search('x')],
          [String.raw`/bin/zsh -lc 'grep -rn '\''a\|b'\'' src'`, search('x')],
          ["/bin/zsh -lc \"grep -rn 'a|b' src\"", search('x')],
          ["/bin/zsh -lc \"grep -rn 'a+' src\"", search('x')],
          ["/bin/zsh -lc \"grep -rn 'f(' src\"", search('x')],
          ["/bin/zsh -lc \"rg 'a|b' src\"", search('x')],
        ]),
      ).toEqual([
        ['Grep', { pattern: 'foo', path: '/r/src', output_mode: 'content' }],
        ['Grep', { pattern: 'foo', path: '/r/src', '-i': true, output_mode: 'content' }],
        ['Bash', { command: 'grep -n foo f.ts' }],
        ['Bash', { command: 'grep -r foo' }],
        ['Bash', { command: String.raw`grep -rn 'a\|b' src` }],
        ['Bash', { command: "grep -rn 'a|b' src" }],
        ['Bash', { command: "grep -rn 'a+' src" }],
        ['Bash', { command: "grep -rn 'f(' src" }],
        ['Grep', { pattern: 'a|b', path: '/r/src', output_mode: 'content' }],
      ]);
    });

    it('keeps Bash for several actions and unknown ones', () => {
      expect(
        cards([
          ["/bin/zsh -lc 'cat f.ts'", [...read('x'), ...read('y')]],
          ["/bin/zsh -lc 'cat f.ts'", [{ type: 'unknown', command: 'cat f.ts' }]],
          ["/bin/zsh -lc 'cat f.ts'", [], undefined],
          // A search of a type Codex did not parse as one.
          ["/bin/zsh -lc 'rg foo'", read('x')],
        ]),
      ).toEqual([['Bash', { command: 'cat f.ts' }], ['Bash', { command: 'cat f.ts' }], ['Bash', { command: 'cat f.ts' }], ['Bash', { command: 'rg foo' }]]);
    });

    it('keeps the card of a command that failed, with the error as its result', () => {
      const item = (id: string, command: string, commandActions: Action[], over: Record<string, unknown>) => ({ type: 'commandExecution', id, command, cwd: '/r', commandActions, aggregatedOutput: 'out', durationMs: 1, ...over });
      const turn = {
        id: 't',
        status: 'completed',
        items: [
          item('a', "/bin/zsh -lc 'cat f.ts'", read('x'), { status: 'completed', exitCode: 1 }),
          item('b', "/bin/zsh -lc 'rg foo'", search('x'), { status: 'completed', exitCode: 1 }),
          item('c', "/bin/zsh -lc 'ls src'", [{ type: 'listFiles', command: 'ls src', path: 'src' }], { status: 'declined', exitCode: null }),
          item('d', "/bin/zsh -lc 'cat f.ts'", read('x'), { status: 'inProgress', exitCode: null, aggregatedOutput: null }), // left running by a finished turn: interrupted
        ],
      } as unknown as Turn;
      const blocks = codexMessages([turn]).flatMap((m) => normaliseMessage(m).blocks);
      expect(blocks.filter((b) => b.type === 'tool_use').map((b) => b.type === 'tool_use' && b.name)).toEqual(['Read', 'Grep', 'LS', 'Read']);
      expect(blocks.filter((b) => b.type === 'tool_result').map((b) => b.type === 'tool_result' && b.isError)).toEqual([true, true, true, true]);
    });

    it('unwraps a command the model wrapped in a shell again', () => {
      expect(cards([[`/bin/zsh -lc "/bin/zsh -lc 'sed -n 1,5p f.ts'"`, read('x')], [`/bin/zsh -lc "bash -lc 'git status'"`, []]])).toEqual([
        ['Read', { file_path: '/r/f.ts', offset: 1, limit: 5 }],
        ['Bash', { command: 'git status' }],
      ]);
    });
  });

  it('shows a rename without changes as a move', () => {
    const turn = { id: 't', status: 'completed', items: [{ type: 'fileChange', id: 'f', status: 'completed', changes: [{ path: '/r/a.ts', kind: { type: 'update', move_path: '/r/b.ts' }, diff: '' }] }] } as unknown as Turn;
    const blocks = codexMessages([turn]).flatMap((m) => normaliseMessage(m).blocks);
    expect(blocks[0]).toMatchObject({ type: 'tool_use', name: 'Move', input: { from: '/r/a.ts', to: '/r/b.ts' } });
    expect(blocks[1]).toMatchObject({ type: 'tool_result', isError: false, text: 'Moved /r/a.ts to /r/b.ts' });
  });

  it('never throws on data it does not expect', () => {
    const odd = [
      { id: 'a', items: [null, 3, { type: 'userMessage', content: 'not a list' }, { type: 'fileChange', id: 'f', changes: [{ kind: null }], status: 'completed' }, { type: 'mcpToolCall', id: 'm', arguments: 'x', result: { content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] }, status: 'completed' }] },
      { items: 'nope' },
      null,
    ] as unknown as Turn[];
    expect(() => codexMessages(odd)).not.toThrow();
    expect(() => codexFirstPrompt(odd)).not.toThrow();
    const mcp = codexMessages(odd).flatMap((m) => normaliseMessage(m).blocks).find((b) => b.type === 'tool_result' && b.toolUseId === 'a~m');
    expect(mcp).toMatchObject({ type: 'tool_result', images: [{ mediaType: 'image/png' }] });
  });

  it("keeps an MCP App's page and result on its call, from either of Codex's fields", () => {
    const result = { content: [{ type: 'text', text: '18°C' }], structuredContent: { temperature: 18 } };
    const call = (extra: object) => [{ id: 't', items: [{ type: 'mcpToolCall', id: 'm', server: 'weather', tool: 'forecast', arguments: { city: 'Ghent' }, result, status: 'completed', ...extra }] }] as unknown as Turn[];
    const app = (turns: Turn[]) => codexMessages(turns).flatMap((m) => normaliseMessage(m).blocks).find((b) => b.type === 'tool_use');
    expect(app(call({ mcpAppUi: { resourceUri: 'ui://weather/card', preferredModelDisplayMode: 'inline' } }))).toMatchObject({ name: 'mcp__weather__forecast', input: { city: 'Ghent' }, app: { server: 'weather', resourceUri: 'ui://weather/card', callId: 'm', result } });
    expect(app(call({ server: 'seshboard-browser', tool: 'snapshot' }))).toMatchObject({ name: 'mcp__browser__snapshot' });
    expect(app(call({ mcpAppUi: null, mcpAppResourceUri: 'ui://weather/card' }))).toMatchObject({ app: { resourceUri: 'ui://weather/card' } });
    // Only ui:// pages are apps.
    expect(app(call({ mcpAppResourceUri: 'https://example.com/card' }))).not.toHaveProperty('app');
    expect(app(call({}))).not.toHaveProperty('app');
  });
});

describe('codexFirstPrompt', () => {
  it('is the first prompt without the context Codex injects', () => {
    expect(codexFirstPrompt(TURNS)).toBe('Add logging to the worker\n\n[Image: /repo/screenshot.png]');
    expect(codexFirstPrompt([])).toBeUndefined();
  });

  it('adds a mention or a skill only when the text does not have it', () => {
    const turn = (content: unknown[]) => [{ id: 't', items: [{ type: 'userMessage', id: 'u', content }] }] as unknown as Turn[];
    expect(codexFirstPrompt(turn([{ type: 'text', text: 'Use $lint here' }, { type: 'skill', name: 'lint', path: '/s/lint/SKILL.md' }]))).toBe('Use $lint here');
    expect(codexFirstPrompt(turn([{ type: 'text', text: 'Look at' }, { type: 'mention', name: 'a.ts', path: '/r/a.ts' }]))).toBe('Look at\n@/r/a.ts');
    expect(codexFirstPrompt(turn([{ type: 'text', text: '# AGENTS.md instructions for /r\n\n<INSTRUCTIONS>x</INSTRUCTIONS>' }]))).toBeUndefined();
  });
});

describe('shellCommand', () => {
  it('unwraps only a login shell running one quoted word', () => {
    expect(shellCommand("/bin/zsh -lc 'cat src/Worker.cs'")).toBe('cat src/Worker.cs');
    expect(shellCommand("/bin/bash -lc 'echo '\\''hi'\\'''")).toBe("echo 'hi'");
    expect(shellCommand('/bin/zsh -lc ls')).toBe('ls');
    expect(shellCommand("/bin/zsh -lc 'a' 'b'")).toBe("/bin/zsh -lc 'a' 'b'");
    expect(shellCommand('/bin/zsh -lc "echo $HOME"')).toBe('/bin/zsh -lc "echo $HOME"');
    expect(shellCommand('git status')).toBe('git status');
    expect(shellCommand(`/bin/zsh -lc '/bin/bash -lc "echo hi"'`)).toBe('echo hi');
    expect(shellCommand(`/bin/zsh -lc "/bin/zsh -lc 'git status'"`)).toBe('git status');
  });
});

describe('diffEdits', () => {
  it('turns hunks into before and after text, past headers and markers', () => {
    expect(diffEdits('--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n')).toEqual([{ old_string: 'a\nb', new_string: 'a\nc' }]);
    // An empty line in a hunk is a blank context line.
    expect(diffEdits('@@ -1,3 +1,3 @@\n a\n\n-b\n+c\n')).toEqual([{ old_string: 'a\n\nb', new_string: 'a\n\nc' }]);
    expect(diffEdits('@@\n-x\n+y\n')).toEqual([{ old_string: 'x', new_string: 'y' }]);
    expect(diffEdits('')).toEqual([]);
  });

  it('keeps a change to only the last newline', () => {
    expect(diffEdits('@@ -1 +1 @@\n-x\n\\ No newline at end of file\n+x\n')).toEqual([{ old_string: 'x', new_string: 'x\n' }]);
    // The marker after an added line: only the new side ends without one.
    expect(diffEdits('@@ -1,2 +1,2 @@\n a\n-b\n+c\n\\ No newline at end of file\n')).toEqual([{ old_string: 'a\nb\n', new_string: 'a\nc' }]);
  });

  it('reads CRLF diffs without their carriage returns, blank context lines included', () => {
    expect(diffEdits('@@ -1,3 +1,3 @@\r\n a\r\n\r\n-b\r\n+c\r\n')).toEqual([{ old_string: 'a\n\nb', new_string: 'a\n\nc' }]);
  });
});

describe('a review in the thread', () => {
  const turn = (items: unknown[]) => ({ id: 'r1', items, itemsView: 'full', status: 'completed', error: null, startedAt: 1, completedAt: 2, durationMs: 1 }) as unknown as Turn;
  const texts = (turns: Turn[]) => codexMessages(turns).flatMap((m) => normaliseMessage(m).blocks).filter((b) => b.type === 'text').map((b) => (b as { text: string }).text);

  it("shows the review's findings once, though Codex gives them as the review's end and as its message", () => {
    const findings = 'Review comment:\n\n- [P2] Replace the placeholder';
    const items = [{ type: 'enteredReviewMode', id: 'a', review: 'current changes' }, { type: 'exitedReviewMode', id: 'b', review: findings }, { type: 'agentMessage', id: 'c', text: findings }, { type: 'agentMessage', id: 'd', text: 'Anything else?' }];
    expect(texts([turn(items)])).toEqual(['Review started: current changes', 'Review finished', findings, 'Anything else?']);
  });

  it('keeps a message that is not the findings', () => {
    const items = [{ type: 'exitedReviewMode', id: 'b', review: 'Found two things.' }, { type: 'agentMessage', id: 'c', text: 'Different words.' }];
    expect(texts([turn(items)])).toEqual(['Review finished', 'Found two things.', 'Different words.']);
  });
});
