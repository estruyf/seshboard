import { describe, expect, it } from 'vitest';
import { vibeFirstPrompt, vibeItemId, vibeMessages, vibeToolCard } from './vibeEvents.ts';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import type { HistoryItem } from './vibeProtocol.ts';

const message = (id: string, turnId: string, role: 'user' | 'assistant', text: string, at = 1_762_400_000_000): HistoryItem => ({ id, turnId, createdAt: at, type: 'message', role, content: [{ type: 'text', text }] });

const effect = (id: string, turnId: string, toolName: string, input: unknown, status: string, outputText = '', at = 1_762_400_000_000): HistoryItem => ({ id, turnId, createdAt: at, type: 'effect', detail: { toolName, input }, state: { status, outputText } });

const firstBlock = (m: RawSessionMessage) => (m.message as { content: Array<{ type: string }> }).content[0]!;

const messages = (...items: HistoryItem[]) => vibeMessages(items, null);

describe('vibeMessages', () => {
  it('turns prompts and replies into user and assistant messages, with the session model on the replies', () => {
    const out = vibeMessages([message('a1', 't1', 'user', 'Fix the parser'), message('a2', 't1', 'assistant', 'Done.')], 'mistral-large-latest');
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ type: 'user', uuid: 't1~a1', message: { role: 'user', content: [{ type: 'text', text: 'Fix the parser' }] }, timestamp: new Date(1_762_400_000_000).toISOString() });
    expect(out[1]).toMatchObject({ type: 'assistant', uuid: 't1~a2', message: { role: 'assistant', model: 'mistral-large-latest', content: [{ type: 'text', text: 'Done.' }] } });
  });

  it('says which turn each message is in, a call and its result too', () => {
    const out = messages(message('a1', 't1', 'user', 'Fix it'), effect('c1', 't1', 'file_system.bash', { command: 'ls' }, 'completed', 'x'), message('a2', 't2', 'user', 'Stop, this first'));
    expect(out.map((m) => m.turn)).toEqual(['t1', 't1', 't1', 't2']);
  });

  it("joins a message's text blocks, and skips empty ones", () => {
    const out = messages({ id: 'a1', turnId: 't1', createdAt: 1, type: 'message', role: 'assistant', content: [{ type: 'text', text: 'One' }, { type: 'text', text: '' }, { type: 'text', text: 'Two' }] } as HistoryItem);
    expect(out[0]!.message).toMatchObject({ content: [{ type: 'text', text: 'One' }, { type: 'text', text: 'Two' }] });
  });

  it('maps the shell tools to Bash, a file read to Read, an edit to Edit, a write to Write and grep to Grep, by exact name', () => {
    const out = messages(
      effect('c1', 't1', 'file_system.bash', { command: 'ls -la' }, 'completed', 'total 0'),
      effect('c2', 't2', 'read_file', { file_path: '/work/app/index.ts' }, 'completed', 'export {}'),
      effect('c3', 't3', 'edit', { file_path: '/work/app/index.ts', old_string: 'a', new_string: 'b' }, 'completed', 'Updated /work/app/index.ts'),
      effect('c4', 't4', 'git_bash', { command: 'git status' }, 'completed', 'clean'),
      effect('c5', 't5', 'powershell', { command: 'dir' }, 'completed', 'ok'),
      effect('c6', 't6', 'file_system.write_file', { file_path: '/work/app/new.ts', content: 'export {}' }, 'completed', 'Wrote /work/app/new.ts'),
      effect('c7', 't7', 'file_system.grep', { pattern: 'total', path: 'src' }, 'completed', 'src/total.ts:1'),
    );
    expect(firstBlock(out[0]!)).toMatchObject({ type: 'tool_use', name: 'Bash', input: { command: 'ls -la' } });
    expect(firstBlock(out[2]!)).toMatchObject({ type: 'tool_use', name: 'Read', input: { file_path: '/work/app/index.ts' } });
    expect(firstBlock(out[4]!)).toMatchObject({ type: 'tool_use', name: 'Edit', input: { file_path: '/work/app/index.ts', old_string: 'a', new_string: 'b' } });
    expect(firstBlock(out[6]!)).toMatchObject({ type: 'tool_use', name: 'Bash', input: { command: 'git status' } });
    expect(firstBlock(out[8]!)).toMatchObject({ type: 'tool_use', name: 'Bash', input: { command: 'dir' } });
    expect(firstBlock(out[10]!)).toMatchObject({ type: 'tool_use', name: 'Write', input: { file_path: '/work/app/new.ts', content: 'export {}' } });
    expect(firstBlock(out[12]!)).toMatchObject({ type: 'tool_use', name: 'Grep', input: { pattern: 'total', path: 'src' } });
  });

  it('maps nothing by substring: a name that only contains a word keeps Vibe\'s generic card', () => {
    const out = messages(effect('c1', 't1', 'file_system.read_thread', { path: '/work/threads/1' }, 'completed', 'ok'), effect('c2', 't2', 'file_system.editor', { path: '/work/app' }, 'completed', 'ok'));
    expect(firstBlock(out[0]!)).toMatchObject({ type: 'tool_use', name: 'file_system.read_thread' });
    expect(firstBlock(out[2]!)).toMatchObject({ type: 'tool_use', name: 'file_system.editor' });
  });

  it('leaves an effect without a time without a timestamp, and never stamps it 0', () => {
    const out = messages(
      { id: 'c1', turnId: 't1', type: 'effect', detail: { toolName: 'file_system.bash', input: { command: 'ls' } }, state: { status: 'completed', outputText: 'ok' } } as HistoryItem,
      effect('c2', 't2', 'file_system.bash', { command: 'ls' }, 'completed', 'ok', 1_762_400_000_000),
    );
    expect(out[0]!.timestamp).toBeUndefined();
    expect(out[2]!.timestamp).toBe(new Date(1_762_400_000_000).toISOString());
    expect(out.filter((m) => m.timestamp === '1970-01-01T00:00:00.000Z')).toEqual([]);
  });

  it('leaves a running call without its result, and marks a failed one', () => {
    const out = messages(effect('c1', 't1', 'file_system.bash', { command: 'nope' }, 'running'), effect('c2', 't2', 'file_system.bash', { command: 'nope' }, 'failed', 'exit 1'));
    expect(out).toHaveLength(3);
    expect(firstBlock(out[1]!)).toMatchObject({ type: 'tool_use', name: 'Bash' });
    expect(firstBlock(out[2]!)).toMatchObject({ type: 'tool_result', is_error: true, content: 'exit 1' });
  });

  it('holds a call waiting on approval as running, with no result yet', () => {
    const out = messages(effect('c1', 't1', 'file_system.bash', { command: 'rm x' }, 'blocked'));
    expect(out).toHaveLength(1);
    expect(firstBlock(out[0]!)).toMatchObject({ type: 'tool_use', name: 'Bash' });
  });

  it("shows a failed call's error, and why a call was cancelled or skipped, as errors", () => {
    const failed = { ...effect('c1', 't1', 'file_system.bash', { command: 'nope' }, 'failed'), state: { status: 'failed', error: { message: 'Command not found' }, outputText: '' } } as HistoryItem;
    const partial = { ...effect('c2', 't2', 'file_system.bash', { command: 'nope' }, 'failed', 'half'), state: { status: 'failed', error: { message: 'Timed out' }, outputText: 'half' } } as HistoryItem;
    const cancelled = { ...effect('c3', 't3', 'file_system.bash', { command: 'x' }, 'cancelled'), state: { status: 'cancelled', reason: 'Turn interrupted' } } as HistoryItem;
    const skipped = { ...effect('c4', 't4', 'file_system.bash', { command: 'x' }, 'skipped'), state: { status: 'skipped', reason: 'Denied by the user' } } as HistoryItem;
    const out = messages(failed, partial, cancelled, skipped);
    expect(out.filter((m) => m.type === 'user').map((m) => firstBlock(m))).toMatchObject([
      { type: 'tool_result', is_error: true, content: 'Command not found' },
      { type: 'tool_result', is_error: true, content: 'half\nTimed out' },
      { type: 'tool_result', is_error: true, content: 'Turn interrupted' },
      { type: 'tool_result', is_error: true, content: 'Denied by the user' },
    ]);
  });

  it('leaves system entries out of the transcript, and out of the first prompt', () => {
    const system = { id: 's1', turnId: 't1', createdAt: 1, type: 'message', role: 'system', content: [{ type: 'text', text: 'You are Vibe.' }] } as HistoryItem;
    expect(messages(system, message('a1', 't1', 'user', 'Hi')).map((m) => m.uuid)).toEqual(['t1~a1']);
    expect(vibeFirstPrompt([system, message('a1', 't1', 'user', 'Hi')])).toBe('Hi');
  });

  it("keeps another tool as the generic card, named after Vibe's tool", () => {
    const out = messages(effect('c1', 't1', 'web.search', { query: 'mistral' }, 'completed', 'found'));
    expect(firstBlock(out[0]!)).toMatchObject({ type: 'tool_use', name: 'web.search', input: { query: 'mistral' } });
  });

  it("reads loosely: a shape it doesn't know is left out, and none of it throws", () => {
    const items = [null, {}, { type: 'someday' }, { id: 'x', type: 'message' }, { id: 'y', type: 'effect' }, { id: 'z', type: 'effect', detail: {} }, 'text'] as unknown as HistoryItem[];
    expect(vibeMessages(items, null)).toEqual([]);
  });

  it('gives an entry without a unique id a stable place of its own', () => {
    const out = messages(message('a1', 't1', 'user', 'One'), message('a1', 't1', 'assistant', 'Two'));
    expect(out[0]!.uuid).not.toBe(out[1]!.uuid);
    expect(out[0]!.uuid).toBe(vibeItemId('t1', 'a1'));
    expect(out[1]!.uuid).toBe(`${vibeItemId('t1', 'a1')}~1`);
  });
});

/** An entry as Vibe 3.2.3 writes it (checked live), with only what the converter reads. */
const entry = (type: string, id: string, rest: Record<string, unknown>): HistoryItem => ({ id, turnId: 't1', createdAt: 1_762_400_000_000, type, ...rest }) as unknown as HistoryItem;
const kindOf = (id: string, toolName: string, kind: string, input: unknown, state: Record<string, unknown>, extra: Record<string, unknown> = {}) => entry('effect', id, { detail: { toolName, kind, input, ...extra }, state });
const done = (outputText: string, display: Record<string, unknown> = {}, output: unknown = null) => ({ status: 'completed', outputText, output, display: { success: true, ...display } });

describe('vibeMessages: tool cards as Claude Code\'s', () => {
  const blocks = (m: RawSessionMessage) => (m.message as { content: Array<Record<string, unknown>> }).content;

  it('shows the to-do list as TodoWrite, without a cancelled item, and a read list from its output', () => {
    const written = kindOf('d1', 'vibe.todo', 'todo', { action: 'write', todos: [{ id: '1', content: 'Load the skill', status: 'in_progress', priority: 'medium' }, { id: '2', content: 'Drop it', status: 'cancelled' }] }, done('{"verb":"Updated"}', { verb: 'Updated', message: '2 todos' }));
    const read = kindOf('d2', 'vibe.todo', 'todo', { action: 'read', todos: null }, done('', { verb: 'Read', message: '1 todo' }, { todos: [{ id: '1', content: 'Fetch it', status: 'pending', priority: 'low' }] }));
    const out = messages(written, read);
    expect(blocks(out[0]!)[0]).toMatchObject({ name: 'TodoWrite', input: { todos: [{ content: 'Load the skill', status: 'in_progress', activeForm: 'Load the skill' }] } });
    expect(blocks(out[1]!)[0]).toMatchObject({ type: 'tool_result', content: 'Updated 2 todos', is_error: false });
    expect(blocks(out[2]!)[0]).toMatchObject({ name: 'TodoWrite', input: { todos: [{ content: 'Fetch it', status: 'pending' }] } });
  });

  it('shows web fetch and web search as WebFetch and WebSearch, whatever the tool is called, with the page or the answer as the result', () => {
    const fetch = kindOf('w1', 'connector_web_search.open_url', 'web_fetch', { url: 'https://example.com', timeout: null }, done('{"url":"https://example.com","content":"Example Domain"}', {}, { url: 'https://example.com', content: 'Example Domain' }));
    const search = kindOf('w2', 'connector_web_search.search', 'web_search', { query: 'mistral vibe' }, done('{}', {}, { query: 'mistral vibe', answer: 'A coding agent.', sources: [{ title: 'Vibe', url: 'https://example.com/vibe' }] }));
    const out = messages(fetch, search);
    expect(blocks(out[0]!)[0]).toMatchObject({ name: 'WebFetch', input: { url: 'https://example.com' } });
    expect(blocks(out[1]!)[0]).toMatchObject({ content: 'Example Domain' });
    expect(blocks(out[2]!)[0]).toMatchObject({ name: 'WebSearch', input: { query: 'mistral vibe' } });
    expect(blocks(out[3]!)[0]).toMatchObject({ content: 'A coding agent.\n\nSources:\n- Vibe: https://example.com/vibe' });
  });

  it('shows a skill as Skill with its own line, not the skill\'s whole text', () => {
    const out = messages(kindOf('s1', 'skill', 'skill', { name: 'greet' }, done('<skill_content name="greet">…</skill_content>', { verb: 'Loaded', message: 'skill: greet' })));
    expect(blocks(out[0]!)[0]).toMatchObject({ name: 'Skill', input: { skill: 'greet' } });
    expect(blocks(out[1]!)[0]).toMatchObject({ content: 'Loaded skill: greet' });
  });

  it('shows a spawned subagent as an Agent card, and its report as that card\'s later result', () => {
    const spawn = kindOf('a1', 'agents.spawn', 'subagent', { task: 'List the files', agent: 'generic' }, done('', { message: 'Started lister' }), { childSessionId: 'child-1', agentName: 'lister' });
    const report = entry('agent_result', 'agent-result-1', { agentPath: '/root/lister', childSessionId: 'child-1', outcome: 'completed', output: 'a.txt' });
    const out = messages(spawn, report);
    expect(blocks(out[0]!)[0]).toMatchObject({ name: 'Agent', input: { description: 'lister', prompt: 'List the files', subagent_type: 'generic' } });
    expect(blocks(out[1]!)[0]).toMatchObject({ content: 'Started lister' });
    expect(out[2]).toMatchObject({ type: 'user', uuid: 't1~agent-result-1~report' });
    expect(blocks(out[2]!)[0]).toMatchObject({ type: 'tool_result', tool_use_id: 't1~a1', content: 'a.txt', is_error: false });
  });

  it('shows the report of an agent whose spawn it never saw as a note, and a failed one as an error', () => {
    const lone = entry('agent_result', 'r1', { agentPath: '/root/lister', childSessionId: 'child-9', outcome: 'completed', output: 'a.txt' });
    expect(messages(lone)[0]).toMatchObject({ type: 'system', message: { content: [{ type: 'text', text: 'lister finished: a.txt' }] } });
    const spawn = kindOf('a1', 'agents.spawn', 'subagent', { task: 'x', agent: 'generic' }, done(''), { childSessionId: 'child-1' });
    const failed = entry('agent_result', 'r2', { agentPath: '/root/x', childSessionId: 'child-1', outcome: 'failed', message: 'Boom', output: null });
    expect(blocks(messages(spawn, failed).at(-1)!)[0]).toMatchObject({ is_error: true, content: 'Boom' });
  });

  it('names an MCP server\'s tool as Claude Code does, with its input', () => {
    const out = messages(kindOf('m1', 'mcp_echo.say', 'tool', { word: 'pear' }, done('echo: pear')));
    expect(blocks(out[0]!)[0]).toMatchObject({ name: 'mcp__echo__say', input: { word: 'pear' } });
    expect(blocks(out[1]!)[0]).toMatchObject({ content: 'echo: pear' });
    expect(vibeToolCard('mcp_seshboard.start_session', {}).name).toBe('mcp__seshboard__start_session');
    // Vibe's own generic tools keep their names.
    expect(vibeToolCard('search_tool_functions', { mode: 'best_match' }, { kind: 'tool' }).name).toBe('search_tool_functions');
  });

  it('takes a batch edit as MultiEdit and a single one as Edit, from the kind', () => {
    const batch = kindOf('e1', 'edit', 'file_edit', { file_path: '/w/a.ts', changes: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd', replace_all: true }] }, done('ok'));
    const out = messages(batch);
    expect(blocks(out[0]!)[0]).toMatchObject({ name: 'MultiEdit', input: { file_path: '/w/a.ts', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd', replace_all: true }] } });
  });

  it('maps a question the model asked to AskUserQuestion', () => {
    const q = vibeToolCard('ask_user_question', { questions: [{ question: 'Which one?', header: 'Pick', options: [{ label: 'A' }, { label: 'B', description: 'second' }] }] }, { kind: 'user_question' });
    expect(q).toMatchObject({ name: 'AskUserQuestion', input: { questions: [{ question: 'Which one?', header: 'Pick', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: 'second' }] }] } });
  });
});

describe('vibeMessages: thinking, images, checkpoints and notices', () => {
  const blocks = (m: RawSessionMessage) => (m.message as { content: Array<Record<string, unknown>> }).content;

  it('shows reasoning as a thinking block with the session model, and leaves an empty or discarded one out', () => {
    const out = vibeMessages([entry('reasoning', 'r1', { text: 'Start with todo.', summary: [] }), entry('reasoning', 'r2', { text: '  ', summary: [] }), entry('reasoning', 'r3', { text: 'Gone', outcome: { type: 'discarded', cause: 'retry' } }), entry('reasoning', 'r4', { text: '', summary: ['One', 'Two'] })], 'mistral-large');
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ type: 'assistant', uuid: 't1~r1', message: { model: 'mistral-large', content: [{ type: 'thinking', thinking: 'Start with todo.' }] } });
    expect(blocks(out[1]!)[0]).toMatchObject({ thinking: 'One\n\nTwo' });
  });

  it('shows a pasted image in a prompt (inline as an image, a file as a note), also without any text', () => {
    const out = messages(
      entry('message', 'u1', { role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'image', attachment: { source: { kind: 'inline', data: 'AAAA' }, alias: 'image', mimeType: 'image/png' } }] }),
      entry('message', 'u2', { role: 'user', content: [{ type: 'image', attachment: { source: { kind: 'file', path: '/tmp/shot.png' }, alias: 'shot.png', mimeType: 'image/png' } }] }),
    );
    expect(blocks(out[0]!)).toEqual([{ type: 'text', text: 'What is this?' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }]);
    expect(blocks(out[1]!)).toEqual([{ type: 'text', text: '[Image: shot.png]' }]);
  });

  it('shows a finished compaction as Claude Code\'s compaction notice, and waits while it runs', () => {
    const running = entry('checkpoint', 'c1', { kind: 'compaction', message: 'Compacting context', generationStatus: 'in_progress' });
    const finished = entry('checkpoint', 'c1', { kind: 'compaction', message: 'Context compacted', generationStatus: 'completed' });
    expect(messages(running)).toEqual([]);
    expect(messages(finished)[0]).toMatchObject({ type: 'system', uuid: 't1~c1', message: { subtype: 'compact_boundary' } });
  });

  it('shows a move to another folder as a note, and leaves the model-only summary out', () => {
    expect(messages(entry('checkpoint', 'c2', { kind: 'relocation', message: 'Moved to /work/app' }))[0]).toMatchObject({ type: 'system', message: { content: [{ type: 'text', text: 'Moved to /work/app' }] } });
    expect(messages(entry('checkpoint', 'c3', { kind: 'summary', message: 'Summary of the earlier conversation', details: { summary: 'x' } }))).toEqual([]);
  });

  it('shows the notices worth reading and keeps quiet about the rest', () => {
    const notice = (id: string, level: string, message: string, detail: Record<string, unknown>) => entry('notice', id, { level, message, detail });
    const out = messages(
      notice('n1', 'info', 'Agent changed to review', { kind: 'agent_changed', agentName: 'review' }),
      notice('n2', 'error', 'Out of budget', { kind: 'goal', event: 'budget_limited' }),
      notice('n3', 'info', 'Title set', { kind: 'session_title_updated', title: 'x' }),
      notice('n4', 'info', 'Hook ran', { kind: 'hook_completed', status: 'ok' }),
      notice('n5', 'warning', 'Hook failed', { kind: 'hook_completed', status: 'error' }),
      notice('n6', 'warning', 'Could not read', { kind: 'unreadable_entry' }),
    );
    expect(out.map((m) => (m.message as { content: Array<{ text: string }> }).content[0]!.text)).toEqual(['Agent changed to review', 'Error: Out of budget', 'Hook failed']);
  });
});

describe('vibeFirstPrompt', () => {
  it("is the first user message's text, and skips tools and replies", () => {
    const items = [effect('c0', 't0', 'file_system.bash', {}, 'completed'), message('a1', 't1', 'assistant', 'Hi'), message('a2', 't2', 'user', 'The real prompt')];
    expect(vibeFirstPrompt(items)).toBe('The real prompt');
  });
});
