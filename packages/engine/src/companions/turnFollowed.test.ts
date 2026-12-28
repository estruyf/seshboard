import { describe, expect, it } from 'vitest';
import { writeCompanionReply, writeSessionUpdate, type CompanionStarted, type TranscriptMessage } from '@seshboard/protocol';
import { turnFollowed } from './turnFollowed.ts';

const JOB = '11111111-1111-4111-8111-111111111111';
const started = [{ sessionId: JOB, title: 'Fix the login page', projectRoot: '/p', startedAt: 2_000, kind: 'worker' }] as CompanionStarted[];
let at = 0;
const message = (uuid: string, role: 'user' | 'assistant', block: object): TranscriptMessage => ({ uuid, role, timestamp: (at += 1_000), parentToolUseId: null, model: null, blocks: [block as never] });
const say = (uuid: string, role: 'user' | 'assistant', text: string) => message(uuid, role, { type: 'text', text });
const start = [message('call', 'assistant', { type: 'tool_use', id: 't1', name: 'mcp__seshboard__start_session', input: { title: 'Fix the login page' }, truncated: false }), message('done', 'user', { type: 'tool_result', toolUseId: 't1', isError: false, text: `Started "Fix the login page" in p as session ${JOB}.`, truncated: false })];
const report = say('update', 'user', writeSessionUpdate({ sessionId: JOB, title: 'Fix the login page', end: 'finished', did: ['Fixed it'], need: null, pr: null }));
const asked = [say('ask', 'user', 'Fix the login page'), ...start, say('ok', 'assistant', 'On it.')];

describe('turnFollowed', () => {
  it('tells you what is said in the chat, and in a thread you started', () => {
    expect(turnFollowed({ messages: asked, started, relays: [], follows: {} })).toBe(true);
    expect(turnFollowed({ messages: [...asked, report, say('told', 'assistant', 'It is fixed.')], started, relays: [], follows: {} })).toBe(true);
  });

  it('keeps quiet about a thread you stopped following, not about the chat', () => {
    const messages = [...asked, report, say('told', 'assistant', 'It is fixed.')];
    expect(turnFollowed({ messages, started, relays: [], follows: { ask: false } })).toBe(false);
    expect(turnFollowed({ messages: [...messages, say('next', 'user', 'What is next?'), say('plan', 'assistant', 'Nothing.')], started, relays: [], follows: { ask: false } })).toBe(true);
  });

  it('tells you about an answer in the chat, also when a report was steered in after a long step', () => {
    const later = (m: TranscriptMessage, minutes: number) => ({ ...m, timestamp: 1_000_000 + minutes * 60_000 });
    const step = [later(message('step', 'assistant', { type: 'tool_use', id: 't2', name: 'Bash', input: {}, truncated: false }), 1), later(message('stepped', 'user', { type: 'tool_result', toolUseId: 't2', isError: false, text: 'ok', truncated: false }), 9)];
    const messages = [...asked, later(say('q', 'user', 'Which Node do they use?'), 0), ...step, later(report, 9), later(say('answer', 'assistant', 'Node 22.'), 10)];
    expect(turnFollowed({ messages, started, relays: [], follows: { ask: false } })).toBe(true);
  });

  it('keeps quiet about work the companion started by itself, until you follow it or write in its thread', () => {
    const own = [say('duty', 'assistant', 'The login page fails its test, so I look at it.'), ...start, report, say('told', 'assistant', 'It is fixed.')];
    expect(turnFollowed({ messages: own, started, relays: [], follows: {} })).toBe(false);
    expect(turnFollowed({ messages: own, started, relays: [], follows: { 'duty:0': true } })).toBe(true);
    const reply = say('mine', 'user', writeCompanionReply({ to: { key: 'duty:0', who: 'companion', job: null, excerpt: 'The login page fails' }, text: 'Push it.' }));
    expect(turnFollowed({ messages: [...own, reply, say('pushed', 'assistant', 'Pushed.')], started, relays: [], follows: {} })).toBe(true);
  });
});
