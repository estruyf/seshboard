import { describe, expect, it } from 'vitest';
import { writeAgentMessage } from './agentMessage.ts';
import { CANVAS_RETURNED } from './canvasChange.ts';
import { questionAnswerMessage, questionDismissedMessage } from './companionQuestion.ts';
import { COMPANION_GREETING } from './companions.ts';
import { canvasChangeCall, plainActivity, plainJobLine, plainPermission, plainServerName, simplePrompt, simpleStream, suggestionRow, type PlainTool, type SimpleQuestion, type SimpleRow, type SimpleSource } from './simpleChat.ts';

const places = { projects: [{ root: '/work/diary', name: 'diary' }, { root: '/work/workouts', name: 'workouts diary' }], ownFolder: '/home/companions/nova' };
let id = 0;
const tool = (name: string, input: unknown = {}, text = 'ok', isError = false): PlainTool => ({ id: `t${id++}`, name, input, result: { text, isError } });
const line = (...tools: PlainTool[]) => plainActivity(tools, places)?.text ?? null;

describe('plainActivity', () => {
  it('names what was done, not how', () => {
    expect(line(tool('mcp__seshboard__read_notes'), tool('mcp__seshboard__find_notes'))).toBe('Looked at your notes');
    expect(line(tool('mcp__seshboard__write_notes'))).toBe('Saved to your notes');
    expect(line(tool('Read', { file_path: '/work/diary/2026/12.md' }), tool('Grep', { path: '/work/diary', pattern: 'knee' }))).toBe('Looked at your diary');
    expect(line(tool('Edit', { file_path: '/work/workouts/week.json' }))).toBe('Updated your workouts diary');
    expect(line(tool('Read', { file_path: '/home/companions/nova/CLAUDE.md' }))).toBe('Looked at your notes');
    expect(line(tool('mcp__claude_ai_Strava__list_activities'))).toBe('Looked at Strava');
    expect(line(tool('WebSearch', { query: 'knee' }), tool('WebFetch', { url: 'https://example.com' }))).toBe('Looked it up online');
    expect(line(tool('Bash', { command: 'cd /work/diary && ls' }))).toBe('Worked in your diary');
  });

  it('never shows a command, a path or a tool’s name', () => {
    const said = line(tool('Bash', { command: 'rm -rf /tmp/x' }), tool('SomeNewTool', { secret: 'x' }));
    expect(said).toBe('Worked on it');
    expect(line(tool('Read', { file_path: '/etc/hosts' }))).toBe('Looked at your files');
  });

  it('joins two things, then says and more', () => {
    const notes = tool('mcp__seshboard__read_notes');
    const strava = tool('mcp__claude_ai_Strava__list_activities');
    const diary = tool('Edit', { file_path: '/work/diary/a.md' });
    expect(line(notes, strava)).toBe('Looked at your notes and Strava');
    expect(line(notes, diary)).toBe('Looked at your notes and updated your diary');
    expect(line(notes, strava, diary)).toBe('Looked at your notes, Strava and more');
    expect(line(notes, tool('Bash', { command: 'date' }))).toBe('Looked at your notes');
  });

  it('is nothing for calls the chat shows another way, or ones still running', () => {
    expect(line(tool('mcp__seshboard__start_session'), tool('mcp__seshboard__set_thread_summary'), tool('ToolSearch'), tool('TodoWrite'))).toBeNull();
    expect(plainActivity([{ ...tool('WebSearch'), result: null }], places)).toBeNull();
    expect(plainActivity([], places)).toBeNull();
  });

  it('says what it could not reach, when the last try failed', () => {
    const failed = tool('mcp__claude_ai_Strava__list_activities', {}, 'HTTP 500', true);
    expect(plainActivity([tool('mcp__seshboard__read_notes'), failed], places)).toEqual({ text: "I couldn't reach Strava. Try again?", retry: true });
    expect(plainActivity([failed, tool('mcp__claude_ai_Strava__list_activities')], places)).toEqual({ text: 'Looked at Strava', retry: false });
  });

  it('doesn’t call a no of yours out of reach', () => {
    expect(line(tool('mcp__claude_ai_Strava__list_activities', {}, 'The user denied this.', true))).toBeNull();
  });

  it('tidies a server’s name', () => {
    expect(plainServerName('claude_ai_Google_Calendar')).toBe('Google Calendar');
    expect(plainServerName('plugin_garmin_garmin')).toBe('Garmin');
    expect(plainServerName('garmin-connect')).toBe('Garmin connect');
  });
});

describe('plainPermission', () => {
  it('asks in plain words, without the command', () => {
    expect(plainPermission('Read', { file_path: '/work/diary/a.md' }, places)).toBe('May I look at your diary?');
    expect(plainPermission('Write', { file_path: '/work/diary/a.md' }, places)).toBe('May I change something in your diary?');
    expect(plainPermission('Bash', { command: 'rm -rf /' }, places)).toBe('May I run a command on your computer?');
    expect(plainPermission('mcp__claude_ai_Strava__x', {}, places)).toBe('May I use Strava?');
    expect(plainPermission('mcp__seshboard__start_session', { title: 'Coach letter' }, places)).toBe('May I start on “Coach letter”?');
    expect(plainPermission('start_session', { title: 'Coach letter' }, places)).toBe('May I start on “Coach letter”?');
    expect(plainPermission('mcp__seshboard__save_pipeline', {}, places)).toBeNull();
    expect(plainPermission('Whatever', {}, places)).toBe('May I go ahead with this?');
  });
});

describe('plainJobLine', () => {
  const job = { id: 's1', title: 'Update the coach’s letter', state: 'running' as const, failed: false };
  it('has a line for each state', () => {
    expect(plainJobLine(job)).toEqual({ state: 'running', text: 'Update the coach’s letter…' });
    expect(plainJobLine({ ...job, state: 'needs-you' })).toEqual({ state: 'waiting', text: 'Update the coach’s letter' });
    expect(plainJobLine({ ...job, state: 'review' })).toEqual({ state: 'done', text: 'Update the coach’s letter' });
    expect(plainJobLine({ ...job, state: 'done', summary: { lines: ['', '- **The plan** takes your knee into account.', 'More'] } })).toEqual({ state: 'done', text: 'The plan takes your knee into account.' });
    expect(plainJobLine({ ...job, state: 'needs-you', failed: true })).toEqual({ state: 'failed', text: "Couldn't finish" });
  });
});

describe('simplePrompt', () => {
  it('is your words, without what Seshboard put around them', () => {
    expect(simplePrompt('Hi')).toBe('Hi');
    expect(simplePrompt(questionAnswerMessage({ question: 'Long or short?' }, 'Long', null))).toBe('Long');
    expect(simplePrompt(questionAnswerMessage({ question: 'Long or short?' }, 'Short', { sessionId: 's1', title: 'A job' }))).toBe('Short');
  });
  it('is nothing for what you didn’t write', () => {
    expect(simplePrompt(COMPANION_GREETING)).toBeNull();
    expect(simplePrompt(writeAgentMessage({ sessionId: 's1', title: 'A job', project: 'diary', computer: null, approval: null, companion: null, text: 'Done.' } as unknown as Parameters<typeof writeAgentMessage>[0]))).toBeNull();
  });
});

const you = (key: string, at = 0): SimpleSource<string> => ({ key, at, item: key, as: 'you', starts: true });
const says = (key: string, at = 0): SimpleSource<string> => ({ key, at, item: key, as: 'companion' });
const does = (key: string, t: PlainTool, at = 0): SimpleSource<string> => ({ key, at, item: key, as: 'work', tool: t });
const shape = (rows: Array<SimpleRow<string>>) => rows.map((r) => (r.kind === 'bubble' ? `${r.side}:${r.item}` : r.kind === 'plain' ? r.line.text : r.kind === 'note' ? r.text : r.kind === 'job' ? `job ${r.job}` : r.kind === 'question' ? `${r.open ? 'asks' : 'asked'} ${r.text}` : r.kind));
const start = () => tool('mcp__seshboard__start_session', { title: 'x' }, 'Started as session s1.');

describe('simpleStream', () => {
  it('folds a run of calls into one line, and thinking away', () => {
    const rows = simpleStream([you('a'), { key: 'think', at: 0, item: 'think', as: 'work' }, does('b', tool('mcp__seshboard__read_notes')), does('c', tool('mcp__claude_ai_Strava__x')), says('d')], { places });
    expect(shape(rows)).toEqual(['you:a', 'Looked at your notes and Strava', 'companion:d']);
  });

  it('puts a job’s line under the companion’s message that started it', () => {
    const asks = { starts: new Map([['b', 's1']]), rootOf: new Map([['s1', 'a']]), loose: [] };
    expect(shape(simpleStream([you('a'), does('b', start()), says('c'), you('d'), says('e')], { places, asks }))).toEqual(['you:a', 'companion:c', 'job s1', 'you:d', 'companion:e']);
    expect(shape(simpleStream([you('a'), says('c'), does('b', start())], { places, asks }))).toEqual(['you:a', 'companion:c', 'job s1']);
  });

  it('keeps reports out of sight, and puts a job nothing here started under the message it hangs off', () => {
    const report: SimpleSource<string> = { key: 'r', at: 20, item: 'r', as: 'hidden', starts: true };
    expect(shape(simpleStream([you('a', 1), says('b', 2), report, says('c', 21)], { places, asks: { starts: new Map(), rootOf: new Map([['s2', 'b']]), loose: [{ id: 's2', at: 10, root: 'b' }, { id: 'old', at: 0, root: null }] } }))).toEqual(['you:a', 'companion:b', 'job s2', 'companion:c']);
  });

  it('shows a question where it was asked, with its choices while it waits', () => {
    const ask = { question: 'Long or short?', choices: ['Long', 'Short'] };
    const open: SimpleQuestion = { id: 'q1', question: 'Long or short', choices: ['Long', 'Short'], job: null, askedAt: 5 };
    const sources = [you('a', 1), does('b', tool('mcp__seshboard__ask_user', ask), 4), says('c', 6)];
    const rows = simpleStream(sources, { places, questions: [open] });
    expect(shape(rows)).toEqual(['you:a', 'asks Long or short?', 'companion:c']);
    expect(shape(simpleStream(sources, { places }))).toEqual(['you:a', 'asked Long or short?', 'companion:c']);
    expect(shape(simpleStream([you('a', 1), says('c', 6)], { places, questions: [open] }))).toEqual(['you:a', 'asks Long or short', 'companion:c']);
    expect(suggestionRow(rows)).toBeNull();
  });

  it('says how a question ended, unless your answer is right under it', () => {
    const ask = (key: string, question: string) => does(key, tool('mcp__seshboard__ask_user', { question, choices: ['Long', 'Short'] }));
    const answer = (key: string, question: string, said: string) => ({ ...you(key), text: questionAnswerMessage({ question }, said, null) });
    const settled = (sources: Array<SimpleSource<string>>, questions: SimpleQuestion[] = []) => simpleStream(sources, { places, questions }).flatMap((r) => (r.kind === 'question' ? [r.settled && r.settled.answer] : []));
    const ended = (sources: Array<SimpleSource<string>>) => simpleStream(sources, { places }).flatMap((r) => (r.kind === 'question' ? [r.settled !== null] : []));
    expect(settled([you('a'), ask('b', 'Long or short?'), says('c'), answer('d', 'Long or short?', 'Long')])).toEqual(['Long']);
    // Right under it, your bubble says it.
    expect(ended([you('a'), ask('b', 'Long or short?'), answer('d', 'Long or short?', 'Long')])).toEqual([false]);
    // Two in a row: only the first is away from its answer.
    expect(settled([you('a'), ask('b', 'Long or short?'), ask('c', 'Hot or cold?'), answer('d', 'Hot or cold?', 'Hot'), answer('e', 'Long or short?', 'Short')])).toEqual(['Short', null]);
    // Dismissed, or closed by the companion: it ended, without an answer.
    const dismissed = { ...you('d'), text: questionDismissedMessage({ question: 'Long or short?' }, null) };
    const close = does('d', tool('mcp__seshboard__close_question', { question: '“Long or short?”', reason: 'Done.' }, 'Closed.'));
    for (const last of [dismissed, close]) {
      expect(settled([you('a'), ask('b', 'Long or short?'), says('c'), last])).toEqual([null]);
      expect(ended([you('a'), ask('b', 'Long or short?'), says('c'), last])).toEqual([true]);
    }
    // Nothing known of how it ended, one that still waits, and one asked again after its answer.
    expect(ended([you('a'), ask('b', 'Long or short?'), says('c')])).toEqual([false]);
    const open: SimpleQuestion = { id: 'q1', question: 'Long or short?', choices: ['Long', 'Short'], job: null, askedAt: 5 };
    expect(simpleStream([you('a'), ask('b', 'Long or short?'), says('c'), answer('d', 'Long or short?', 'Long'), ask('e', 'Long or short?')], { places, questions: [open] }).flatMap((r) => (r.kind === 'question' ? [[r.open?.id, r.settled]] : []))).toEqual([['q1', null]]);
  });

  it('puts the face on the last bubble of a run', () => {
    const rows = simpleStream([you('a'), says('b'), says('c'), you('d'), says('e')], { places });
    expect(rows.map((r) => (r.kind === 'bubble' ? r.face : null))).toEqual([false, false, true, false, true]);
    expect(suggestionRow(rows)).toBe('e');
    expect(suggestionRow(simpleStream([you('a'), says('b'), you('c')], { places }))).toBeNull();
  });

  it('keeps what came on its own out of the turn it stands in', () => {
    const rows = simpleStream([you('a'), says('b'), { ...says('r'), apart: true as const }], { places });
    expect(rows.flatMap((r) => (r.kind === 'bubble' ? [[r.key, r.details]] : []))).toEqual([['a', false], ['b', true], ['r', false]]);
    expect(suggestionRow(rows)).toBe('b');
  });

  it('opens a turn under its reply', () => {
    const sources = [you('a'), { key: 't', at: 0, item: 't', as: 'work' as const }, does('b', tool('mcp__seshboard__read_notes')), says('c'), you('d')];
    const rows = simpleStream(sources, { places, opened: new Set(['a']) });
    expect(rows.map((r) => r.kind)).toEqual(['bubble', 'plain', 'bubble', 'details', 'bubble']);
    expect(rows[3]).toMatchObject({ kind: 'details', items: ['t', 'b'], turn: 'a' });
  });

  it('shows a canvas’s change as a card, on the canvas the call named', () => {
    const changed = { changed: { title: 'Thursday changed', lines: [{ label: 'Thu', before: 'a', after: 'b' }], undo: { action: 'set_day', input: {} } } };
    const call = tool('mcp__seshboard__canvas_action', { canvas: 'week', project: 'workouts diary', action: 'set_day' }, `${CANVAS_RETURNED}${JSON.stringify(changed)}`);
    expect(simpleStream([you('a'), does('b', call), says('c')], { places }).map((r) => r.kind)).toEqual(['bubble', 'change', 'bubble']);
    expect(canvasChangeCall(call)).toMatchObject({ canvas: 'week', project: 'workouts diary', change: { undo: { action: 'set_day' }, show: null } });
    expect(canvasChangeCall(tool('mcp__other__canvas_action', { canvas: 'week' }, call.result!.text))).toBeNull();
    expect(line(tool('mcp__seshboard__canvas_action', { canvas: 'week' }, 'ok'))).toBe('Looked at your canvas');
  });
});
