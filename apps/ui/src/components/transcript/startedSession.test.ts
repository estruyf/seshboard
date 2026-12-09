import { describe, expect, it } from 'vitest';
import { isStartTool, startedSession } from './startedSession.ts';

const START = 'mcp__seshboard__start_session';
const ORCH = 'mcp__seshboard__start_orchestrator';
const ok = (text: string) => ({ text, isError: false });

describe('startedSession', () => {
  it('reads a local session a companion started', () => {
    const text = 'The user allowed it. Started "Browser history" in seshboard as session 1f2e3d4c-aaaa-bbbb-cccc-111122223333, in its own worktree. list_sessions and wait_for_session follow it.';
    expect(startedSession(START, { title: 'History' }, ok(text))).toEqual({ kind: 'started', sessionId: '1f2e3d4c-aaaa-bbbb-cccc-111122223333', title: 'Browser history' });
  });

  it('reads a session started on another computer, with its remote id', () => {
    const text = 'The user allowed it. Started "Windows smoke" on Win box as session remote:dev-7:9a8b7c6d, in its project "seshboard". It runs on its own there, with that computer’s limits.';
    expect(startedSession(START, {}, ok(text))).toEqual({ kind: 'started', sessionId: 'remote:dev-7:9a8b7c6d', title: 'Windows smoke' });
  });

  it('reads an orchestrator, titled by its goal', () => {
    const text = 'Started an orchestrator in seshboard as session abc-123. It starts its own sessions; list_sessions, read_session and message_session follow it.';
    expect(startedSession(ORCH, { goal: 'Ship the   job filter' }, ok(text))).toEqual({ kind: 'started', sessionId: 'abc-123', title: 'Orchestrator: Ship the job filter' });
  });

  it('says a queued or denied start, without a session', () => {
    expect(startedSession(START, {}, ok('The user allowed it. "Fix login" waits in the queue: the focus limit is reached. Seshboard starts it by itself in web. Do not start it again.'))).toEqual({ kind: 'queued', title: 'Fix login' });
    expect(startedSession(START, {}, ok('The user did not start "Fix login". Do not ask again for it; go on.'))).toEqual({ kind: 'denied', title: 'Fix login' });
    expect(startedSession(ORCH, { goal: 'Big job' }, ok('The user did not start the orchestrator. Do not ask again for it; go on.'))).toEqual({ kind: 'denied', title: 'Orchestrator: Big job' });
    expect(startedSession(ORCH, { goal: 'Big job' }, ok('The orchestrator can’t start now: the usage limit. Tell the user, and try again later.'))).toEqual({ kind: 'denied', title: 'Orchestrator: Big job' });
  });

  it('is a failure on an error, and nothing while running or for another tool', () => {
    expect(startedSession(START, { title: 'X' }, { text: 'boom', isError: true })).toEqual({ kind: 'failed', title: 'X' });
    expect(startedSession(START, { title: 'X' }, null)).toBeNull();
    expect(startedSession('mcp__seshboard__read_session', {}, ok('as session abc'))).toBeNull();
    expect(startedSession('start_session', {}, ok('as session abc'))).toBeNull();
  });

  it('knows the start tools by their MCP name', () => {
    expect(isStartTool(START)).toBe(true);
    expect(isStartTool(ORCH)).toBe(true);
    expect(isStartTool('mcp__orchestrator__start_session')).toBe(true);
    expect(isStartTool('Bash')).toBe(false);
  });
});
