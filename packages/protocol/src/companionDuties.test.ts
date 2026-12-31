import { describe, expect, it } from 'vitest';
import { dutyPrompt, dutyStatusLine, MAX_DUTY_RUNS, nextDutyRun, ownTime, readDutyWhen, waitsForBrief, whenLine, withRun, type CompanionDuty, type DutyRun } from './companionDuties.ts';

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime(); // the 7th is a Monday
const duty = (patch: Partial<CompanionDuty> = {}): CompanionDuty => ({ id: 'd1', name: 'Overdue Productive tasks', sentence: 'check my Productive tasks every morning', when: { kind: 'brief' }, sources: ['s1'], outcome: 'tell', on: true, runs: [], ...patch });
const run = (patch: Partial<DutyRun> = {}): DutyRun => ({ at: at(10, 8, 30), kind: 'run', result: 'found', summary: '2 overdue', tokens: 9_000, ...patch });

describe('when a duty runs', () => {
  it('reads when leniently, every few hours at least one', () => {
    expect(readDutyWhen({ kind: 'every', hours: 0.2 })).toEqual({ kind: 'every', hours: 1 });
    expect(readDutyWhen({ kind: 'at', rule: { kind: 'weekly', days: [1], time: '09:00' } })).toEqual({ kind: 'at', rule: { kind: 'weekly', days: [1], time: '09:00' } });
    expect(readDutyWhen({ kind: 'event', event: 'pr-changed' })).toEqual({ kind: 'event', event: 'pr-changed' });
    const schedule = { id: 's1', name: 'Daily report' };
    expect(readDutyWhen({ kind: 'event', event: 'session-finished', schedule })).toEqual({ kind: 'event', event: 'session-finished', schedule });
    expect(whenLine({ kind: 'event', event: 'session-finished', schedule })).toBe('When Daily report finishes');
    expect(readDutyWhen({ kind: 'event', event: 'pr-changed', schedule })).toEqual({ kind: 'event', event: 'pr-changed' });
    expect(readDutyWhen({ kind: 'cron', expr: '* * * * *' })).toBeNull();
  });
  it('says it in words', () => {
    expect(whenLine({ kind: 'brief' }, { kind: 'weekdays', time: '08:30' })).toBe('In the brief, weekdays');
    expect(whenLine({ kind: 'brief' }, { kind: 'weekly', days: [1], time: '08:30' })).toBe('In the brief, Mondays');
    expect(whenLine({ kind: 'at', rule: { kind: 'weekdays', time: '08:30' } })).toBe('Weekdays at 08:30');
    expect(whenLine({ kind: 'every', hours: 4 })).toBe('Every 4 hours');
    expect(whenLine({ kind: 'event', event: 'session-finished' })).toBe('When a session finishes');
  });
  it('is due at its rule’s next time, or every few hours from its last run; never on its own in the brief, off or paused', () => {
    expect(nextDutyRun(duty({ when: { kind: 'at', rule: { kind: 'weekdays', time: '09:00' } }, since: at(10, 10) }), 0)).toBe(at(11, 9));
    expect(nextDutyRun(duty({ when: { kind: 'every', hours: 4 }, runs: [run({ at: at(10, 8) })] }), 0)).toBe(at(10, 12));
    // A try doesn't count as its last run.
    expect(nextDutyRun(duty({ when: { kind: 'every', hours: 4 }, since: at(10, 6), runs: [run({ kind: 'try', at: at(10, 8) })] }), 0)).toBe(at(10, 10));
    expect(nextDutyRun(duty(), 0)).toBeNull();
    expect(nextDutyRun(duty({ when: { kind: 'every', hours: 4 }, on: false }), 0)).toBeNull();
    expect(nextDutyRun(duty({ when: { kind: 'every', hours: 4 }, paused: { sourceId: 's1', reason: 'Gmail is signed out', at: 1 } }), 0)).toBeNull();
    // A skipped time: the one after it.
    expect(nextDutyRun(duty({ when: { kind: 'at', rule: { kind: 'daily', time: '09:00' } }, since: at(9, 10), skip: { at: at(10, 9), reason: 'Do not disturb is on.' } }), 0)).toBe(at(11, 9));
    // Switched on again long after its last run: from then on, never at once for a time that passed while it was off.
    expect(nextDutyRun(duty({ when: { kind: 'at', rule: { kind: 'daily', time: '09:00' } }, since: at(10, 10), runs: [run({ at: at(2, 9) })] }), 0)).toBe(at(11, 9));
    expect(nextDutyRun(duty({ when: { kind: 'every', hours: 4 }, since: at(10, 10), runs: [run({ at: at(2, 9) })] }), 0)).toBe(at(10, 14));
  });
  it('waits in the brief On demand, where there is none, and gets the brief’s time as its own', () => {
    expect(waitsForBrief(duty(), 'on-demand')).toBe(true);
    expect(waitsForBrief(duty({ on: false }), 'on-demand')).toBe(false);
    expect(waitsForBrief(duty(), 'check-in')).toBe(false);
    expect(waitsForBrief(duty({ when: { kind: 'every', hours: 4 } }), 'on-demand')).toBe(false);
    const brief = { kind: 'weekdays', time: '08:30' } as const;
    expect(ownTime({ kind: 'brief' }, brief)).toEqual({ kind: 'at', rule: brief });
    expect(ownTime({ kind: 'brief', days: [1] }, brief)).toEqual({ kind: 'at', rule: { kind: 'weekly', days: [1], time: '08:30' } });
    expect(ownTime({ kind: 'every', hours: 4 }, brief)).toEqual({ kind: 'every', hours: 4 });
  });
});

describe('runs', () => {
  it('keeps the last 20, newest first', () => {
    let runs: DutyRun[] = [];
    for (let i = 0; i < 25; i++) runs = withRun(runs, run({ at: i }));
    expect(runs).toHaveLength(MAX_DUTY_RUNS);
    expect(runs[0]!.at).toBe(24);
  });
  it('says how the last run went, quietly when there was nothing new', () => {
    const when = () => 'today 08:30';
    const tokens = (n: number) => `${Math.round(n / 1000)}k tokens`;
    expect(dutyStatusLine(duty({ runs: [run()] }), when, tokens)).toBe('Last run today 08:30 · 2 overdue · 9k tokens');
    expect(dutyStatusLine(duty({ runs: [run({ result: 'nothing', summary: '' })] }), when, tokens)).toBe('Last run today 08:30 · nothing new · 9k tokens');
    expect(dutyStatusLine(duty({ paused: { sourceId: 's', reason: 'Gmail is signed out', at: 1 } }), when, tokens)).toBe('Paused: Gmail is signed out');
    expect(dutyStatusLine(duty({ runs: [run({ kind: 'try' })] }), when, tokens)).toBe('Not run yet');
  });
  it('asks a run to use only its sources, with your notes, and to stay quiet when nothing is new', () => {
    const prompt = dutyPrompt({ companion: 'Nova', duty: duty(), sources: [{ name: '/productive-api', level: 'read', notes: 'Project 42 is mine.' }], trying: false });
    expect(prompt).toContain('Use only these sources');
    expect(prompt).toContain('- /productive-api (read): Project 42 is mine.');
    expect(prompt).toContain('Nothing new sends the user nothing.');
  });
});

import { dutyChanges, findDuplicate, heuristicProposal, outcomeConflict, parseDutyProposal, proposalPrompt, proposalSummary, sentenceRefs, type ProposalSource } from './companionDuties.ts';

const SOURCES: ProposalSource[] = [
  { id: 's1', name: '/productive-api', level: 'read', on: true },
  { id: 's2', name: '@gmail', level: 'draft', on: true },
  { id: 's3', name: 'Worklog', level: 'read', on: true },
  { id: 's4', name: '@notion', level: 'read', on: false },
];

describe('proposals', () => {
  it('reads a sentence on its own: every morning is the brief, its sources, tell me', () => {
    const p = heuristicProposal('every morning check my /productive-api tasks and tell me what is overdue', SOURCES);
    expect(p).toMatchObject({ when: { kind: 'brief' }, sources: ['s1'], outcome: 'tell' });
    expect(p.reasons).toEqual({ name: 'from your sentence', when: 'from “every morning”', sources: 'only what it needs', outcome: '“tell me” in your sentence' });
  });
  it('reads every few hours, days and a time, events, and drafts', () => {
    expect(heuristicProposal('every 4 hours look at @gmail', SOURCES).when).toEqual({ kind: 'every', hours: 4 });
    expect(heuristicProposal('on Mondays at 9am summarise my week', SOURCES).when).toEqual({ kind: 'at', rule: { kind: 'weekly', days: [1], time: '09:00' } });
    expect(heuristicProposal('when a job finishes, check its pull request', SOURCES).when).toEqual({ kind: 'event', event: 'job-finished' });
    expect(heuristicProposal('reply to invoice mails in @gmail', SOURCES).outcome).toBe('draft');
  });
  it('parses the companion’s answer, only with sources that are on, and falls back field by field', () => {
    const answer = 'Here it is:\n```json\n{"name":"Overdue Productive tasks","when":{"kind":"brief"},"sources":["/productive-api","@notion"],"outcome":"tell","reasons":{"when":"from “every morning”","sources":"only what it needs","outcome":"“tell me” in your sentence"}}\n```';
    const p = parseDutyProposal(answer, 'every morning check my Productive tasks and tell me', SOURCES)!;
    expect(p).toMatchObject({ name: 'Overdue Productive tasks', when: { kind: 'brief' }, sources: ['s1'], outcome: 'tell' });
    expect(p.reasons.when).toBe('from “every morning”');
    const loose = parseDutyProposal('{"when":{"kind":"every","hours":0},"outcome":"maybe"}', 'every 2 hours check @gmail', SOURCES)!;
    expect(loose.when).toEqual({ kind: 'every', hours: 1 });
    expect(loose.outcome).toBe('tell');
    expect(loose.sources).toEqual(['s2']);
    expect(parseDutyProposal('no idea', 'x', SOURCES)).toBeNull();
  });
  it('picks GitHub by its plain name', () => {
    const sources: ProposalSource[] = [...SOURCES, { id: 'gh', name: 'GitHub', level: 'read', on: true }];
    expect(heuristicProposal('every morning check GitHub for open PRs', sources).sources).toEqual(['gh']);
    expect(heuristicProposal('every morning check my mail', sources).sources).toEqual([]);
  });
  it('keeps the repositories a sentence names, never one only the answer has', () => {
    const sentence = 'on Mondays check GitHub for open PRs, also in estruyf/teleport, and/or issues';
    expect(heuristicProposal(sentence, SOURCES).repos).toEqual(['estruyf/teleport']);
    expect(heuristicProposal('check the issues and PRs/issues 24/7', SOURCES)).not.toHaveProperty('repos');
    expect(parseDutyProposal('{"repositories":["Estruyf/Teleport","octo/thing"]}', sentence, SOURCES)!.repos).toEqual(['estruyf/teleport']);
    expect(parseDutyProposal('{"repositories":[]}', sentence, SOURCES)).not.toHaveProperty('repos');
    expect(proposalPrompt('Pointy', sentence, SOURCES)).toContain('never add a repository the sentence does not name');
  });
  it('finds the names in a sentence, and the closest for one it can’t find', () => {
    const refs = sentenceRefs('check /productiv and @gmail.', SOURCES);
    expect(refs.map((r) => [r.token, r.match?.id ?? null, r.closest?.name ?? null])).toEqual([
      ['/productiv', null, '/productive-api'],
      ['@gmail', 's2', null],
    ]);
  });
  it('reads a plugin’s or a synced skill’s name with its colon, and finds it by its bare name too', () => {
    const sources: ProposalSource[] = [...SOURCES, { id: 's5', name: '/anthropic-skills:docs', level: 'read', on: true }, { id: 's6', name: '/worklog:worklog', level: 'read', on: true }];
    const refs = sentenceRefs('write /anthropic-skills:docs: then /docs and /worklog:worklog.', sources);
    expect(refs.map((r) => [r.token, r.match?.id ?? null])).toEqual([
      ['/anthropic-skills:docs', 's5'],
      ['/docs', 's5'],
      ['/worklog:worklog', 's6'],
    ]);
  });
  it('finds a duplicate by sources and when, or a very similar sentence', () => {
    const duties = [{ sentence: 'check my Productive tasks every morning', sources: ['s1'], when: { kind: 'brief' } as const }];
    expect(findDuplicate({ sentence: 'something else entirely', sources: ['s1'], when: { kind: 'brief' } }, duties)).toBe(duties[0]);
    expect(findDuplicate({ sentence: 'every morning check my productive tasks', sources: [], when: { kind: 'every', hours: 3 } }, duties)).toBe(duties[0]);
    expect(findDuplicate({ sentence: 'summarise my week on Fridays', sources: ['s3'], when: { kind: 'brief' } }, duties)).toBeNull();
  });
  it('says a change field by field, and a proposal in one line', () => {
    const duty = { name: 'Overdue Productive tasks', sentence: 'x', when: { kind: 'brief' } as const, outcome: 'tell' as const, on: true, sources: ['s1'] };
    expect(dutyChanges(duty, { when: { kind: 'at', rule: { kind: 'weekly', days: [1], time: '08:30' } } }, { sourceName: (id) => id })).toEqual([{ field: 'When', before: 'In the brief', after: 'Mondays at 08:30' }]);
    expect(proposalSummary({ when: { kind: 'brief' }, sources: ['s1'], outcome: 'tell' }, () => 'Productive')).toBe('In the brief · Productive · Tell me');
  });
  it('sees Do it with a source on Read as a conflict, and not Tell me or Draft', () => {
    expect(outcomeConflict('act', [{ id: 'w', level: 'read' as const }])?.id).toBe('w');
    expect(outcomeConflict('draft', [{ id: 'w', level: 'read' as const }])).toBeNull();
    expect(outcomeConflict('act', [{ id: 'w', level: 'act' as const }])).toBeNull();
  });
});

describe('a duty in the brief on some days', () => {
  it('reads and says its days, and runs only in those briefs', async () => {
    const { inTodaysBrief } = await import('./companionDuties.ts');
    expect(readDutyWhen({ kind: 'brief', days: [1, 1, 9] })).toEqual({ kind: 'brief', days: [1] });
    expect(readDutyWhen({ kind: 'brief', days: [0, 1, 2, 3, 4, 5, 6] })).toEqual({ kind: 'brief' });
    expect(whenLine({ kind: 'brief', days: [1] })).toBe('In the brief, Mondays');
    expect(inTodaysBrief({ kind: 'brief', days: [1] }, at(7, 8))).toBe(true);
    expect(inTodaysBrief({ kind: 'brief', days: [1] }, at(8, 8))).toBe(false);
    expect(inTodaysBrief({ kind: 'brief' }, at(8, 8))).toBe(true);
  });
});

import { noResultReason, toolCallLine } from './companionDuties.ts';

describe('a run without duty_result', () => {
  it('names a refused gh command as GitHub’s, any other shell as the shell, and a tool by its own name', () => {
    expect(noResultReason({ refused: [{ name: 'Bash', input: { command: 'gh pr list | head' } }] })).toBe('The run couldn’t use GitHub: `gh pr list | head` was refused.');
    expect(noResultReason({ refused: [{ name: 'Bash', input: { command: 'curl example.com' } }] })).toBe('The run couldn’t use the shell: `curl example.com` was refused.');
    expect(noResultReason({ refused: [{ name: 'mcp__seshboard__start_session', input: {} }], lastTool: { name: 'Read', input: { file_path: '/x' } } })).toBe('The run couldn’t use start_session: `start_session` was refused. Last it tried: `Read`.');
  });
  it('says it stopped without reporting, with the last thing it tried or what it said', () => {
    expect(noResultReason({ lastTool: { name: 'ToolSearch', input: { query: 'select:mcp__seshboard__duty_result' } } })).toBe('It stopped without reporting. Last it tried: `ToolSearch`.');
    expect(noResultReason({ answer: 'Nothing new on GitHub today.' })).toBe('It stopped without reporting. It said: “Nothing new on GitHub today.”');
    expect(noResultReason({})).toBe('It stopped without reporting.');
  });
  it('keeps a long command short', () => {
    expect(toolCallLine({ name: 'Bash', input: { command: `gh api ${'x'.repeat(200)}` } })).toHaveLength(120);
  });
  it('tells a GitHub duty how to use gh outside a repository, and every duty how to load its tools', () => {
    const prompt = dutyPrompt({ companion: 'Pointy', duty: { name: 'GitHub to-do report', sentence: 'report open PRs', outcome: 'tell' }, sources: [{ name: 'GitHub', level: 'act', notes: '' }], trying: true, github: { repos: ['estruyf/seshboard'], readAll: false } });
    expect(prompt).toContain('gh pr list --repo estruyf/seshboard');
    expect(prompt).toContain('estruyf/seshboard');
    expect(prompt).toContain('ToolSearch');
    expect(dutyPrompt({ companion: 'Pointy', duty: { name: 'Mail', sentence: 'check mail', outcome: 'tell' }, sources: [{ name: '@gmail', level: 'read', notes: '' }], trying: false })).not.toContain('--repo');
  });
});
