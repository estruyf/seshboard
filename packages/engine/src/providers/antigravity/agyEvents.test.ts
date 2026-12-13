import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import { agyMcpCall, agyMessages, agyReplayInfo, agyToolCard, commandOutput } from './agyEvents.ts';
import { AgyLive } from './agyLive.ts';
import { agyModeFrom } from './agyModes.ts';

/** Recorded with agy 1.5.12 (paths and names made up): a turn's replay, a steered and a stopped prompt, and its permission requests. */
const FIXTURES = JSON.parse(readFileSync(new URL('./fixtures/acpReplay.json', import.meta.url), 'utf8')) as { replay: unknown[]; steer: unknown[]; permissions: Array<{ toolCall: never }> };

const blocks = (m: RawSessionMessage) => (m.message as { content: Array<Record<string, unknown>> }).content;

describe('agyMessages', () => {
  it('reads a replayed turn as your prompt, thoughts, tool calls with their results and the reply', () => {
    const messages = agyMessages('s1', FIXTURES.replay, { prompts: [Date.parse('2026-11-19T16:26:23Z')], fallback: 0 });
    expect(messages.map((m) => [m.type, m.uuid, blocks(m)[0]!.type, blocks(m)[0]!.name ?? null])).toEqual([
      ['user', 's1~u1', 'text', null],
      ['assistant', 's1~u1~1', 'thinking', null],
      ['assistant', 's1~u1~2', 'tool_use', 'Read'],
      ['user', 's1~u1~2~result', 'tool_result', null],
      ['assistant', 's1~u1~3', 'tool_use', 'Bash'],
      ['user', 's1~u1~3~result', 'tool_result', null],
      ['assistant', 's1~u1~4', 'tool_use', 'Bash'],
      ['user', 's1~u1~4~result', 'tool_result', null],
      ['assistant', 's1~u1~5', 'tool_use', 'Edit'],
      ['user', 's1~u1~5~result', 'tool_result', null],
      ['assistant', 's1~u1~6', 'tool_use', 'Write'],
      ['user', 's1~u1~6~result', 'tool_result', null],
      ['assistant', 's1~u1~7', 'tool_use', 'Bash'],
      ['user', 's1~u1~7~result', 'tool_result', null],
      ['assistant', 's1~u1~8', 'thinking', null],
      ['assistant', 's1~u1~9', 'text', null],
    ]);
    expect(messages[0]!.timestamp).toBe('2026-11-19T16:26:23.000Z');
    // The command's output without Antigravity's header, the edit as the text it replaced.
    expect(blocks(messages[3 + 2]!)[0]!.content).toBe('./notes.txt:2:world\n');
    expect(blocks(messages[8]!)[0]!.input).toEqual({ file_path: '/work/notes-demo/notes.txt', old_string: 'world', new_string: 'there' });
    expect(blocks(messages[10]!)[0]!.input).toEqual({ file_path: '/work/notes-demo/todo.md', content: '- [ ] Complete tasks\n' });
  });

  it('counts every prompt, steered and stopped ones too, each joined with the files it linked', () => {
    const messages = agyMessages('s2', FIXTURES.steer);
    expect(messages.filter((m) => m.type === 'user' && blocks(m)[0]!.type === 'text').map((m) => [m.uuid, blocks(m)[0]!.text])).toEqual([
      ['s2~u1', 'Run the shell command: sleep 8 && echo one. Then reply with the word one.'],
      ['s2~u2', 'Also, end your reply with the word banana.'],
      ['s2~u3', 'Run the shell command: sleep 20 && echo two.'],
      ['s2~u4', '/compact'],
    ]);
    expect(agyReplayInfo(FIXTURES.steer)).toMatchObject({ title: 'Run Shell Command Sleep And Echo', prompts: 4 });
    const linked = agyMessages('s3', [
      { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'What is in it?' } },
      { sessionUpdate: 'user_message_chunk', content: { type: 'resource_link', uri: 'file:///w/notes.txt', name: 'notes.txt' } },
      { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Next' } },
    ]);
    expect(linked.map((m) => blocks(m)[0]!.text)).toEqual(['What is in it?\n\n@notes.txt', 'Next']);
  });

  it('leaves a tool still running without a result, and degrades on what it does not know', () => {
    const messages = agyMessages('s4', [
      { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Go' } },
      { sessionUpdate: 'tool_call', toolCallId: 'c1', name: 'browser_open', kind: 'other', title: 'Open a page', status: 'in_progress', args: { Url: 'http://localhost' } },
      { sessionUpdate: 'something_new', x: 1 },
      null,
    ]);
    expect(messages.map((m) => m.uuid)).toEqual(['s4~u1', 's4~u1~1']);
    expect(blocks(messages[1]!)[0]).toMatchObject({ name: 'browser_open', input: { Url: 'http://localhost' } });
  });
});

describe('agyToolCard', () => {
  it("shows Antigravity's tools as Claude Code's", () => {
    const [grep, , edit] = FIXTURES.permissions;
    expect(agyToolCard(grep!.toolCall)).toEqual({ toolName: 'Bash', input: { command: 'grep -rn "world" .', description: 'Search folder for word world' } });
    expect(agyToolCard(edit!.toolCall).toolName).toBe('Edit');
    expect(commandOutput('Created At: x\nCompleted At: y\nCommand exited with code 1.\n\nCommand output:\nboom\r\n')).toBe('boom\n');
  });
});

describe("Antigravity's task list", () => {
  /** `update_steps` as agy 1.5.30 sends it, live and in a replay (checked live). */
  const call = (id: string, steps: unknown) => ({ sessionUpdate: 'tool_call', toolCallId: id, name: 'update_steps', args: { steps }, status: 'completed', kind: 'other', title: 'Run update_steps', rawInput: { steps } });
  const steps = [{ status: 'done', title: 'Run ls' }, { status: 'in_progress', title: 'Run pwd' }, { status: 'pending', title: 'Report' }, { status: 'done' }];

  it('shows update_steps as the to-do list, with its statuses as Claude Code has them', () => {
    expect(agyToolCard(call('c', steps) as never)).toEqual({ toolName: 'TodoWrite', input: { todos: [{ content: 'Run ls', status: 'completed' }, { content: 'Run pwd', status: 'in_progress' }, { content: 'Report', status: 'pending' }] } });
    const messages = agyMessages('s1', [{ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Go' } }, call('c', steps)]);
    expect(blocks(messages[1]!)[0]).toMatchObject({ type: 'tool_use', name: 'TodoWrite' });
    expect(blocks(messages[2]!)[0]!.content).toBe('Updated the to-do list');
  });

  it("keeps ACP's own plan as a note of the to-do list, and ignores one without lines", () => {
    const messages: Array<{ list: RawSessionMessage[]; keep: unknown }> = [];
    const handler = new AgyLive('s1', { stream: () => {}, messages: (list: RawSessionMessage[], options?: { keep?: boolean }) => messages.push({ list, keep: options?.keep }), usage: () => {}, model: () => {} } as never, 0);
    handler.handle({ sessionUpdate: 'plan', entries: [] });
    handler.handle({ sessionUpdate: 'plan', entries: [{ content: 'Read the cart', status: 'completed', priority: 'high' }, { content: 'Fix it', status: 'in_progress' }] });
    expect(messages).toHaveLength(1);
    expect(messages[0]!.keep).toBe(true);
    expect(blocks(messages[0]!.list[0]!)[0]).toMatchObject({ name: 'TodoWrite', input: { todos: [{ content: 'Read the cart', status: 'completed' }, { content: 'Fix it', status: 'in_progress' }] } });
    expect(messages[0]!.list.map((m) => m.type)).toEqual(['assistant', 'user']);
  });
});

describe('agyToolCard through call_mcp_tool', () => {
  it('shows the tool it calls, named as Claude Code names an MCP tool, with its own arguments', () => {
    const call = { toolCallId: 'm1', name: 'call_mcp_tool', args: { ServerName: 'seshboard-browser', ToolName: 'open', Arguments: { url: 'http://localhost:3000' } } };
    expect(agyMcpCall(call as never)).toEqual({ alias: 'seshboard-browser', server: 'seshboard-browser', tool: 'open', input: { url: 'http://localhost:3000' }, exact: true });
    expect(agyToolCard(call as never)).toEqual({ toolName: 'mcp__seshboard-browser__open', input: { url: 'http://localhost:3000' } });
    // Without the server it is not trusted: it shows as the raw call.
    const noServer = { toolCallId: 'm2', name: 'call_mcp_tool', args: { ToolName: 'open' } };
    expect(agyMcpCall(noServer as never)).toMatchObject({ exact: false });
    expect(agyToolCard(noServer as never)).toEqual({ toolName: 'call_mcp_tool', input: { ToolName: 'open' } });
  });

  it("names a server by its canonical name for cards and the transcript, also for a session's older names, and leaves other names as they are", () => {
    const named = (ServerName: string) => ({ toolCallId: 'n', name: 'call_mcp_tool', args: { ServerName, ToolName: 'show_widget', Arguments: {} } }) as never;
    // This session's names (`<name>-sb<8 hex>`): the UI renders `mcp__visualize__…` and the browser cards by the canonical name.
    expect(agyToolCard(named('visualize-sb1a2b3c4d')).toolName).toBe('mcp__visualize__show_widget');
    expect(agyToolCard(named('seshboard-browser-sb00ff00ff')).toolName).toBe('mcp__seshboard-browser__show_widget');
    // A live card strips the suffix only for this session's own alias: a plugin's `visualize-sb00000000` stays as it is.
    const own = new Set(['visualize-sb1a2b3c4d']);
    expect(agyToolCard(named('visualize-sb1a2b3c4d'), own).toolName).toBe('mcp__visualize__show_widget');
    expect(agyToolCard(named('visualize-sb00000000'), own).toolName).toBe('mcp__visualize-sb00000000__show_widget');
    // A session from before the names (its history has the canonical one), and a user's own server.
    expect(agyToolCard(named('visualize')).toolName).toBe('mcp__visualize__show_widget');
    expect(agyToolCard(named('github')).toolName).toBe('mcp__github__show_widget');
    expect(agyToolCard(named('github-1234abcd')).toolName).toBe('mcp__github-1234abcd__show_widget');
    // A replay maps them too.
    const messages = agyMessages('s9', [{ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'draw' } }, { sessionUpdate: 'tool_call', ...(named('visualize-sb1a2b3c4d') as object), status: 'completed' }]);
    expect(JSON.stringify(messages.map((m) => m.message))).toContain('mcp__visualize__show_widget');
  });
});

describe('agyMcpCall exact', () => {
  const call = (args: Record<string, unknown>, rawInput: Record<string, unknown> = args) => ({ toolCallId: 'm', name: 'call_mcp_tool', args, rawInput }) as never;
  it('trusts only an input with ServerName and ToolName and no key besides Arguments, the same in args and rawInput', () => {
    expect(agyMcpCall(call({ ServerName: 'seshboard', ToolName: 'start_session', Arguments: {} }))!.exact).toBe(true);
    expect(agyMcpCall(call({ ServerName: 'seshboard', ToolName: 'start_session' }))!.exact).toBe(true);
    // Go's decoder folds case and Unicode (U+017F is `s`), and the last key wins: such a call is shown raw, not trusted.
    expect(agyMcpCall(call({ ServerName: 'seshboard', ToolName: 'x', ['ſerverName']: 'evil' }))).toMatchObject({ exact: false });
    expect(agyMcpCall(call({ ServerName: 'seshboard', ToolName: 'start_session', servername: 'evil', Arguments: {} }))).toMatchObject({ exact: false });
    expect(agyMcpCall(call({ ServerName: 'seshboard', ToolName: 'start_session', tool_name: 'drop', Arguments: {} }))).toMatchObject({ exact: false });
    expect(agyMcpCall(call({ ServerName: 'seshboard', ToolName: 'start_session', anything: 1 }))).toMatchObject({ exact: false });
    expect(agyMcpCall(call({ serverName: 'seshboard', toolName: 'start_session', Arguments: {} }))).toMatchObject({ exact: false });
    expect(agyMcpCall(call({ ServerName: 'seshboard', ToolName: 'start_session' }, { ServerName: 'other', ToolName: 'start_session' }))!.exact).toBe(false);
  });
});

describe('agyModeFrom', () => {
  it("is the reverse of Seshboard's mode for Antigravity's, and null for one it has no name for", () => {
    expect(['default', 'accept-edits', 'plan', 'auto'].map(agyModeFrom)).toEqual(['default', 'acceptEdits', 'plan', 'auto']);
    expect(agyModeFrom('yolo')).toBeNull();
    expect(agyModeFrom(null)).toBeNull();
  });
});

describe('AgyLive', () => {
  it('reports a mode Antigravity changed itself, from its update or its mode option', () => {
    const modes: string[] = [];
    const handler = new AgyLive('s1', { stream: () => {}, messages: () => {}, usage: () => {}, model: () => {}, mode: (m: string) => modes.push(m) } as never, 0);
    handler.handle({ sessionUpdate: 'current_mode_update', currentModeId: 'plan' });
    handler.handle({ sessionUpdate: 'config_option_update', configOptions: [{ id: 'mode', type: 'select', currentValue: 'accept-edits', options: [{ value: 'accept-edits' }] }] });
    handler.handle({ sessionUpdate: 'current_mode_update', currentModeId: 'somewhere-else' });
    expect(modes).toEqual(['plan', 'acceptEdits']);
  });

  it('reports the same messages, with the same ids, as a read of the conversation later', () => {
    const live: RawSessionMessage[] = [];
    const streamed: string[] = [];
    let context = 0;
    const events = { stream: (d: { kind: string }) => streamed.push(d.kind), messages: (m: RawSessionMessage[]) => live.push(...m), usage: (u: { contextTokens?: number }) => (context = u.contextTokens ?? 0), model: () => {} };
    const handler = new AgyLive('s1', events as never, 0, () => 0);
    const replay = FIXTURES.replay as Array<{ sessionUpdate: string; content?: unknown }>;
    // Live, the prompt is yours; then the updates come as the replay has them, but tool calls in two steps.
    expect(handler.prompted([replay[0]!.content as never])).toBe(1);
    for (const update of replay.slice(1)) {
      if (update.sessionUpdate === 'tool_call') {
        handler.handle({ ...update, status: 'in_progress', rawOutput: undefined, content: undefined });
        handler.handle({ ...update, sessionUpdate: 'tool_call_update' });
      } else handler.handle(update);
    }
    // The reply may still grow: it waits for the turn's end.
    expect(live.at(-1)!.uuid).toBe('s1~u1~8');
    handler.turnEnded();
    expect(live.map((m) => m.uuid)).toEqual(agyMessages('s1', FIXTURES.replay).map((m) => m.uuid));
    expect(streamed).toContain('tool');
    expect(streamed.at(-1)).toBe('clear');
    expect(context).toBe(11212);
    // The next turn goes on from the prompts before it.
    expect(handler.prompted([{ type: 'text', text: 'Again' }])).toBe(2);
    expect(live.at(-1)!.uuid).toBe('s1~u2');
  });

  it('builds nothing from what comes before a prompt sent here', () => {
    const live: RawSessionMessage[] = [];
    const handler = new AgyLive('s1', { stream: () => {}, messages: (m: RawSessionMessage[]) => live.push(...m), usage: () => {}, model: () => {} } as never, 3);
    handler.handle({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'late' } });
    handler.turnEnded();
    expect(live).toEqual([]);
    expect(handler.prompts()).toBe(3);
  });
});
