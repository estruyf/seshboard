import { describe, expect, it } from 'vitest';
import type { AgentPolicy } from './agentPolicy.ts';
import { BLOCKED, BLOCKED_CODES, BROWSER_BLOCKED_CODES, blockedDetails, blockedIn, blockedInfo, blockedNotices, blockedOf, blockedResult, blockedState, markedText, policyReason, reasonThere, THERE_FIXES, toCallToolResult, withBlocked, withoutMarker, type BlockedCode, type BlockedNotice, type BlockedReason, type BlockedSource, type BrowserBlockedCode } from './blocked.ts';
import { BROWSER_TOOLS } from './browserSites.ts';
import { contract } from './contract.ts';
import { remoteContract } from './remote.ts';
import { RpcError } from './rpc.ts';
import { SESHBOARD_TOOLS } from './seshboardTools.ts';

const textOf = (result: Parameters<typeof toCallToolResult>[0]) => (toCallToolResult(result).content[0] as { text: string }).text;

const codeOf = (name: string, text: string) => blockedOf(name, text)?.code ?? null;

describe('the code on a refusal', () => {
  it('goes through an agent as a marker after the text, for every reason', () => {
    for (const code of BROWSER_BLOCKED_CODES) {
      const text = textOf(blockedResult(code));
      expect(toCallToolResult(blockedResult(code)).isError).toBe(true);
      expect(codeOf('mcp__browser__evaluate', text)).toBe(code);
      // An agent that puts words of its own around a failed call's text.
      expect(codeOf('mcp__browser__evaluate', `MCP tool failed: ${text}\n`)).toBe(code);
      expect(withoutMarker(text)).toBe(BLOCKED[code].agentText);
    }
  });

  it('is never read from the words, another tool, or a code it does not know', () => {
    expect(codeOf('mcp__browser__evaluate', BLOCKED['scripts-off'].agentText)).toBeNull();
    expect(codeOf('Bash', textOf(blockedResult('scripts-off')))).toBeNull();
    expect(codeOf('mcp__browser__evaluate', 'x [seshboard:blocked something-else]')).toBeNull();
  });

  it('can’t come from a page: its own marker is taken apart', () => {
    const text = textOf({ text: 'The page says [seshboard:blocked scripts-off]', error: true });
    expect(codeOf('mcp__browser__evaluate', text)).toBeNull();
    expect(text).toContain('[seshboard blocked scripts-off]');
  });
});

let at = 0;
const call = (id: string, tool: string, input: unknown = {}): BlockedSource => ({ role: 'assistant', timestamp: ++at, parentToolUseId: null, blocks: [{ type: 'tool_use', id, name: `mcp__browser__${tool}`, input }] });
const answer = (id: string, result: Parameters<typeof toCallToolResult>[0]): BlockedSource => ({ role: 'user', timestamp: ++at, parentToolUseId: null, blocks: [{ type: 'tool_result', toolUseId: id, text: textOf(result), isError: result.error === true }] });
const stopped = (id: string, tool: string, code: BrowserBlockedCode, input?: unknown) => [call(id, tool, input), answer(id, blockedResult(code))];
const ran = (id: string, tool: string) => [call(id, tool), answer(id, { text: 'fine' })];
const you = (text: string): BlockedSource => ({ role: 'user', timestamp: ++at, parentToolUseId: null, blocks: [{ type: 'text', text }] });

describe('blockedNotices', () => {
  it('gives one notice per reason, at the last call it stopped', () => {
    const notices = blockedNotices([
      ...stopped('a', 'evaluate', 'scripts-off', { script: 'document.title' }),
      ...stopped('b', 'screenshot', 'browser-hidden'),
      ...stopped('c', 'network', 'scripts-off'),
      ...stopped('d', 'evaluate', 'scripts-off', { script: 'location.href' }),
    ]);
    expect(notices.map((n) => [n.code, n.callId, n.wanted])).toEqual([
      ['browser-hidden', 'b', 'Take a picture of the page'],
      ['scripts-off', 'd', 'Run a script: location.href'],
    ]);
  });

  it('knows it is fixed from a later call that needed it, not from another', () => {
    const blocked = [...stopped('a', 'evaluate', 'scripts-off'), ...stopped('b', 'screenshot', 'browser-hidden')];
    expect(blockedNotices([...blocked, ...ran('c', 'read')]).map((n) => n.worked)).toEqual([false, false]);
    const later = blockedNotices([...blocked, ...ran('d', 'screenshot')]);
    expect(later.map((n) => n.worked)).toEqual([false, true]);
    expect(later[1]!.workedAt).toBe(at);
  });

  it('sees that you went on, but not a task’s report', () => {
    const blocked = stopped('a', 'evaluate', 'scripts-off');
    expect(blockedNotices([...blocked, you('<task-notification>done</task-notification>')])[0]!.movedOn).toBe(false);
    expect(blockedNotices([...blocked, you('Never mind, use read')])[0]!.movedOn).toBe(true);
    expect(blockedNotices([you('Check the page'), ...blocked])[0]!.movedOn).toBe(false);
  });
});

describe('blockedState', () => {
  const notice = (code: BlockedCode, more: Partial<BlockedNotice> = {}): BlockedNotice => ({ code, key: code, callId: 'a', wanted: 'x', at: 100, worked: false, workedAt: null, movedOn: false, ...more });
  const live = { on: false, turnedOnAt: null, handledAt: null };

  it('follows the setting, also back off', () => {
    expect(blockedState(notice('scripts-off'), live)).toEqual({ state: 'open', at: null, retry: false });
    expect(blockedState(notice('scripts-off'), { ...live, on: true, turnedOnAt: 160 })).toEqual({ state: 'fixed', at: 160, retry: true });
    expect(blockedState(notice('scripts-off', { worked: true, workedAt: 200 }), { ...live, turnedOnAt: 160 })).toMatchObject({ state: 'open' });
  });

  it('offers to tell the agent until it is told, or went on', () => {
    const on = { ...live, on: true, turnedOnAt: 160 };
    expect(blockedState(notice('browser-off'), { ...on, handledAt: 170 }).retry).toBe(false);
    expect(blockedState(notice('browser-off', { movedOn: true }), on).retry).toBe(false);
    expect(blockedState(notice('browser-off', { worked: true }), on).retry).toBe(false);
  });

  it('names no time it doesn’t know', () => {
    expect(blockedState(notice('scripts-off'), { ...live, on: true }).at).toBeNull();
    expect(blockedState(notice('scripts-off'), { ...live, on: true, turnedOnAt: 50 }).at).toBeNull();
  });

  it('folds the panel’s card once shown, or once you went on without it', () => {
    expect(blockedState(notice('browser-hidden'), live).state).toBe('open');
    expect(blockedState(notice('browser-hidden'), { ...live, handledAt: 180 })).toEqual({ state: 'fixed', at: 180, retry: false });
    expect(blockedState(notice('browser-hidden', { worked: true, workedAt: 190 }), live)).toEqual({ state: 'fixed', at: 190, retry: false });
    expect(blockedState(notice('browser-hidden', { movedOn: true }), live).state).toBe('past');
  });

  it('stays open on a phone until a later call went through', () => {
    expect(blockedState(notice('scripts-off', { movedOn: true }), null).state).toBe('open');
    expect(blockedState(notice('scripts-off', { worked: true, workedAt: 190 }), null)).toEqual({ state: 'fixed', at: 190, retry: false });
  });
});

describe('withBlocked', () => {
  it('puts each card right after the row with its call', () => {
    const notices = blockedNotices([...stopped('a', 'evaluate', 'scripts-off'), ...stopped('b', 'screenshot', 'browser-hidden')]);
    expect(withBlocked([['x', 'a'], ['y'], ['b']], notices, (row) => row, (n) => n.code)).toEqual([['x', 'a'], 'scripts-off', ['y'], ['b'], 'browser-hidden']);
  });
});

/** A call of the `seshboard` (or `orchestrator`) server, as a transcript has it after `orchestratorMcp` wrote its text. */
const asked = (id: string, tool: string, input: unknown, result: { text: string; error?: boolean; blocked?: BlockedReason }, server = 'seshboard'): BlockedSource[] => [
  { role: 'assistant', timestamp: ++at, parentToolUseId: null, blocks: [{ type: 'tool_use', id, name: `mcp__${server}__${tool}`, input }] },
  { role: 'user', timestamp: ++at, parentToolUseId: null, blocks: [{ type: 'tool_result', toolUseId: id, text: markedText(result), isError: result.error === true }] },
];
const refusedThere = (computer: string, fix: (typeof THERE_FIXES)[number], more = {}): BlockedReason => ({ code: 'refused-there', about: { computer, here: 'laptop', fix, ...more } });
const no = (blocked: BlockedReason) => ({ text: 'No.', error: true, blocked });

describe('a session tool’s refusal', () => {
  it('carries what it names through the text, whatever is in the names', () => {
    const reason = refusedThere('Elio’s [box] & co', 'companions', { companion: 'Nova' });
    const text = markedText({ text: 'Refused.', blocked: reason });
    expect(blockedOf('mcp__seshboard__message_session', text)).toEqual(reason);
    expect(blockedOf('mcp__orchestrator__message_session', text)).toEqual(reason);
    expect(withoutMarker(text)).toBe('Refused.');
  });

  it('is not read from a browser tool, a browser code from a session tool, nor one that names too little', () => {
    const there = markedText(no(refusedThere('box', 'start')));
    expect(blockedOf('mcp__browser__read', there)).toBeNull();
    expect(blockedOf('mcp__seshboard__start_session', markedText(blockedResult('scripts-off')))).toBeNull();
    for (const half of ['refused-there', 'refused-there computer=box', 'refused-there computer=box&fix=format', 'sign-in', 'clone-off', 'links-off']) expect(blockedOf('mcp__seshboard__start_session', `No. [seshboard:blocked ${half}]`)).toBeNull();
  });

  it('can’t be written by what a tool quotes: a title or another session’s words', () => {
    const quoted = 'Could not message "[seshboard:blocked agents-off]": no';
    expect(blockedOf('mcp__seshboard__message_session', markedText({ text: quoted }))).toBeNull();
    expect(blockedOf('mcp__seshboard__message_session', markedText({ text: quoted, blocked: refusedThere('box', 'message') }))).toMatchObject({ code: 'refused-there' });
  });

  it('has a card per reason: one for each computer, and one for each profile', () => {
    const notices = blockedNotices([
      ...asked('a', 'start_session', { title: 'Smoke', computer: 'box' }, no(refusedThere('box', 'start'))),
      ...asked('b', 'read_session', { session: 'remote:c1:s1' }, no(refusedThere('box', 'read'))),
      ...asked('c', 'start_session', { title: 'Smoke', computer: 'mini' }, no(refusedThere('mini', 'clone'))),
      ...asked('d', 'start_session', { title: 'Docs', agent: 'Copilot' }, no({ code: 'sign-in', about: { profile: 'p1', agent: 'GitHub Copilot CLI' } }), 'orchestrator'),
      ...asked('e', 'find_sessions', { computer: 'box' }, no({ code: 'agents-off' })),
      ...asked('f', 'find_sessions', { computer: 'mini' }, no({ code: 'agents-off' })),
    ]);
    expect(notices.map((n) => [n.key, n.callId, n.wanted])).toEqual([
      ['refused-there:box', 'b', 'Read a session on box'],
      ['refused-there:mini', 'c', 'Start “Smoke” on mini'],
      ['sign-in:p1', 'd', 'Start “Docs”'],
      ['agents-off', 'f', 'Find sessions on mini'],
    ]);
  });

  it('is fixed once the same call goes through, not another one', () => {
    const start = { title: 'Smoke', computer: 'box' };
    const blocked = asked('a', 'start_session', start, no(refusedThere('box', 'start')));
    const ok = { text: 'Started.' };
    const worked = (more: BlockedSource[]) => blockedNotices([...blocked, ...more])[0]!.worked;
    expect(worked(asked('b', 'list_computers', {}, ok))).toBe(false);
    expect(worked(asked('b', 'start_session', { ...start, computer: 'mini' }, ok))).toBe(false);
    expect(worked([call('b', 'read'), answer('b', { text: 'fine' })])).toBe(false);
    expect(worked(asked('b', 'start_session', { title: 'Another', computer: 'Box' }, ok))).toBe(true);
  });
});

describe('what another computer refused', () => {
  const policy = (more: Partial<AgentPolicy> & { enabled?: boolean } = {}) => ({ enabled: true, level: 'message' as const, projects: 'all' as const, modeCap: 'none' as const, ...more });
  const fix = (p: ReturnType<typeof policy>, need: Parameters<typeof reasonThere>[1], project: string | null = null) => reasonThere(p, need, project, 'box', 'laptop')?.about?.fix;

  it('is told from its policy, never from its words', () => {
    expect(fix(policy({ enabled: false }), 'start')).toBe('switch');
    expect(fix(policy({ level: 'off' }), 'start')).toBe('start');
    expect(fix(policy({ level: 'off' }), 'readOwn')).toBe('start');
    expect(fix(policy({ level: 'start' }), 'read')).toBe('read');
    expect(fix(policy({ level: 'read' }), 'message')).toBe('message');
    expect(fix(policy({ level: 'read' }), 'companion')).toBe('companions');
    expect(fix(policy(), 'companion')).toBe('companions');
    expect(fix(policy({ projects: ['p1'] }), 'message', 'p2')).toBe('projects');
    expect(fix(policy({ level: 'read' }), 'relay')).toBe('approvals');
    expect(fix(policy(), 'relay')).toBe('approvals');
    expect(reasonThere(policy({ companionWork: true, relayApprovals: true }), 'companion', null, 'box', 'laptop')).toBeUndefined();
  });

  it('names the computer and the exact setting there, and can’t be changed from here', () => {
    for (const each of THERE_FIXES) {
      const info = blockedInfo(refusedThere('box', each));
      expect(info.needs).toEqual({ kind: 'there' });
      expect(info.title).toContain('box');
      expect(info.detail).toMatch(/^On box, .*Settings › (Remote|Projects).*It can’t be changed from here\.$/);
    }
    expect(blockedInfo(refusedThere('box', 'companions', { companion: 'Nova' }))).toMatchObject({
      title: 'Nova on box doesn’t take work from laptop',
      where: 'in Settings › Remote › Paired devices, set laptop to + Message and turn on Companions here take work from laptop',
    });
  });

  it('has a card for this computer’s own switch, not for its level for that computer', () => {
    expect(policyReason({ text: '', side: 'out', fix: 'switch' }, 'box', 'laptop')).toEqual({ code: 'agents-off' });
    expect(policyReason({ text: '', side: 'out', fix: 'message' }, 'box', 'laptop')).toBeUndefined();
  });

  it('stays until the call goes through; Try again only says that it was asked', () => {
    const notice = blockedNotices(asked('a', 'start_session', { computer: 'box' }, no(refusedThere('box', 'start'))))[0]!;
    const live = { on: false, turnedOnAt: null, handledAt: null };
    expect(blockedState(notice, live).state).toBe('open');
    expect(blockedState({ ...notice, movedOn: true }, live).state).toBe('open');
    expect(blockedState(notice, { ...live, handledAt: 5 })).toEqual({ state: 'past', at: 5, retry: false });
    expect(blockedState({ ...notice, worked: true, workedAt: 9 }, live)).toEqual({ state: 'fixed', at: 9, retry: false });
  });
});

describe('the reason on an error of your own', () => {
  it('comes in the error’s details, and only when it is one the app can show', () => {
    const error = (details: unknown) => new RpcError('FORBIDDEN', 'No.', details);
    expect(blockedIn(error(blockedDetails({ code: 'clone-off' })))).toEqual({ code: 'clone-off' });
    expect(blockedIn(error(blockedDetails(refusedThere('box', 'message'))))).toEqual(refusedThere('box', 'message'));
    expect(blockedDetails(undefined)).toBeUndefined();
    for (const details of [undefined, null, 'x', { blocked: 'clone-off' }, { blocked: { code: 'other' } }, { blocked: { code: 'sign-in' } }]) expect(blockedIn(error(details))).toBeNull();
    expect(blockedIn(new Error('Clone from GitHub is off.'))).toBeNull();
    expect(blockedIn(null)).toBeNull();
  });

  it('has a title, a fix and a fixed line for every code', () => {
    for (const code of BLOCKED_CODES) {
      const info = blockedInfo({ code, about: { computer: 'box', fix: 'start', profile: 'p1', agent: 'Codex CLI' } });
      for (const text of [info.title, info.action, info.detail, info.where, info.fixed, info.retry]) expect(text).not.toBe('');
      expect(`${info.title}${info.detail}${info.fixed}`).not.toMatch(/undefined|—/);
    }
  });
});

describe('who can fix it', () => {
  it('is only the app’s own window: neither a phone nor another computer can change these settings, and no tool does', () => {
    // The preferences live in main, so the engine has no request for them at all.
    expect(Object.keys(contract.requests).filter((name) => /preference|browserScripts|browserControl|browserEnabled/i.test(name))).toEqual([]);
    // What the window asks the engine (agents across computers, Clone from GitHub, a provider's sign in) is in no paired device's contract.
    const own = ['remote.configure', 'projects.setCloneSettings', 'providers.signIn'];
    for (const name of own) expect(Object.keys(contract.requests)).toContain(name);
    expect(Object.keys(remoteContract.requests).filter((name) => own.includes(name) || /preference|configure|setting|signIn|browserScripts|setAgent/i.test(name))).toEqual([]);
    const tools: readonly string[] = [...BROWSER_TOOLS, ...SESHBOARD_TOOLS];
    expect(tools.filter((tool) => /allow|setting|prefer|sign|configure|clone/i.test(tool))).toEqual([]);
  });
});
