import type { AccessRule, PermissionRequest } from '@seshboard/protocol/client';
import { describe, expect, it } from 'vitest';
import type { AgentRun } from '../transcript/agentRuns.ts';
import type { CommandRun } from '../transcript/commandRuns.ts';
import type { DisplayItem } from '../transcript/displayItems.ts';
import { accessLimit, folderDetail, folderText, notListed, ruleGroups, ruleText, siteDetail, siteRows, siteText, usingNow } from './accessModel.ts';

const call = (id: string, name: string, input: unknown, done = false): DisplayItem => ({ kind: 'tool', key: id, id, at: 1, name, input, inputTruncated: false, result: done ? { text: 'ok', isError: false, truncated: false, images: [], at: 2 } as never : null, subagent: false });
const run = (over: Partial<CommandRun>): CommandRun => ({ item: null, startedAt: 1, taskId: 't1', kind: 'shell', command: 'npm run dev', what: 'Start the dev server', outputFile: null, state: 'running', exitCode: null, summary: null, endedAt: null, ...over });
const card = (toolName: string, toolUseId: string | null, over: Partial<PermissionRequest> = {}): PermissionRequest => ({ requestId: `r-${toolName}-${toolUseId}`, sessionId: 's', toolName, toolUseId, input: {}, title: null, description: null, decisionReason: null, blockedPath: null, alwaysLabel: null, agentId: null, createdAt: 1, ...over });
/** An item of one of Claude's responses, or of a subagent's. */
const from = (id: string, item: DisplayItem, agent: string | null = null): DisplayItem => ({ ...item, usage: { id, agent, model: null, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }) as DisplayItem;
const agent = (id: string, over: Partial<AgentRun>) => ({ item: { id }, background: true, running: true, what: `Agent ${id}`, ...over }) as AgentRun;
const now = { working: true, permissions: [], agents: [], commands: [], cwd: '/w/app' };

describe('usingNow', () => {
  it('lists the calls without a result, by kind, with what the label leaves out', () => {
    const rows = usingNow(
      [
        call('a', 'Read', { file_path: '/w/app/src/a.ts' }, true),
        call('b', 'Read', { file_path: '/w/app/src/b.ts' }),
        call('c', 'Bash', { command: 'npm test', description: 'Run the tests' }),
        call('d', 'mcp__github__create_issue', { title: 'x' }),
        call('e', 'mcp__browser__open', { url: 'http://localhost:3000/' }),
        call('f', 'Agent', { description: 'Look at the engine' }),
      ],
      now,
    );
    expect(rows.map((r) => [r.key, r.kind])).toEqual([['b', 'file'], ['c', 'command'], ['d', 'tool'], ['e', 'web'], ['f', 'agent']]);
    expect(rows[0]).toMatchObject({ label: 'Reading src/b.ts', detail: null, state: 'running' });
    expect(rows[1]).toMatchObject({ label: 'Running the tests', detail: 'npm test' });
    expect(rows[2]!.detail).toBe('github · create_issue');
  });

  it('sorts every tool by what it uses, with the command line or address it touches', () => {
    const rows = usingNow([call('a', 'PowerShell', { command: 'dir' }), call('b', 'Monitor', { command: 'tail -f x' }), call('c', 'WebFetch', { url: 'https://example.com/a' }), call('d', 'Task', { description: 'x' }), call('e', 'Grep', { pattern: 'x' }), call('f', 'Bash', { command: 1 })], now);
    expect(rows.map((r) => r.kind)).toEqual(['command', 'command', 'web', 'agent', 'file', 'command']);
    expect(rows.map((r) => r.detail)).toEqual(['dir', 'tail -f x', expect.stringContaining('example.com'), null, null, null]);
  });

  it('says which call waits for your answer, by its id, else the newest of the same tool', () => {
    const bash = [call('a', 'Bash', { command: 'rm x' }), call('b', 'Bash', { command: 'rm y' })];
    const states = (permissions: PermissionRequest[]) => usingNow(bash, { ...now, permissions }).map((r) => r.state);
    expect(states([card('Bash', 'a')])).toEqual(['waiting', 'running']);
    expect(states([card('Bash', 'made-up')])).toEqual(['running', 'waiting']);
    // The card without a call's id leaves the one another card names.
    expect(states([card('Bash', null), card('Bash', 'b')])).toEqual(['waiting', 'waiting']);
  });

  it('gives a card without an open call a row of its own', () => {
    const rows = usingNow([], { ...now, permissions: [card('mcp__browser__open', null, { input: { url: 'https://example.com/' } }), card('McpElicitation', null, { title: 'github asks for a token' })] });
    expect(rows.map((r) => [r.kind, r.state])).toEqual([['web', 'waiting'], ['tool', 'waiting']]);
    expect(rows[1]!.label).toBe('github asks for a token');
  });

  it('drops a call that never got a result once its agent went on, or you stopped it', () => {
    const items = [from('m1', call('a', 'Bash', { command: 'x' })), from('m2', call('b', 'Agent', {})), from('s1', call('c', 'Read', { file_path: '/w/app/c' }), 'b'), from('s2', call('d', 'Read', { file_path: '/w/app/d' }), 'b'), from('m2', call('e', 'Bash', { command: 'y' }))];
    expect(usingNow(items, now).map((r) => r.key)).toEqual(['b', 'd', 'e']);
    expect(usingNow([...items, { kind: 'notice', key: 'n', at: 2, text: 'Interrupted by you' }, call('f', 'Bash', { command: 'z' })], now).map((r) => r.key)).toEqual(['f']);
  });

  it('drops the last call of a subagent that ended, and keeps Claude’s own when only a subagent was stopped', () => {
    const items = [from('s1', call('c', 'Bash', { command: 'x' }), 'b'), from('m2', call('d', 'Bash', { command: 'y' }))];
    const keys = (agents: AgentRun[], more: DisplayItem[] = []) => usingNow([...items, ...more], { ...now, agents }).map((r) => r.key);
    expect(keys([agent('b', { background: false })])).toEqual(['c', 'd']);
    expect(keys([agent('b', { background: false, running: false })])).toEqual(['d']);
    expect(keys([agent('b', { background: false, running: false })], [{ kind: 'notice', key: 'n', at: 2, text: 'Interrupted by you', subagent: true }])).toEqual(['d']);
  });

  it('shows a plan only while its card waits, as Codex never gives its call a result', () => {
    const plan = call('p', 'ExitPlanMode', { plan: 'x' });
    expect(usingNow([plan], now)).toEqual([]);
    expect(usingNow([plan], { ...now, permissions: [card('ExitPlanMode', 'p')] }).map((r) => r.state)).toEqual(['waiting']);
  });

  it('lists the agents that go on in the background', () => {
    const rows = usingNow([], { ...now, working: false, agents: [agent('a', {}), agent('b', { running: false }), agent('c', { background: false })] });
    expect(rows).toEqual([{ key: 'agent:a', kind: 'agent', label: 'Agent a', detail: null, state: 'background' }]);
  });

  it('counts a call cut short as nothing once the turn is over, but keeps commands in the background', () => {
    const rows = usingNow([call('a', 'Bash', { command: 'npm test' })], { ...now, working: false, commands: [run({}), run({ taskId: 't2', state: 'completed' }), run({ taskId: 't3', state: 'failed' })] });
    expect(rows).toEqual([{ key: 'task:t1', kind: 'command', label: 'Start the dev server', detail: 'npm run dev', state: 'background' }]);
  });
});

describe('sites and folders', () => {
  it('shows a site once per place it was allowed, and says when scripts may run there too', () => {
    const site = 'https://app.example.com';
    const rows = siteRows([{ site, kind: 'scripts', from: 'project' }, { site, kind: 'site', from: 'project' }, { site, kind: 'site', from: 'session' }, { site: '*', kind: 'site', from: 'project' }, { site: '*', kind: 'scripts', from: 'session' }]);
    expect(rows.map((r) => [siteText(r.site), siteDetail(r), r.entries.length])).toEqual([
      ['app.example.com', 'Scripts too · Always in this project', 2],
      ['app.example.com', 'This session only', 1],
      ['Any web site', 'Always in this project', 1],
      ['Any web site', 'Scripts only · This session only', 1],
    ]);
  });

  it('says what a folder allows and who gave it', () => {
    expect(folderDetail({ path: '/docs', can: 'read', from: 'session' })).toBe('Reads without asking · This session only');
    expect(folderDetail({ path: '/docs', can: 'folder', from: 'project' })).toBe("Like its own folder · The project's settings");
    expect(folderDetail({ path: '/docs', can: 'folder', from: 'added', added: 'project' })).toBe('Like its own folder · Added here for this project');
    expect(folderDetail({ path: '/docs', can: 'blocked', from: 'added', added: 'session' })).toBe('A rule blocks it · Added here for this session');
    expect(folderText({ path: '/docs', can: 'read', from: 'user' })).toBe('/docs');
    expect(folderText({ path: '*', can: 'read', from: 'user' })).toBe('Any folder');
  });
});

describe('ruleText', () => {
  it('says each rule in words, for what it is about', () => {
    const said = (rule: string) => Object.values(ruleText(rule, 'user'));
    expect(said('Bash(npm test:*)')).toEqual(['command', 'Commands that start with npm test']);
    expect(said('Bash(git push *)')).toEqual(['command', 'Commands that start with git push']);
    expect(said('Bash(git * main)')).toEqual(['command', 'Commands like git * main']);
    expect(said('Bash(ls (a))')).toEqual(['command', 'The command ls (a)']);
    expect(said('Bash')).toEqual(['command', 'Any command']);
    expect(said('PowerShell(*)')).toEqual(['command', 'Any command']);
    expect(said('Read(//Users/me/docs/**)')).toEqual(['file', 'Reading /Users/me/docs']);
    expect(said('Edit(src/*.ts)')).toEqual(['file', 'Changing src/*.ts']);
    expect(said('Read(//**)')).toEqual(['file', 'Reading any file']);
    expect(said('Edit')).toEqual(['file', 'Changing any file']);
    // Only that tool: Edit still changes files with Write blocked.
    expect(said('Write')).toEqual(['file', 'Writing whole files']);
    expect(said('Grep')).toEqual(['file', 'Searching in files']);
    expect(said('WebFetch(domain:*)')).toEqual(['web', 'Fetching any site']);
    expect(said('Bash(git * main:*)')).toEqual(['command', 'Commands like git * main:*']);
    expect(said('WebFetch(domain:example.com)')).toEqual(['web', 'Fetching from example.com']);
    expect(said('WebFetch')).toEqual(['web', 'Fetching any site']);
    expect(said('WebSearch')).toEqual(['web', 'Searching the web']);
    expect(said('mcp__github__create_issue')).toEqual(['tool', 'github · create_issue']);
    for (const all of ['mcp__claude_ai_Slack', 'mcp__claude_ai_Slack__*']) expect(said(all)).toEqual(['tool', 'Slack · every tool']);
  });

  it('shows a rule it has no words for as it is written, and characters that hide as their code', () => {
    for (const rule of ['Write(/tmp/x)', 'Skill(review)']) expect(ruleText(rule, 'user').text).toBe(rule);
    // A single slash starts at the session's folder or at the settings file's, never at the disk's root.
    expect(['/etc/**', '/', '/**', '**', '//etc/**'].map((path) => ruleText(`Edit(${path})`, 'project').text)).toEqual(['Changing etc', 'Changing any file in its folder', 'Changing any file in its folder', 'Changing any file in its folder', 'Changing /etc']);
    for (const from of ['local', 'session'] as const) expect(ruleText('Edit(/etc/**)', from).text).toBe('Changing etc');
    expect(ruleText('Edit(/etc/**)', 'user').text).toBe('Edit(/etc/**)');
    expect(ruleText('Bash(rm \u202e x)', 'user').text).toBe('The command rm \\u{202e} x');
    expect(ruleText('Bash(ls\u3164\u00a0x)', 'user').text).toBe('The command ls\\u{3164}\\u{a0}x');
    expect(folderText({ path: '/a\u202e', can: 'folder', from: 'project' })).toBe('/a\\u{202e}');
  });
});

describe('ruleGroups', () => {
  const rule = (text: string, behavior: AccessRule['behavior'], from: AccessRule['from'] = 'user', ignored = false): AccessRule => ({ rule: text, behavior, from, ignored });

  it('puts what is blocked first, then what asks, and leaves an empty group out', () => {
    expect(ruleGroups([rule('a', 'allow'), rule('b', 'ask'), rule('c', 'deny')]).map((g) => g.title)).toEqual(['Blocked', 'Asks first', 'Goes without asking']);
    const groups = ruleGroups([rule('Bash(ls)', 'allow'), rule('WebFetch', 'deny', 'managed'), rule('Bash(ls)', 'allow', 'local'), rule('Bash(ls)', 'allow')]);
    expect(groups.map((g) => [g.title, g.rows.map((r) => r.detail)])).toEqual([
      ['Blocked', ['Your organisation']],
      ['Goes without asking', ['Your settings', 'Your settings for this project']],
    ]);
  });

  it("makes one row per server of Seshboard's own tools, and says when a rule does nothing", () => {
    const [allow] = ruleGroups([rule('mcp__browser__open', 'allow', 'seshboard'), rule('mcp__browser__read', 'allow', 'seshboard'), rule('mcp__browser__open', 'allow'), rule('Bash', 'allow', 'project', true)]);
    expect(allow!.rows.map((r) => [r.text, r.detail])).toEqual([
      ['browser · 2 tools', 'Seshboard, for its own tools'],
      ['browser · open', 'Your settings'],
      ['Any command', "Not used, only your organisation's rules count · The project's settings"],
    ]);
    expect(allow!.rows[0]!.rules).toBe('mcp__browser__open\nmcp__browser__read');
  });
});

describe('accessLimit', () => {
  it('never promises that the list is everything', () => {
    expect(accessLimit({ agent: 'Claude', mode: 'default', sandbox: false, elsewhere: false })).toEqual({ level: 'note', text: "This is what Claude's own tools can use. A command it runs can reach everything your account can." });
    expect(accessLimit({ agent: 'Codex', mode: null, sandbox: null, elsewhere: false }).text).toContain('Codex');
    expect(accessLimit({ agent: 'Claude', mode: 'default', sandbox: true, elsewhere: false }).text).toContain('can still read most files');
    expect(accessLimit({ agent: 'Claude', mode: null, sandbox: true, elsewhere: true }).text).toContain("permission mode doesn't show here");
  });

  it('keeps the caution for Bypass permissions with the sandbox on: that holds only commands', () => {
    expect(accessLimit({ agent: 'Claude', mode: 'bypassPermissions', sandbox: false, elsewhere: false })).toMatchObject({ level: 'caution', text: expect.stringContaining('everything your account can') });
    expect(accessLimit({ agent: 'Claude', mode: 'bypassPermissions', sandbox: true, elsewhere: false })).toMatchObject({ level: 'caution', text: expect.stringContaining('limits only commands') });
  });

  it('says what the panel leaves out', () => {
    expect(notListed({ runsHere: true, files: true })).toMatch(/managed settings.*other sessions.*other computers/);
    expect(notListed({ runsHere: false, files: true })).not.toContain('other sessions');
    expect(notListed({ runsHere: false, files: false })).toBeNull();
  });
});
