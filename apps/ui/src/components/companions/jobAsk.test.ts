import { describe, expect, it } from 'vitest';
import type { PermissionRequest, RemotePrompt } from '@seshboard/protocol/client';
import { answersOnCard, jobAsk, jobAskId, jobAskKind, jobAskLine } from './jobAsk.ts';
import { answeredLine, outcomeOf } from '../../state/companionQuestions.ts';

const request = (over: Partial<PermissionRequest> = {}): PermissionRequest => ({
  requestId: 'r1',
  sessionId: 'job-1',
  toolName: 'Bash',
  toolUseId: null,
  input: { command: 'npm test' },
  title: null,
  description: null,
  decisionReason: null,
  blockedPath: null,
  alwaysLabel: null,
  agentId: null,
  createdAt: 100,
  ...over,
});

const question = request({ requestId: 'q1', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Should companion messages count toward the focus limit?', options: [{ label: 'Yes' }, { label: 'No' }] }] } });

const prompt = (over: Partial<RemotePrompt> = {}): RemotePrompt => ({ requestId: 'p1', sessionId: 's9', toolName: 'Edit', input: {}, title: null, description: null, alwaysLabel: null, createdAt: 50, ...over });

describe('jobAsk', () => {
  it("finds the job session's question, not another session's", () => {
    const ask = jobAsk('job-1', [request({ requestId: 'other', sessionId: 'job-2' }), question], new Map(), []);
    expect(ask?.kind).toBe('local');
    expect(jobAskId(ask)).toBe('q1');
    expect(jobAskKind(ask!)).toBe('question');
  });

  it('takes the oldest request first', () => {
    const ask = jobAsk('job-1', [request({ requestId: 'late', createdAt: 300 }), request({ requestId: 'early', createdAt: 10 })], new Map(), []);
    expect(jobAskId(ask)).toBe('early');
  });

  it('is null once the request is answered, here or in the session', () => {
    // Answering anywhere removes the request from the host's list: the card clears with it.
    const before = [question];
    expect(jobAsk('job-1', before, new Map(), [])).not.toBeNull();
    expect(jobAsk('job-1', [], new Map(), [])).toBeNull();
  });

  it("reads a job on another computer from that computer's prompts", () => {
    const lists = new Map([['mac', { prompts: [prompt({ sessionId: 'other' }), prompt()] }]]);
    const ask = jobAsk('remote:mac:s9', [], lists, [{ id: 'mac', name: 'Studio', connected: true }]);
    expect(ask).toMatchObject({ kind: 'remote', computerId: 'mac', computerName: 'Studio' });
    expect(jobAskId(ask)).toBe('p1');
  });

  it('leaves an approval card to its own buttons, and says where a job waits when its card can’t come here', () => {
    const computers = [{ id: 'mac', name: 'Studio', connected: true }];
    const card = prompt({ toolName: 'mcp__seshboard__save_schedule', title: 'Claude wants to save a schedule', approval: { kind: 'schedule', description: null, allowLabel: 'Save', lines: [], blocks: [], options: [], editor: false } });
    const ask = jobAsk('remote:mac:s9', [], new Map([['mac', { prompts: [card] }]]), computers)!;
    expect(answersOnCard(ask)).toBe(false);
    expect(jobAskLine(ask)).toBe('Asks: Claude wants to save a schedule');
    const waiting = jobAsk('remote:mac:s9', [], new Map([['mac', { prompts: [], waiting: [{ requestId: 'w', sessionId: 's9', what: 'open a page for an MCP server', createdAt: 1 }] }]]), computers);
    expect(waiting).toMatchObject({ kind: 'unreachable', reason: 'Waiting for you on Studio: open a page for an MCP server. Answer it there.' });
    // An older Seshboard there only says that it needs you.
    expect(jobAsk('remote:mac:s9', [], new Map([['mac', { prompts: [] }]]), computers, true)).toMatchObject({ kind: 'unreachable', reason: 'Waiting for you on Studio. Answer it there.' });
    expect(jobAsk('remote:mac:s9', [], new Map([['mac', { prompts: [] }]]), computers)).toBeNull();
  });

  it("says why a job on a computer that isn't connected can't be answered here", () => {
    const computers = [{ id: 'mac', name: 'Studio', connected: false }];
    expect(jobAsk('remote:mac:s9', [], new Map(), computers)).toBeNull();
    const ask = jobAsk('remote:mac:s9', [], new Map(), computers, true);
    expect(ask?.kind).toBe('unreachable');
    expect(ask && ask.kind === 'unreachable' && ask.reason).toContain("Studio isn't connected");
    expect(jobAskId(ask)).toBeNull();
  });
});

describe('the job card', () => {
  it("shows the question's title on its line", () => {
    expect(jobAskLine({ kind: 'local', request: question })).toBe('Asks: Should companion messages count toward the focus limit?');
    expect(jobAskLine({ kind: 'local', request: request({ toolName: 'ExitPlanMode', input: { plan: '…' } }) })).toBe('Asks: Ready to start its plan?');
    expect(jobAskLine({ kind: 'local', request: request() })).toBe('Asks to run: npm test');
    expect(jobAskLine({ kind: 'local', request: request({ title: 'Claude wants to edit a.ts' }) })).toBe('Asks: Claude wants to edit a.ts');
    expect(jobAskLine({ kind: 'remote', computerId: 'mac', computerName: 'Studio', prompt: prompt({ toolName: 'mcp__github__create_issue' }) })).toBe('Asks to use create_issue');
  });

  it('answers a plain permission with Allow and Not now, and opens the thread for the rest', () => {
    expect(answersOnCard({ kind: 'local', request: request() })).toBe(true);
    expect(answersOnCard({ kind: 'remote', computerId: 'mac', computerName: 'Studio', prompt: prompt() })).toBe(true);
    expect(answersOnCard({ kind: 'local', request: question })).toBe(false);
    expect(answersOnCard({ kind: 'local', request: request({ toolName: 'ExitPlanMode' }) })).toBe(false);
    expect(answersOnCard({ kind: 'local', request: request({ approval: { kind: 'session' } as unknown as PermissionRequest['approval'] }) })).toBe(false);
  });

  it('folds an answer to one line', () => {
    const at = new Date(2026, 11, 10, 12, 4).getTime();
    expect(answeredLine(outcomeOf({ behavior: 'allow', always: false }, 'AskUserQuestion'), at)).toBe('Answered · 12:04');
    expect(answeredLine(outcomeOf({ behavior: 'allow', always: false }, 'Bash'), at)).toBe('Allowed · 12:04');
    expect(answeredLine(outcomeOf({ behavior: 'deny', message: 'no' }, 'Bash'), at)).toBe('Not now · 12:04');
  });
});
