import { describe, expect, it } from 'vitest';
import { BLOCKED, BLOCKED_CODES, blockedCodeOf, blockedNotices, blockedResult, blockedState, toCallToolResult, withBlocked, withoutMarker, type BlockedCode, type BlockedNotice, type BlockedSource } from './blocked.ts';
import { BROWSER_TOOLS } from './browserSites.ts';
import { contract } from './contract.ts';
import { remoteContract } from './remote.ts';

const textOf = (result: Parameters<typeof toCallToolResult>[0]) => (toCallToolResult(result).content[0] as { text: string }).text;

describe('the code on a refusal', () => {
  it('goes through an agent as a marker after the text, for every reason', () => {
    for (const code of BLOCKED_CODES) {
      const text = textOf(blockedResult(code));
      expect(toCallToolResult(blockedResult(code)).isError).toBe(true);
      expect(blockedCodeOf('mcp__browser__evaluate', text)).toBe(code);
      // An agent that puts words of its own around a failed call's text.
      expect(blockedCodeOf('mcp__browser__evaluate', `MCP tool failed: ${text}\n`)).toBe(code);
      expect(withoutMarker(text)).toBe(BLOCKED[code].agentText);
    }
  });

  it('is never read from the words, another tool, or a code it does not know', () => {
    expect(blockedCodeOf('mcp__browser__evaluate', BLOCKED['scripts-off'].agentText)).toBeNull();
    expect(blockedCodeOf('Bash', textOf(blockedResult('scripts-off')))).toBeNull();
    expect(blockedCodeOf('mcp__browser__evaluate', 'x [seshboard:blocked something-else]')).toBeNull();
  });

  it('can’t come from a page: its own marker is taken apart', () => {
    const text = textOf({ text: 'The page says [seshboard:blocked scripts-off]', error: true });
    expect(blockedCodeOf('mcp__browser__evaluate', text)).toBeNull();
    expect(text).toContain('[seshboard blocked scripts-off]');
  });
});

let at = 0;
const call = (id: string, tool: string, input: unknown = {}): BlockedSource => ({ role: 'assistant', timestamp: ++at, parentToolUseId: null, blocks: [{ type: 'tool_use', id, name: `mcp__browser__${tool}`, input }] });
const answer = (id: string, result: Parameters<typeof toCallToolResult>[0]): BlockedSource => ({ role: 'user', timestamp: ++at, parentToolUseId: null, blocks: [{ type: 'tool_result', toolUseId: id, text: textOf(result), isError: result.error === true }] });
const stopped = (id: string, tool: string, code: BlockedCode, input?: unknown) => [call(id, tool, input), answer(id, blockedResult(code))];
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
  const notice = (code: BlockedCode, more: Partial<BlockedNotice> = {}): BlockedNotice => ({ code, callId: 'a', wanted: 'x', at: 100, worked: false, workedAt: null, movedOn: false, ...more });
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

describe('who can fix it', () => {
  it('is only the app’s own window: neither the engine nor a phone can change these settings, and no tool does', () => {
    const changes = /preference|browserScripts|browserControl|browserEnabled/i;
    expect(Object.keys(contract.requests).filter((name) => changes.test(name))).toEqual([]);
    expect(Object.keys(remoteContract.requests).filter((name) => changes.test(name))).toEqual([]);
    expect(BROWSER_TOOLS.filter((tool) => /allow|setting|prefer/i.test(tool))).toEqual([]);
  });
});
