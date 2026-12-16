import { describe, expect, it } from 'vitest';
import type { RemoteSessions } from '@seshboard/protocol/client';
import { RemoteAttention } from './remoteAttention.ts';

type Session = RemoteSessions['sessions'][number];
type Prompt = RemoteSessions['prompts'][number];

const studio = { id: 'c1', name: 'studio' };
const session = (id: string, status: Session['status'], parentId: string | null = null): Session => ({ id, title: `Session ${id}`, status, parentId }) as Session;
const prompt = (requestId: string, sessionId: string, toolName = 'Bash'): Prompt => ({ requestId, sessionId, toolName }) as Prompt;
const list = (sessions: Session[], prompts: Prompt[] = []) => ({ sessions, prompts });

describe('RemoteAttention', () => {
  it('sets what was already so from the first list, then tells what changed', () => {
    const attention = new RemoteAttention();
    expect(attention.onList(studio, list([session('a', 'working')], [prompt('p0', 'a')]))).toEqual([]);
    const events = attention.onList(studio, list([session('a', 'needs-you'), session('b', 'working')], [prompt('p0', 'a'), prompt('p1', 'b', 'AskUserQuestion')]));
    expect(events).toEqual([{ kind: 'needs-you', sessionId: 'remote:c1:b', title: 'Claude has a question', body: 'Session b · on studio' }]);
  });

  it('names an approval card by its title, and says once what can only be answered there', () => {
    const attention = new RemoteAttention();
    attention.onList(studio, list([session('a', 'working'), session('b', 'working')]));
    const card = { ...prompt('p1', 'a', 'mcp__seshboard__save_schedule'), title: 'Claude Code wants to save a schedule: “Upstream watch”', approval: {} } as Prompt;
    const now = { ...list([session('a', 'needs-you'), session('b', 'needs-you')], [card]), waiting: [{ requestId: 'w1', sessionId: 'b', what: 'open a page for an MCP server', createdAt: 1 }] };
    expect(attention.onList(studio, now).map((e) => [e.sessionId, e.title, e.body])).toEqual([
      ['remote:c1:a', 'Claude Code wants to save a schedule: “Upstream watch”', 'Session a · on studio'],
      ['remote:c1:b', 'Waiting for you on studio: open a page for an MCP server', 'Session b'],
    ]);
    expect(attention.onList(studio, now)).toEqual([]);
  });

  it('says a turn finished or failed, but not for a pipeline step', () => {
    const attention = new RemoteAttention();
    attention.onList(studio, list([session('a', 'working'), session('b', 'working'), session('s', 'working', 'a')]));
    const events = attention.onList(studio, list([session('a', 'unread'), session('b', 'error'), session('s', 'idle', 'a')]));
    expect(events.map((e) => [e.kind, e.sessionId, e.title])).toEqual([
      ['finished', 'remote:c1:a', 'Claude finished'],
      ['failed', 'remote:c1:b', 'Claude Code stopped with an error'],
    ]);
  });

  it('sends nothing of its own when a companion\'s job there finishes, with the flag or from an older computer without it', () => {
    const attention = new RemoteAttention();
    const job = { ...session('j', 'working'), startedByCompanion: 'innie' } as Session;
    const innie = { id: 'innie', name: 'Innie', sessionId: 'chat', projects: 'All projects', paused: false, state: 'idle' as const, working: 0, needsYou: 0, started: ['old'] };
    attention.onList(studio, { ...list([job, session('old', 'working'), session('mine', 'working'), session('bad', 'working')]), companions: [{ ...innie, started: ['old', 'bad'] }] });
    const events = attention.onList(studio, { ...list([{ ...job, status: 'unread' }, session('old', 'unread'), session('mine', 'unread'), session('bad', 'error')]), companions: [{ ...innie, started: ['old', 'bad'] }] });
    // A job's failure still says so.
    expect(events.map((e) => [e.kind, e.sessionId])).toEqual([
      ['finished', 'remote:c1:mine'],
      ['failed', 'remote:c1:bad'],
    ]);
  });

  it("names another provider's sessions, and a newer computer's unknown one neutrally", () => {
    const attention = new RemoteAttention();
    const codex = (id: string, status: Session['status'], provider: string) => ({ ...session(id, status), provider }) as Session;
    attention.onList(studio, list([codex('a', 'working', 'codex'), codex('b', 'working', 'codex'), codex('c', 'working', 'cursor')]));
    const events = attention.onList(studio, list([codex('a', 'unread', 'codex'), codex('b', 'error', 'codex'), codex('c', 'needs-you', 'cursor')], [prompt('p1', 'c', 'AskUserQuestion')]));
    expect(events.map((e) => e.title)).toEqual(['The agent has a question', 'Codex finished', 'OpenAI Codex stopped with an error']);
  });

  it('shows only needs you, or nothing, as the computer\'s notifications say, and keeps up while they are off', () => {
    const attention = new RemoteAttention();
    const needsYou = { ...studio, notify: 'needs-you' as const };
    attention.onList(needsYou, list([session('a', 'working'), session('b', 'working')]));
    const events = attention.onList(needsYou, list([session('a', 'unread'), session('b', 'error')], [prompt('p1', 'a')]));
    expect(events.map((e) => e.kind)).toEqual(['needs-you']);

    const off = { ...studio, notify: 'off' as const };
    expect(attention.onList(off, list([session('a', 'working')], [prompt('p1', 'a'), prompt('p2', 'a')]))).toEqual([]);
    // Back on: what happened while they were off is not news.
    expect(attention.onList(studio, list([session('a', 'working')], [prompt('p1', 'a'), prompt('p2', 'a')]))).toEqual([]);
    expect(attention.onList(studio, list([session('a', 'idle')])).map((e) => e.kind)).toEqual(['finished']);
  });

  it('keeps only the sessions that are mine there, and their sub-sessions, for Only mine', () => {
    const attention = new RemoteAttention();
    const onlyMine = { ...studio, notify: 'started-here' as const, mineHere: ['mine'] };
    const working = [session('mine', 'working'), session('step', 'working', 'mine'), session('theirs', 'working')];
    attention.onList(onlyMine, list(working));
    const events = attention.onList(onlyMine, list([session('mine', 'unread'), session('step', 'error', 'mine'), session('theirs', 'unread')], [prompt('p1', 'step'), prompt('p2', 'theirs')]));
    expect(events.map((e) => [e.kind, e.sessionId])).toEqual([
      ['needs-you', 'remote:c1:step'],
      ['finished', 'remote:c1:mine'],
      ['failed', 'remote:c1:step'],
    ]);
  });

  it('starts over, silently, after a computer was away', () => {
    const attention = new RemoteAttention();
    attention.onList(studio, list([session('a', 'working')]));
    attention.forget('c1');
    expect(attention.onList(studio, list([session('a', 'idle')], [prompt('p1', 'a')]))).toEqual([]);
  });
});
