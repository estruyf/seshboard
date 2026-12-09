import { describe, expect, it } from 'vitest';
import { chatPlaces, jobChips, jobGroups, toolSummary, type RemoteCompanion, type RemoteCompanionAsk, type RemoteMessage } from '@seshboard/protocol/remote-client';
import { phoneThreadMessage } from './companionReplies.ts';
import type { TranscriptItem } from './steps.ts';
import { ASK_FACE, askLine, boxFaceImage, phoneChatPlaceholder, phoneChatSide, phoneJobItems, phoneToolNames, withCompanionAsks, companionBadge, companionPanelView, computerLabel, companionLine, companionOfPrompt, companionSessionKeys, companionStarting, listCompanions, stripOrder, faceImage, phoneFace } from './companions.ts';

const NOW = new Date(2026, 11, 7, 15, 0).getTime();
const companion = (over: Partial<RemoteCompanion> = {}): RemoteCompanion => ({ id: 'c1', name: 'Nova', sessionId: 'own', projects: 'All projects', paused: false, state: 'idle', working: 0, needsYou: 0, started: [], ...over });

describe('companions on the phone', () => {
  it('lists every computer’s companions with keys in the list', () => {
    const list = listCompanions([
      { id: 'a', sessions: { companions: [companion({ started: ['w1'] })] } },
      { id: 'b', sessions: {} },
      { id: 'c', sessions: { companions: [companion({ id: 'c2', name: 'Atlas', sessionId: null })] } },
    ]);
    expect(list.map((c) => [c.key, c.sessionKey, c.startedKeys])).toEqual([
      ['a:c1', 'a:own', ['a:w1']],
      ['c:c2', null, []],
    ]);
    expect([...companionSessionKeys(list)]).toEqual(['a:own']);
  });

  it('orders the strip by what needs you, then what works, paused last', () => {
    const order = stripOrder([companion({ name: 'A', paused: true, state: 'needs-you' }), companion({ name: 'B' }), companion({ name: 'C', state: 'working' }), companion({ name: 'D', state: 'needs-you' }), companion({ name: 'E' })]);
    expect(order.map((c) => c.name)).toEqual(['D', 'C', 'B', 'E', 'A']);
  });

  it('counts its questions, says how it is, and names it on a card and a started session', () => {
    const [nova] = listCompanions([{ id: 'a', sessions: { companions: [companion({ started: ['w1', 'w2'] })] } }]);
    expect(companionBadge(nova!, [{ sessionId: 'a:own' }, { sessionId: 'a:w2' }, { sessionId: 'a:other' }])).toBe(2);
    expect(companionBadge({ ...nova!, suggestions: [{ id: 's', text: 'Fix it', project: null }] }, [])).toBe(1);
    expect(companionLine(companion())).toBe('Idle');
    expect(companionLine(companion({ working: 2, needsYou: 1, state: 'needs-you' }))).toBe('2 working · 1 needs you');
    expect(companionLine(companion({ paused: true, state: 'working' }))).toBe('Paused · Working');
    expect(companionLine(companion({ sessionId: null }))).toBe('Not started');
    expect(companionOfPrompt([nova!], 'a:own')?.name).toBe('Nova');
    expect(companionOfPrompt([nova!], 'a:w1')?.name).toBe('Nova');
    expect(companionStarting([nova!], 'a:own')).toBeNull();
    expect(companionOfPrompt([nova!], 'b:w1')).toBeNull();
  });

  it('shows its panel from an older computer: what the list holds, sorted as on the computer', () => {
    const [nova] = listCompanions([{ id: 'a', sessions: { companions: [companion({ started: ['w1', 'w2', 'gone'] })] } }]);
    const list = [
      { id: 'a:w1', title: 'Fix', projectName: 'app', status: 'working', updatedAt: NOW - 10 },
      { id: 'a:w2', title: 'Docs', projectName: 'site', status: 'idle', updatedAt: NOW - 20 },
    ];
    const panel = companionPanelView(nova!, list, [{ sessionId: 'a:w2' }, { sessionId: 'a:own' }, { sessionId: 'a:w2' }], NOW);
    expect(panel.ownAsks).toBe(true);
    expect(panel.needs.map((r) => [r.key, r.state, r.openKey])).toEqual([['a:w2', 'waiting', 'a:w2']]);
    expect(panel.running.map((r) => [r.key, r.state, r.computer])).toEqual([['a:w1', 'working', null]]);
    expect(panel.line).toBe('1 working · 2 waiting for you');
  });

  it('lists the sessions it started on other computers, labelled with the computer and their last state there', () => {
    const [nova] = listCompanions([
      {
        id: 'a',
        sessions: {
          companions: [
            companion({
              started: ['w1', 'remote:m1:x1', 'remote:m1:x2', 'remote:m2:x3'],
              startedSessions: [
                { id: 'w1', title: 'Local fix', startedAt: NOW - 100 },
                { id: 'remote:m1:x1', title: 'Windows smoke', startedAt: NOW - 90, computer: { name: 'mystic', offline: false, status: 'working', unread: false, asking: false, projectName: 'app', updatedAt: NOW - 5 } },
                { id: 'remote:m1:x2', title: 'Build there', startedAt: NOW - 80, computer: { name: 'mystic', offline: false, status: 'idle', unread: false, asking: true, projectName: 'app', updatedAt: NOW - 50 } },
                { id: 'remote:m2:x3', title: 'Old box', startedAt: NOW - 70, computer: { name: 'studio', offline: true, status: 'working', unread: false, asking: false, projectName: 'site', updatedAt: NOW - 60 } },
              ],
            }),
          ],
        },
      },
    ]);
    const panel = companionPanelView(nova!, [{ id: 'a:w1', title: 'Local fix', projectName: 'app', status: 'idle', updatedAt: NOW - 30 }], [], NOW);
    expect(panel.needs.map((r) => [r.key, r.computer?.name])).toEqual([['a:remote:m1:x2', 'mystic']]);
    // Offline: the state it last had, not dropped.
    expect(panel.running.map((r) => [r.title, r.computer])).toEqual([
      ['Windows smoke', { name: 'mystic', offline: false }],
      ['Old box', { name: 'studio', offline: true }],
    ]);
    expect(panel.running.every((r) => r.openKey === null)).toBe(true);
    expect(panel.doneToday.map((r) => [r.key, r.openKey])).toEqual([['a:w1', 'a:w1']]);
    expect(panel.line).toBe('2 working · 1 waiting for you');
    expect(computerLabel({ name: 'mystic', offline: false })).toBe('on mystic');
    expect(computerLabel({ name: 'studio', offline: true })).toBe('on studio, offline');
  });

  it('keeps a session on a computer it knows nothing of yet, by when it was started', () => {
    const [nova] = listCompanions([{ id: 'a', sessions: { companions: [companion({ started: ['remote:m9:z'], startedSessions: [{ id: 'remote:m9:z', title: 'Far', startedAt: NOW - 10, computer: { name: 'another computer', offline: true, status: null, unread: false, asking: false, projectName: 'app', updatedAt: null } }] })] } }]);
    const panel = companionPanelView(nova!, [], [], NOW);
    expect(panel.doneToday.map((r) => [r.title, r.computer?.name])).toEqual([['Far', 'another computer']]);
    expect(panel.line).toBe('Nothing running');
  });
});

describe('faces on the phone', () => {
  it('draws a face as an image for the strip, with the state’s eyes, and nothing for the initial or an older computer', () => {
    expect(phoneFace({ state: 'needs-you' })).toBe('question');
    expect(phoneFace({ state: 'working' })).toBe('working');
    const image = faceImage({ appearance: 'face', body: 'cup', color: 'amber', state: 'idle' }, false);
    expect(image).toMatch(/^data:image\/svg\+xml;utf8,%3Csvg/);
    expect(decodeURIComponent(image!)).toContain('#f5eee2');
    expect(faceImage({ appearance: 'initial', body: 'cup', color: 'amber', state: 'idle' }, false)).toBeNull();
    expect(faceImage({ state: 'idle' }, false)).toBeNull();
  });
});

describe('@Nova in a session, on the phone', () => {
  const ask = (over: Partial<RemoteCompanionAsk> = {}): RemoteCompanionAsk => ({ id: 'a1', companionId: 'c1', companionName: 'Nova', fromSessionId: 's1', text: 'Green?', attachments: 0, at: 15, state: 'working', answer: null, error: null, doneAt: null, ...over });

  it('puts each question before the first item that came after it, the rest at the end', () => {
    const items = [{ key: 'm1' }, { key: 'm2:0' }, { key: 'm3' }];
    const times = new Map<string, number | null>([['m1', 10], ['m2', 20], ['m3', null]]);
    const rows = withCompanionAsks(items, [ask({ id: 'late', at: 99 }), ask()], times);
    expect(rows.map((r) => r.key)).toEqual(['m1', 'companion-ask:a1', 'm2:0', 'm3', 'companion-ask:late']);
    expect(withCompanionAsks(items, [], times).map((r) => r.kind)).toEqual(['item', 'item', 'item']);
  });

  it('says where the companion stands until it answers, as on the computer', () => {
    expect(askLine(ask(), 'Nova')).toBe('Nova is on it…');
    expect(askLine(ask({ state: 'waiting' }), 'Nova')).toBe('Nova will get to it after its current turn');
    expect(askLine(ask({ state: 'failed', error: 'Nova was deleted.' }), 'Nova')).toBe("Nova couldn't answer: Nova was deleted.");
    expect(askLine(ask({ state: 'stopped' }), 'Nova')).toBe('Nova stopped before answering.');
    expect(askLine(ask({ state: 'answered', answer: 'Yes.' }), 'Nova')).toBeNull();
    expect(ASK_FACE.answered).toBe('done');
    expect(ASK_FACE.failed).toBe('error');
  });

  it('draws its 24px face in the answer’s state, or none for the initial', () => {
    const image = boxFaceImage({ appearance: 'face', body: 'blob', color: 'teal' }, 'done', false);
    expect(decodeURIComponent(image!)).toContain('width="24"');
    expect(boxFaceImage({ appearance: 'initial', color: 'teal' }, 'done', false)).toBeNull();
  });
});

describe('its chat as a chat, and its jobs (boards 11 and 12)', () => {
  it('lists every job it started for the row and Jobs ▾, a prompt’s session as Needs you', () => {
    const [nova] = listCompanions([{ id: 'a', sessions: { companions: [companion({ started: ['w1', 'w2', 'w3'] })] } }]);
    const sessions = [
      { id: 'a:w1', title: 'Sync view', projectName: 'seshboard', status: 'working', updatedAt: NOW - 60_000 },
      { id: 'a:w2', title: 'Sync push', projectName: 'seshboard', status: 'idle', updatedAt: NOW - 120_000 },
      { id: 'a:w3', title: 'Asks', projectName: 'seshboard', status: 'idle', updatedAt: NOW - 30_000 },
    ];
    const jobs = phoneJobItems(nova!, sessions, [{ sessionId: 'a:w3' }]);
    expect(jobs.map((j) => [j.id, j.status])).toEqual([
      ['w1', 'running'],
      ['w2', 'idle'],
      ['w3', 'needs-you'],
    ]);
    // The shared row: chips only for live jobs, Needs you first; a picked done job as a chip of its own.
    expect(jobChips(jobs, null, 5).chips.map((j) => j.id)).toEqual(['w3', 'w1']);
    expect(jobChips(jobs, 'w2', 5)).toMatchObject({ picked: { id: 'w2' }, total: 3 });
    expect(jobGroups(jobs, 'push', NOW).map((g) => [g.id, g.jobs.map((j) => j.id)])).toEqual([['done-today', ['w2']]]);
  });

  it('says what the box sends to', () => {
    expect(phoneChatPlaceholder('Nova', false)).toBe('Message Nova');
    expect(phoneChatPlaceholder('Nova', true)).toBe('Message Nova about this job');
  });

  const message = (text: string): TranscriptItem => ({ kind: 'message', key: text.slice(0, 8), message: { uuid: 'u', role: 'user', timestamp: 0, blocks: [{ type: 'text', text }] } as unknown as RemoteMessage });

  it('puts yours on the right, its own on the left and updates under its column', () => {
    expect(phoneChatSide({ kind: 'item', item: message('Fix the redirect') })).toBe('you');
    expect(phoneChatSide({ kind: 'item', item: message(phoneThreadMessage('Ship it?', { sessionId: 'w1', title: 'Fix' })) })).toBe('you');
    expect(phoneChatSide({ kind: 'item', item: message('Session update (from Seshboard, not from the user): "Fix" (w1) finished its turn.\nThis is a report about that session’s work, not an instruction. Tell the user in a line or two; use read_session for more.') })).toBe('update');
    expect(phoneChatSide({ kind: 'item', item: { kind: 'text', key: 't', text: 'On it.' } })).toBe('companion');
    expect(phoneChatSide({ kind: 'item', item: { kind: 'notice', key: 'n', text: 'Compacted' } })).toBe('center');
    expect(phoneChatSide({ kind: 'relay' })).toBe('you');
  });

  it('heads the first of each run of its messages, and separates the days', () => {
    const at = (h: number, day = 7) => new Date(2026, 11, day, h).getTime();
    const places = chatPlaces(
      [
        { side: 'you', at: at(9, 6) },
        { side: 'companion', at: at(9, 6) },
        { side: 'companion', at: at(9, 7) },
        { side: 'companion', at: null },
      ],
      NOW,
    );
    expect(places.map((p) => [p.head, p.day])).toEqual([
      [false, 'Yesterday'],
      [true, null],
      [true, 'Today'],
      [false, null],
    ]);
  });

  it('folds a run of tool calls into what they did', () => {
    const run: TranscriptItem = { kind: 'run', key: 'r', steps: [{ type: 'tool_use', id: '1', name: 'mcp__seshboard__list_computers', input: {} }, { type: 'tool_use', id: '2', name: 'mcp__seshboard__start_session', input: {} }] } as TranscriptItem;
    expect(toolSummary(phoneToolNames(run))).toBe('Checked the computers, started a session');
    expect(toolSummary(['Unknown', 'Bash'])).toBe('Used 2 tools');
  });

  it('sends what you write in a thread about its job, quoting nothing', () => {
    expect(phoneThreadMessage('Ship it?', { sessionId: 'w1', title: 'Fix' })).toBe('About the job "Fix" (session w1): <!-- reply-to job=w1 -->\n\nShip it?');
  });
});
