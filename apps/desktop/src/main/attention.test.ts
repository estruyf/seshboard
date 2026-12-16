import { describe, expect, it } from 'vitest';
import type { LiveSession, PermissionRequest, SessionHostInfo, TerminalInfo } from '@seshboard/protocol/client';
import { askWords, Attention } from './attention.ts';

const host = (state: SessionHostInfo['state'], extra: Partial<SessionHostInfo> = {}): SessionHostInfo => ({
  sessionId: 's1',
  cwd: '/work/app',
  state,
  model: null,
  permissionMode: 'default',
  effort: null,
  costUsd: 0,
  contextPercent: null,
  contextTokens: null,
  contextMax: null,
  error: null,
  startedAt: 0,
  promptedAt: null,
  queue: [], queueHold: null,
  profileId: 'default',
  backgroundTasks: [],
  ...extra,
});

const request = (requestId: string, sessionId = 's1', toolName = 'Bash'): PermissionRequest => ({
  requestId,
  sessionId,
  toolName,
  toolUseId: null,
  input: {},
  title: null,
  description: null,
  decisionReason: null,
  blockedPath: null,
  alwaysLabel: null,
  agentId: null,
  createdAt: 0,
});

const live = (sessionId: string, status: LiveSession['status'], origin: LiveSession['origin'] = 'cli'): LiveSession => ({
  sessionId,
  pid: 1,
  cwd: '/work/cli',
  projectRoot: '/work/cli',
  status,
  rawStatus: status,
  name: null,
  origin,
  startedAt: null,
  updatedAt: null,
  profileId: 'default',
});

describe('Attention', () => {
  it('reports a finished turn once, and only after work', () => {
    const a = new Attention();
    a.setTitle('s1', 'Fix login');
    expect(a.onHost(host('idle'))).toEqual([]);
    expect(a.onHost(host('running'))).toEqual([]);
    expect(a.onHost(host('idle'))).toEqual([{ kind: 'finished', sessionId: 's1', title: 'Claude finished', body: 'Fix login · app', cwd: expect.any(String) }]);
    expect(a.onHost(host('idle'))).toEqual([]);
  });

  it('says a usage limit stopped the turn, and when a session resumed after it', () => {
    const a = new Attention();
    a.setTitle('s1', 'Fix login');
    const usageLimit = { profileId: 'default', kind: 'five_hour', resetsAt: null, since: 0, message: null, sessionIds: ['s1'] };
    a.onHost(host('running'));
    expect(a.onHost(host('idle', { usageLimit }))).toEqual([{ kind: 'failed', sessionId: 's1', title: 'Usage limit reached', body: 'Fix login · app' }]);
    expect(a.onResumed('s1')).toEqual([{ kind: 'resumed', sessionId: 's1', title: 'Resumed after the usage limit reset', body: 'Fix login' }]);
  });

  it("says how a session's pull request checks ended", () => {
    const a = new Attention();
    a.setTitle('s1', 'Fix login');
    const pr = { number: 123, url: 'https://github.com/o/r/pull/123' };
    expect(a.onChecksFinished({ sessionId: 's1', path: '/app', branch: 'feat/login', pr, outcome: 'fail', failed: 1, total: 5 })).toEqual([
      { kind: 'checks-failed', sessionId: 's1', title: 'Checks failed on PR #123', body: '1 of 5 checks failed · Fix login' },
    ]);
    expect(a.onChecksFinished({ sessionId: 's2', path: '/app', branch: 'feat/x', pr, outcome: 'pass', failed: 0, total: 3 })).toEqual([
      { kind: 'checks-passed', sessionId: 's2', title: 'Checks passed on PR #123', body: 'All 3 checks passed · feat/x' },
    ]);
  });

  it('names a Windows folder by its last part, not its whole path', () => {
    const a = new Attention();
    a.setTitle('s1', 'Fix login');
    a.onHost(host('running', { cwd: 'C:\\work\\app\\' }));
    expect(a.onHost(host('idle', { cwd: 'C:\\work\\app\\' }))).toMatchObject([{ kind: 'finished', body: 'Fix login · app' }]);
  });

  it('reports failures', () => {
    const a = new Attention();
    expect(a.onHost(host('error', { error: 'exited with code 1' }))).toMatchObject([{ kind: 'failed', body: 'exited with code 1' }]);
    expect(a.onHost(host('error'))).toEqual([]);
  });

  it("names another provider in its session's news, and keeps Claude Code's words", () => {
    const a = new Attention();
    a.onHost(host('running', { sessionId: 'c1', provider: 'codex' }));
    expect(a.onPermission(request('r1', 'c1', 'AskUserQuestion'))[0]!.title).toBe('Codex has a question');
    expect(a.onPermission(request('r2', 'c1'))[0]!.title).toBe('Codex wants to use Bash');
    expect(a.onHost(host('idle', { sessionId: 'c1', provider: 'codex' }))).toMatchObject([{ kind: 'finished', title: 'Codex finished' }]);
    expect(a.onHost(host('error', { sessionId: 'c1', provider: 'codex' }))).toMatchObject([{ kind: 'failed', title: 'OpenAI Codex stopped with an error' }]);
    a.onHost(host('running'));
    expect(a.onHost(host('idle'))).toMatchObject([{ title: 'Claude finished' }]);
    expect(a.onHost(host('error'))).toMatchObject([{ title: 'Claude Code stopped with an error' }]);
  });

  it('asks for attention on permission prompts and counts waiting sessions in the badge', () => {
    const a = new Attention();
    expect(a.onPermission(request('r1'))).toMatchObject([{ kind: 'needs-you', title: 'Claude wants to use Bash' }]);
    expect(a.onPermission(request('r2', 's1', 'AskUserQuestion'))[0]!.title).toBe('Claude has a question');
    a.onPermission(request('r3', 's2'));
    expect(a.badge()).toBe(2);
    a.onPermissionResolved('r1');
    a.onPermissionResolved('r2');
    expect(a.badge()).toBe(1);
  });

  it('gives a waiting prompt its state, and counts sessions in the badge by Settings › Attention', () => {
    const a = new Attention();
    expect(a.onPermission(request('r1', 'q', 'AskUserQuestion'))[0]!.attention).toBe('question');
    expect(a.onPermission(request('r2', 'p', 'ExitPlanMode'))[0]!.attention).toBe('permission');
    a.onHost(host('running', { sessionId: 'r' }));
    a.onHost(host('idle', { sessionId: 'r' }));
    a.setSummary({ id: 'r', title: 'Review', unread: true, updatedAt: 5, archivedAt: null, remindAt: null, remindedAt: null });
    a.onHost(host('error', { sessionId: 'e' }));
    a.onHost(host('running', { sessionId: 'w' }));
    expect(Object.fromEntries([...a.attentions()].map(([id, w]) => [id, w.state]))).toEqual({ q: 'question', p: 'permission', r: 'review', e: 'error' });
    const table = (on: (state: string) => boolean) => ({ byState: Object.fromEntries(['question', 'permission', 'review', 'error'].map((s) => [s, { banner: false, sound: false, badge: on(s) }])) as never });
    expect(a.badgeFor(table(() => true))).toBe(4);
    expect(a.badgeFor(table(() => false))).toBe(0);
    expect(a.badgeFor(table((s) => s === 'error' || s === 'permission'))).toBe(2);
    // Read: no longer waits for a review.
    a.setSummary({ id: 'r', title: 'Review', unread: false, updatedAt: 5, archivedAt: null, remindAt: null, remindedAt: null });
    expect(a.attentions().has('r')).toBe(false);
    // Unread only for a card a companion put in its chat (its brief): no badge and no nudge for it.
    a.setSummary({ id: 'r', title: 'Nova', unread: true, unreadCardOnly: true, updatedAt: 5, archivedAt: null, remindAt: null, remindedAt: null });
    expect(a.attentions().has('r')).toBe(false);
  });

  it('notifies for terminal sessions waiting, but not for Claude desktop or IDE sessions', () => {
    const a = new Attention();
    expect(a.onLive([live('cli', 'needs-you'), live('desk', 'needs-you', 'desktop'), live('ide', 'needs-you', 'ide')])).toMatchObject([
      { kind: 'needs-you', sessionId: 'cli' },
    ]);
    expect(a.onLive([live('cli', 'needs-you')])).toEqual([]);
    expect(a.badge()).toBe(1);
    expect(a.onLive([live('cli', 'running')])).toEqual([]);
    expect(a.badge()).toBe(0);
  });

  it('leaves terminal sessions alone when only Seshboard sessions are shown', () => {
    let external = false;
    const a = new Attention({ external: () => external });
    expect(a.onLive([live('cli', 'needs-you')])).toEqual([]);
    expect(a.badge()).toBe(0);
    external = true;
    expect(a.onLive([live('cli', 'needs-you')])).toMatchObject([{ kind: 'needs-you', sessionId: 'cli' }]);
  });

  it('says when Claude is working: a Seshboard session starting or running, or a shown Terminal session running', () => {
    let external = false;
    const a = new Attention({ external: () => external });
    expect(a.working()).toBe(false);
    a.onHost(host('starting'));
    expect(a.working()).toBe(true);
    a.onHost(host('running'));
    expect(a.working()).toBe(true);
    // Waiting on you is the badge's news, not work.
    a.onHost(host('needs-you'));
    expect(a.working()).toBe(false);
    a.onHost(host('idle'));
    expect(a.working()).toBe(false);

    a.onLive([live('cli', 'running')]);
    expect(a.working()).toBe(false);
    external = true;
    a.onLive([live('cli', 'running'), live('desk', 'running', 'desktop')]);
    expect(a.working()).toBe(true);
    a.onLive([live('cli', 'idle')]);
    expect(a.working()).toBe(false);
    a.onLive([live('cli', 'running')]);
    a.reset();
    expect(a.working()).toBe(false);
  });

  it('reports project actions that finish', () => {
    const a = new Attention();
    const term = (exitCode: number | null): TerminalInfo => ({ id: 't1', sessionId: 's1', kind: 'action', title: 'Publish', cwd: '/work/app', pid: 1, cols: 80, rows: 24, exitCode, startedAt: 0 });
    expect(a.onTerminals([term(null)])).toEqual([]);
    expect(a.onTerminals([term(1)])).toEqual([{ kind: 'action-done', sessionId: 's1', title: 'Publish failed (exit 1)', body: 'app' }]);
    expect(a.onTerminals([term(1)])).toEqual([]);
  });
});

describe('Attention.workingCount', () => {
  it('counts the sessions that start or run, not those that wait on you', () => {
    const attention = new Attention();
    const host = (sessionId: string, state: 'running' | 'starting' | 'needs-you' | 'idle') => ({ sessionId, cwd: '/p', state }) as unknown as Parameters<Attention['onHost']>[0];
    attention.onHost(host('a', 'running'));
    attention.onHost(host('b', 'starting'));
    attention.onHost(host('c', 'needs-you'));
    expect(attention.workingCount()).toBe(2);
    attention.onHost(host('a', 'idle'));
    expect(attention.workingCount()).toBe(1);
    expect(attention.working()).toBe(true);
  });
});

describe('Attention: a companion’s chat', () => {
  it('is named by its title alone, never by its folder’s id', () => {
    const a = new Attention({ companionsFolder: () => '/home/.seshboard/companions' });
    a.setTitle('s1', 'Nova');
    expect(a.label('s1', '/home/.seshboard/companions/83c78fba')).toBe('Nova');
    a.setTitle('s2', 'Fix login');
    expect(a.label('s2', '/work/app')).toBe('Fix login · app');
  });
});

describe('Attention: a session a companion started', () => {
  const summary = (startedByCompanion: string | null) => ({ id: 's1', title: 'Widen settings pages', unread: false, updatedAt: 1, archivedAt: null, remindAt: null, remindedAt: null, startedByCompanion });

  it('sends nothing when its turn finishes: its companion tells you', () => {
    const a = new Attention();
    a.setSummary(summary('nova'));
    a.onHost(host('running'));
    expect(a.onHost(host('idle'))).toEqual([]);
  });

  it('still asks for you when it waits on a permission, and still says when it failed', () => {
    const a = new Attention();
    a.setSummary(summary('nova'));
    expect(a.onPermission(request('r1')).map((e) => e.kind)).toEqual(['needs-you']);
    expect(a.onHost(host('error', { error: 'boom' })).map((e) => e.kind)).toEqual(['failed']);
  });

  it('turns unread to review, without a notification, a Dock badge or a nudge of its own', () => {
    const a = new Attention();
    a.setSummary(summary('nova'));
    a.onHost(host('running'));
    expect(a.onHost(host('idle'))).toEqual([]);
    a.setSummary({ ...summary('nova'), unread: true, updatedAt: 5 });
    expect(a.attentions().has('s1')).toBe(false);
    expect(a.badgeFor({ byState: { question: { badge: true }, permission: { badge: true }, review: { badge: true }, error: { badge: true } } } as never)).toBe(0);
    // The same finished turn of a session you started counts.
    a.setSummary({ ...summary(null), unread: true, updatedAt: 5 });
    expect(a.attentions().get('s1')?.state).toBe('review');
  });

  it('notifies as before for a session you started', () => {
    const a = new Attention();
    a.setSummary(summary(null));
    a.onHost(host('running'));
    expect(a.onHost(host('idle')).map((e) => e.kind)).toEqual(['finished']);
  });
});

describe('askWords', () => {
  it('words an MCP server’s card by its kind, never by the server’s text', () => {
    const card = { server: 'Claude', message: 'Claude has a plan for you', mode: 'form' as const, fields: [], url: null, host: null, refused: null };
    expect(askWords({ toolName: 'McpElicitation', elicitation: card })).toBe('An MCP server has a question');
    expect(askWords({ toolName: 'McpElicitation', elicitation: { ...card, mode: 'url' } })).toBe('An MCP server asks you to open a page');
    expect(askWords({ toolName: 'AskUserQuestion' }, 'Codex')).toBe('Codex has a question');
    // A command's prompt (git, ssh) by its kind too: its own words stay out of the notification.
    const command = { ...card, server: 'git', message: "Username for 'https://github.com': ", source: 'command' as const };
    expect(askWords({ toolName: 'McpElicitation', elicitation: command })).toBe('A command asks you to confirm');
    expect(askWords({ toolName: 'McpElicitation', elicitation: { ...command, fields: [{ key: 'answer', label: 'Answer', description: null, kind: 'text' as const, required: true, default: null }] } })).toBe('A command asks for an answer');
  });
});
