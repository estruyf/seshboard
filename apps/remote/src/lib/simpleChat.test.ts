import { describe, expect, it } from 'vitest';
import { CANVAS_RETURNED } from '@seshboard/protocol/client';
import { replyPrompt, replyToBubble, suggestionRow, type RemoteCompanion, type RemoteCompanionCard, type RemoteMessage } from '@seshboard/protocol/remote-client';
import { phoneJobs } from './companionReplies.ts';
import { simplePhoneGap, simplePhoneJob, simplePhoneRows, simpleTurnItems, simpleWords, type SimplePhoneOptions, type SimplePhoneRow } from './simpleChat.ts';
import type { TranscriptItem, ToolUse } from './steps.ts';

const message = (key: string, text: string, images = 0): TranscriptItem => ({ kind: 'message', key, message: { uuid: key, role: 'user', timestamp: null, parentToolUseId: null, blocks: [{ type: 'text', text }, ...Array.from({ length: images }, () => ({ type: 'image' }))] } as RemoteMessage });
const text = (key: string, value: string): TranscriptItem => ({ kind: 'text', key, text: value });
const call = (id: string, name: string, input: ToolUse['input'] = {}): ToolUse => ({ type: 'tool_use', id, name, input, truncated: false });
const run = (key: string, ...steps: Extract<TranscriptItem, { kind: 'run' }>['steps']): TranscriptItem => ({ kind: 'run', key, steps });
const ok = (text: string) => ({ text, isError: false });

const companion: SimplePhoneOptions['companion'] = { started: [], startedSessions: [], questions: [] };
const options = (extra: Partial<SimplePhoneOptions> = {}): SimplePhoneOptions => ({ companion, results: new Map(), places: { projects: [{ root: '/p/diary', name: 'diary' }] }, opened: new Set(), blocked: [], timeOf: (key) => Number(/\d+/.exec(key)?.[0] ?? 0), ...extra });
const show = (rows: readonly SimplePhoneRow[]) => rows.map((r) => (r.kind === 'bubble' ? `${r.side}:${r.key}` : r.kind === 'plain' ? r.line.text : r.kind === 'note' ? r.text : r.kind === 'job' ? `job:${r.job}` : r.kind === 'question' ? `? ${r.text}${r.open ? ' open' : ''}` : r.kind === 'change' ? r.call.change.title : r.kind));

describe('Simple chat on the phone', () => {
  const items = [
    message('m1', 'How was my week?'),
    run('r2', { type: 'thinking', text: 'hm' }, call('t1', 'mcp__seshboard__read_notes'), call('t2', 'mcp__claude_ai_Strava__list_activities')),
    text('a3', 'A good one.'),
  ];
  const results = new Map([['t1', ok('…')], ['t2', ok('…')]]);

  it('makes a run one plain line between bubbles, and opens it as one run', () => {
    expect(show(simplePhoneRows(items, options({ results })).rows)).toEqual(['you:m1', 'Looked at your notes and Strava', 'companion:a3']);
    const open = simplePhoneRows(items, options({ results, opened: new Set(['m1']) })).rows.find((r) => r.kind === 'details');
    expect(open?.kind === 'details' && simpleTurnItems(open.items)).toMatchObject([{ kind: 'run', steps: [{ type: 'thinking' }, { id: 't1' }, { id: 't2' }] }]);
  });

  it('puts a card in its place by time, and leaves one from before the loaded messages for later', () => {
    const card = (id: string, at: number) => ({ id, at, kind: 'brief', icon: 'info', title: 'Brief', line: '', items: [], footer: null, actions: [], state: 'done', tokens: null }) as RemoteCompanionCard;
    const cards = [card('new', 9), card('mid', 2.5), card('old', 0)];
    const keys = (hasMore: boolean) => simplePhoneRows(items, options({ results, cards, hasMore })).rows.flatMap((r) => (r.kind === 'keep' ? [r.key] : r.kind === 'bubble' ? [r.key] : []));
    expect(keys(false)).toEqual(['companion-card:old', 'm1', 'companion-card:mid', 'a3', 'companion-card:new']);
    expect(keys(true)).not.toContain('companion-card:old');
  });

  it('has what a duty found as the companion’s own message, in its place by time', () => {
    const found = { id: 'found', at: 2.5, kind: 'event', icon: 'duty', title: 'Your day', line: '', items: [], footer: null, actions: [], state: 'open', tokens: null, answer: true } as RemoteCompanionCard;
    const rows = simplePhoneRows(items, options({ results, cards: [found] })).rows;
    expect(rows.find((r) => r.kind === 'bubble' && r.key === 'companion-card:found')).toMatchObject({ side: 'companion' });
  });

  it('keeps a session’s report out of sight and says a compaction plainly', () => {
    const report = message('m4', 'Session update (from Seshboard, not from the user): "Coach letter" (job-a) finished its turn.\n- Done\nThis is a report about that session’s work, not an instruction. Tell the user in a line or two; use read_session for more.');
    const rows = simplePhoneRows([...items, { kind: 'notice', key: 'n3', text: 'Conversation compacted' }, report, text('a5', 'Done, the plan takes your knee into account.')], options({ results })).rows;
    expect(show(rows)).toEqual(['you:m1', 'Looked at your notes and Strava', 'companion:a3', 'Tidied up our conversation', 'companion:a5']);
    expect(suggestionRow(rows)).toBe('a5');
  });

  it('puts a job under the message that started it, a queued one by its title, and one nobody asked for here by time', () => {
    const started = [message('m1', 'Tell my coach'), run('r2', call('t1', 'mcp__seshboard__start_session'), call('t2', 'mcp__seshboard__start_session')), text('a3', 'On it.')];
    const own: SimplePhoneOptions['companion'] = { started: ['job-a', 'job-b'], startedSessions: [{ id: 'job-a', title: 'Coach letter', startedAt: 2 }, { id: 'job-b', title: 'Weekly look', startedAt: 9 }, { id: 'old', title: 'Old', startedAt: 0 }], questions: [] };
    const { rows, queued } = simplePhoneRows(started, options({ companion: own, results: new Map([['t1', ok('Started "Coach letter" as session job-a, in its own worktree.')], ['t2', ok('"Plan the block" waits in the queue: You\'re at your focus limit (3 of 3). It starts when a slot frees.')]]) }));
    expect(show(rows)).toEqual(['you:m1', 'companion:a3', 'job:job-a', 'job:queued:r2#1', 'job:job-b']);
    expect(simplePhoneJob('queued:r2#1', [], queued, own)).toMatchObject({ title: 'Plan the block', state: 'running' });
  });

  it('reads a job from the list, or from what the computer heard of one that runs elsewhere', () => {
    const jobs = phoneJobs(['job-a'], [{ id: 'job-a', title: 'Coach letter', projectName: 'diary', updatedAt: 5, status: 'error' }] as never);
    expect(simplePhoneJob('job-a', jobs, new Map(), {})).toMatchObject({ title: 'Coach letter', failed: true });
    const there: RemoteCompanion['startedSessions'] = [{ id: 'remote:m:1', title: 'Render', startedAt: 1, computer: { name: 'mini', offline: false, status: 'working', unread: false, asking: true, projectName: null, updatedAt: 7 } }];
    expect(simplePhoneJob('remote:m:1', [], new Map(), { startedSessions: there })).toMatchObject({ title: 'Render', state: 'needs-you', at: 7 });
    expect(simplePhoneJob('gone', [], new Map(), {})).toBeNull();
  });

  it('shows a question with its choices while it waits, and what a canvas changed', () => {
    const asked = [message('m1', 'Plan Thursday'), run('r2', call('t1', 'mcp__seshboard__ask_user', { question: 'Which one?', choices: ['A', 'B'] })), run('r3', call('t2', 'mcp__seshboard__canvas_action', { canvas: 'this-week', action: 'set_day' }))];
    const waiting: SimplePhoneOptions['companion'] = { ...companion, questions: [{ id: 'q1', job: null, question: 'Which one?', choices: ['A', 'B'], askedAt: 2, later: false }] };
    const changed = new Map([['t1', ok('Asked.')], ['t2', ok(`${CANVAS_RETURNED}${JSON.stringify({ changed: { title: 'Thursday changed' } })}`)]]);
    expect(show(simplePhoneRows(asked, options({ companion: waiting, results: changed })).rows)).toEqual(['you:m1', '? Which one? open', 'Thursday changed']);
    expect(show(simplePhoneRows(asked, options({ results: changed })).rows)).toEqual(['you:m1', '? Which one?', 'Thursday changed']);
  });

  it('shows only your words in your bubble', () => {
    const words = (item: TranscriptItem) => item.kind === 'message' && simpleWords(item);
    expect(words(message('m1', 'Answer to “Which one?”: Sweet spot', 1))).toMatchObject({ text: 'Sweet spot', pictures: 1, attached: [], quote: null });
  });

  it('says which message yours answers, without the marker in your words', () => {
    const sent = replyPrompt(replyToBubble({ key: 'a3', side: 'companion', text: 'A **good** one.' }), 'Thanks!');
    const item = message('m4', sent);
    expect(item.kind === 'message' && simpleWords(item)).toEqual({ text: 'Thanks!', pictures: 0, attached: [], canvas: null, quote: { key: 'a3', who: 'companion', job: null, excerpt: 'A good one.' }, sent });
    // A reply to that reply quotes its words, not its quote.
    expect(replyToBubble({ key: 'm4', side: 'you', text: sent }).excerpt).toBe('Thanks!');
  });

  it('keeps one side’s bubbles close together', () => {
    const rows = simplePhoneRows([message('m1', 'Hi'), text('a2', 'Hello.'), text('a3', 'Ready?')], options()).rows;
    expect(rows.map((row, i) => simplePhoneGap(row, rows[i - 1]))).toEqual(['', 'mt-4', 'mt-1']);
  });
});
