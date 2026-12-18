import { describe, expect, it } from 'vitest';
import { companionPanel, needsCount, panelStateLine, reachLine, requestLine, sessionPanelStatus, startedComputerOf, startOfDay, type PanelStatus } from './companionPanel.ts';

const now = new Date(2026, 11, 7, 15, 0).getTime();
const today = new Date(2026, 11, 7, 9, 0).getTime();
const yesterday = new Date(2026, 11, 6, 18, 0).getTime();
const started = (sessionId: string, startedAt = today) => ({ sessionId, title: sessionId, projectRoot: `/p/${sessionId}`, startedAt });
const nova = { sessionId: 'chat', started: [started('asks', today + 3), started('review', today + 2), started('failed', today + 1), started('works'), started('done'), started('old', yesterday), started('quiet')] };
const status: Record<string, PanelStatus> = { asks: 'needs-you', review: 'unread', failed: 'error', works: 'running', done: 'idle', old: null, quiet: 'background' };
const at: Record<string, number> = { asks: today + 1, review: today + 2, failed: today + 3, works: today + 4, done: today + 5, old: yesterday, quiet: today + 6 };
const request = (requestId: string, sessionId: string, extra: Partial<{ toolName: string; title: string | null; input: unknown; createdAt: number }> = {}) => ({ requestId, sessionId, toolName: 'Bash', title: 'Claude wants to run a command', input: {}, createdAt: today, ...extra });

describe('companionPanel', () => {
  const panel = companionPanel(nova, (id) => status[id], (id) => at[id] ?? null, [request('r1', 'chat', { toolName: 'AskUserQuestion', input: { questions: [{ question: 'Can I run the migration on intranet?\nIt changes two columns.' }] } }), request('r2', 'elsewhere')], now);

  it('lists its own open questions under Needs you, in plain words', () => {
    expect(panel.own).toEqual([{ requestId: 'r1', sessionId: 'chat', text: 'Can I run the migration on intranet?', at: today }]);
  });

  it('counts an approval, a question and a failure of its sessions as needs you, longest waiting first', () => {
    expect(panel.needs.map((s) => s.sessionId)).toEqual(['asks', 'failed']);
    expect(needsCount(panel)).toBe(3);
  });

  it('lists a finished session not read yet under To review, not Needs you or Done today', () => {
    expect(panel.toReview.map((s) => s.sessionId)).toEqual(['review']);
  });

  it('keeps a read one in To review while `reviewOf` holds it open, then Done today', () => {
    const held = companionPanel(nova, (id) => status[id], (id) => at[id] ?? null, [], now, (id) => (id === 'done' ? 'review' : null));
    expect(held.toReview.map((s) => s.sessionId)).toEqual(['review', 'done']);
    expect(held.toFollowUp).toEqual([]);
    expect(held.doneToday).toEqual([]);
    // It never holds one that runs or waits on you.
    const busy = companionPanel(nova, (id) => status[id], (id) => at[id] ?? null, [], now, () => 'follow-up');
    expect(busy.running.map((s) => s.sessionId)).toEqual(['quiet', 'works']);
    expect(busy.needs.map((s) => s.sessionId)).toEqual(['asks', 'failed']);
  });

  it('lists a read one with work pending under To follow up, an unread one with work pending under To review', () => {
    const pending = companionPanel(nova, (id) => status[id], (id) => at[id] ?? null, [], now, (id) => (id === 'done' || id === 'review' || id === 'old' ? 'follow-up' : null));
    // Unread: To review until you read it, whatever it has pending.
    expect(pending.toReview.map((s) => s.sessionId)).toEqual(['review']);
    // Read with work pending: To follow up, from before today too, oldest first.
    expect(pending.toFollowUp.map((s) => s.sessionId)).toEqual(['old', 'done']);
    expect(pending.doneToday).toEqual([]);
  });

  it('moves a job from To review to To follow up once read, and to Done today once its work clears', () => {
    const world = (st: PanelStatus, review: 'review' | 'follow-up' | null) => {
      const p = companionPanel({ sessionId: 'chat', started: [started('job')] }, () => st, () => today + 5, [], now, () => review);
      return p.toReview.length ? 'to-review' : p.toFollowUp.length ? 'to-follow-up' : p.doneToday.length ? 'done-today' : 'none';
    };
    expect(world('unread', 'follow-up')).toBe('to-review');
    expect(world('idle', 'follow-up')).toBe('to-follow-up');
    expect(world('idle', null)).toBe('done-today');
  });

  it('lists a job whose session is marked Done under Done today, unread or with work pending, dated when it was marked', () => {
    const marked = companionPanel(nova, (id) => status[id], (id) => (id === 'old' ? today + 7 : (at[id] ?? null)), [], now, (id) => (id === 'review' || id === 'old' ? 'done' : null));
    expect(marked.toReview).toEqual([]);
    // Marked Done today, though it last worked yesterday.
    expect(marked.doneToday.map((s) => s.sessionId)).toContain('old');
    expect(marked.doneToday.map((s) => s.sessionId)).toContain('review');
  });

  it('lists what runs, in the background too, newest started first (by id for the same start)', () => {
    expect(panel.running.map((s) => s.sessionId)).toEqual(['quiet', 'works']);
  });

  it('lists what finished today, never what finished before', () => {
    expect(panel.doneToday.map((s) => s.sessionId)).toEqual(['done']);
  });

  it('never lists requests from outside its world', () => {
    expect(panel.own.some((r) => r.requestId === 'r2')).toBe(false);
  });

  it('treats a session with an open card as waiting, whatever its row says yet', () => {
    const asking = companionPanel(nova, (id) => status[id], () => null, [request('r3', 'works')], now);
    expect(asking.needs.map((s) => s.sessionId)).toContain('works');
    expect(asking.running.map((s) => s.sessionId)).not.toContain('works');
  });

  it('is empty without sessions or questions', () => {
    const empty = companionPanel({ sessionId: null, started: [] }, () => undefined, () => null, [], now);
    expect(empty).toEqual({ own: [], needs: [], toReview: [], toFollowUp: [], running: [], doneToday: [] });
    expect(needsCount(empty)).toBe(0);
  });

  it('dates a session not listed yet by its start', () => {
    const fresh = companionPanel({ sessionId: 'chat', started: [started('new', today)] }, () => 'idle', () => null, [], now);
    expect(fresh.doneToday[0]?.at).toBe(today);
  });
});

describe('the header', () => {
  it('says its state with how many run', () => {
    expect(panelStateLine('working', 2, false)).toBe('Working · 2 running');
    expect(panelStateLine('question', 0, false)).toBe('Has a question');
    expect(panelStateLine('idle', 1, true)).toBe('Paused · 1 running');
  });

  it('says its reach', () => {
    expect(reachLine(null)).toBe('All projects');
    expect(reachLine(['/a'])).toBe('1 project');
    expect(reachLine(['/a', '/b', '/c'])).toBe('3 projects');
    expect(reachLine([])).toBe('No projects');
    expect(reachLine(['/a'], 'anywhere')).toBe('1 project, Anywhere');
    expect(reachLine(null, 'anywhere')).toBe('All projects, Anywhere');
    expect(reachLine(['/a'], 'projects')).toBe('1 project');
    expect(reachLine(['/a'], 'folders', ['/x', '/y'])).toBe('1 project, 2 folders');
    expect(reachLine(null, 'folders', ['/x'])).toBe('All projects, 1 folder');
    // Folders kept under another reach are not reached, so not said.
    expect(reachLine(['/a'], 'projects', ['/x'])).toBe('1 project');
    expect(reachLine(['/a'], 'folders', [])).toBe('1 project');
  });

  it('takes a request to one line', () => {
    expect(requestLine({ toolName: 'Bash', title: null, input: {} })).toBe('It asks to use Bash');
    expect(requestLine({ toolName: 'Bash', title: 'Run the migration?\nmore', input: null })).toBe('Run the migration?');
  });

  it('starts the day at midnight', () => {
    expect(startOfDay(now)).toBe(new Date(2026, 11, 7).getTime());
  });
});

describe('sessions on another computer', () => {
  it('reads the computer from the key start_session gave', () => {
    expect(startedComputerOf('remote:1673b1a5-43a2:1a4eab4f-df39')).toBe('1673b1a5-43a2');
    expect(startedComputerOf('remote:a:b:c')).toBe('a:b');
    expect(startedComputerOf('1a4eab4f-df39')).toBeNull();
    expect(startedComputerOf('remote:broken')).toBeNull();
  });

  it('marks a session started there with its computer', () => {
    const panel = companionPanel({ sessionId: null, started: [started('remote:m1:x1')] }, () => 'running', () => null, [], now);
    expect(panel.running[0]?.computerId).toBe('m1');
  });

  it('reads a list’s state as that computer’s groups do', () => {
    expect(sessionPanelStatus({ status: 'working' }, true)).toBe('needs-you');
    expect(sessionPanelStatus({ status: 'working' }, false)).toBe('running');
    expect(sessionPanelStatus({ status: 'idle', unread: true }, false)).toBe('unread');
    expect(sessionPanelStatus({ status: 'background' }, false)).toBe('background');
    expect(sessionPanelStatus({ status: 'idle' }, false)).toBe('idle');
    expect(sessionPanelStatus({ status: 'other' }, false)).toBeNull();
  });
});

describe('a job reporting back (board 15)', () => {
  it('moves its row to its new group when its state changes: from Running to To review, then Done today once read', () => {
    const one = { sessionId: 'chat', started: [started('job')] };
    const where = (s: PanelStatus) => {
      const panel = companionPanel(one, () => s, () => today + 10, [], now);
      return panel.running.length ? 'running' : panel.needs.length ? 'needs' : panel.toReview.length ? 'to-review' : panel.doneToday.length ? 'done-today' : 'none';
    };
    expect(where('running')).toBe('running');
    expect(where('idle')).toBe('done-today');
    expect(where('unread')).toBe('to-review');
    expect(where('needs-you')).toBe('needs');
  });
});
