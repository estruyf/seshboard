import { describe, expect, it } from 'vitest';
import { companionProjectsLine, companionNameError, startedBy, suggestCompanionName } from '@seshboard/protocol/client';
import type { RowStatus } from './sidebarRows.ts';
import { companionActivity, filterActivityRows, companionAddressIn, companionAvatarState, companionQuestions, peekOf, lookDraft, sameBodyHint, showsBody, companionEntries, companionOfFolder, companionOptions, companionRowState, companionsFoldSummary, isCompanionSession, activityStrip } from './companions.ts';

const started = (...statuses: RowStatus[]) => statuses.map((status, i) => ({ sessionId: `w${i}`, title: `Task ${i}`, status }));

describe('companions in the UI', () => {
  it('tells a companion’s sessions from the others by their folder', () => {
    const companions = [{ folder: '/home/me/.seshboard/companions/c1' }];
    expect(isCompanionSession('/home/me/.seshboard/companions/c1', companions)).toBe(true);
    expect(isCompanionSession('/home/me/.seshboard/companions/c1/sub', companions)).toBe(true);
    expect(isCompanionSession('/home/me/work/app', companions)).toBe(false);
  });

  it('says what the row shows: its own state, a new reply, and what its sessions need', () => {
    expect(companionRowState('idle', true, [])).toEqual({ status: 'idle', line: 'Idle', unread: false, needs: [] });
    expect(companionRowState('running', true, [])).toEqual({ status: 'running', line: 'Working', unread: false, needs: [] });
    expect(companionRowState('idle', true, started('running', 'background', 'needs-you', 'idle'))).toEqual({ status: 'needs-you', line: '2 working', unread: false, needs: [{ sessionId: 'w2', title: 'Task 2' }] });
    expect(companionRowState(undefined, false, [])).toEqual({ status: null, line: 'Not started', unread: false, needs: [] });
  });

  it('needs you while it waits for your answer itself, with the dot for what you have not read', () => {
    expect(companionRowState('idle', true, [], true)).toEqual({ status: 'needs-you', line: 'Needs you', unread: false, needs: [] });
    expect(companionRowState('unread', true, started('running'), true)).toEqual({ status: 'needs-you', line: 'Needs you · 1 working', unread: true, needs: [] });
    const nova = { sessionId: 'own', started: [], looking: false, looks: [] };
    expect(companionAvatarState(nova as never, () => 'unread', false, true)).toBe('question');
    expect(companionsFoldSummary([{ own: 'unread', hasSession: true, started: [], asks: true }, { own: 'unread', hasSession: true, started: [] }])).toEqual({ count: 2, needsYou: 1, working: 0, unread: 2 });
  });

  it('shows a reply you have not read on the companion, not on the session it started', () => {
    // The started session finished and was read (idle); the companion replied about it.
    expect(companionRowState('unread', true, started('idle'))).toEqual({ status: 'unread', line: 'New reply', unread: true, needs: [] });
    expect(companionRowState('unread', true, started('running'))).toMatchObject({ line: 'New reply · 1 working', unread: true });
    // A session waiting on you lifts the row to Needs you, and names that session.
    expect(companionRowState('unread', true, started('needs-you'))).toEqual({ status: 'needs-you', line: 'New reply', unread: true, needs: [{ sessionId: 'w0', title: 'Task 0' }] });
  });

  it('offers companions in the @ list and reads an @ message, never to its own session', () => {
    const companions = [
      { id: 'c1', name: 'Nova', sessionId: 'own-1' },
      { id: 'c2', name: 'Atlas', sessionId: 'own-2' },
    ];
    expect(companionOptions(companions, 'n', 's-1')).toEqual([{ key: 'here:c1', id: 'c1', name: 'Nova', mention: '@Nova', computer: null, look: null, offline: false, unavailable: null, twin: false }]);
    expect(companionOptions(companions, '', 'own-1').map((o) => o.name)).toEqual(['Atlas']);
    expect(companionAddressIn('@nova check the build', companions, 's-1')).toMatchObject({ companion: { id: 'c1' }, text: 'check the build' });
    expect(companionAddressIn('@Nova, look:\nthe log', companions, 's-1')?.text).toBe('look:\nthe log');
    expect(companionAddressIn('@Nova', companions, 's-1')).toBeNull();
    expect(companionAddressIn('@Juno hi', companions, 's-1')).toBeNull();
    expect(companionAddressIn('hi @Nova', companions, 's-1')).toBeNull();
    expect(companionAddressIn('@Nova hi', companions, 'own-1')).toBeNull();
  });

  describe('companions on other computers in the @ list', () => {
    const look = (name: string) => ({ name, appearance: 'face' as const, body: 'blob' as const, color: 'violet' as const });
    const remote = (name: string, computerName: string, extra: { offline?: boolean; rowId?: string | null } = {}) => ({ key: `${computerName}:${name}`, id: `r-${name}`, name, computerId: computerName, computerName, offline: extra.offline ?? false, rowId: extra.rowId === undefined ? `row-${name}` : extra.rowId, look: look(name) });
    const local = [{ id: 'c1', name: 'Nova', sessionId: 'own-1' }];
    const innie = remote('Innie', 'involv-elio');
    const otherNova = remote('Nova', 'involv-elio');
    const sleepy = remote('Juno', 'winbox', { offline: true });
    const noChat = remote('Vega', 'involv-elio', { rowId: null });

    it('lists them after this computer’s, each with its computer and its own mention', () => {
      const options = companionOptions(local, '', 's-1', [innie, sleepy, noChat]);
      expect(options.map((o) => o.mention)).toEqual(['@Nova', '@Innie@involv-elio', '@Juno@winbox', '@Vega@involv-elio']);
      expect(options[1]).toMatchObject({ computer: { id: 'involv-elio', name: 'involv-elio' }, offline: false, unavailable: null, look: look('Innie') });
    });

    it('shows an offline computer’s companion, and one without a chat, as not to be picked, saying why', () => {
      const [juno, vega] = companionOptions(local, '', 's-1', [sleepy, noChat]).slice(1);
      expect(juno).toMatchObject({ offline: true, unavailable: 'winbox is offline. Send it when it’s back.' });
      expect(vega).toMatchObject({ offline: false, unavailable: 'No chat yet. Open it on involv-elio first.' });
    });

    it('marks twins, even when only one matches what was typed so far', () => {
      const both = companionOptions(local, 'no', 's-1', [otherNova]);
      expect(both.map((o) => [o.mention, o.twin])).toEqual([
        ['@Nova', true],
        ['@Nova@involv-elio', true],
      ]);
      expect(companionOptions(local, '', 's-1', [innie]).every((o) => !o.twin)).toBe(true);
    });

    it('finds them by their computer’s name too', () => {
      expect(companionOptions(local, 'invol', 's-1', [innie, sleepy]).map((o) => o.name)).toEqual(['Innie']);
    });

    it('reads a message to one, and keeps @Nova for the one here', () => {
      expect(companionAddressIn('@Nova@involv-elio check the build', local, 's-1', [otherNova])).toMatchObject({ companion: { key: 'involv-elio:Nova', computer: { name: 'involv-elio' } }, text: 'check the build' });
      expect(companionAddressIn('@Nova check the build', local, 's-1', [otherNova])?.companion.key).toBe('here:c1');
      expect(companionAddressIn('@innie go', local, 's-1', [innie])?.companion.mention).toBe('@Innie@involv-elio');
      // An offline one is still read, so sending can say why it can't go.
      expect(companionAddressIn('@Juno@winbox go', local, 's-1', [sleepy])?.companion).toMatchObject({ offline: true, unavailable: expect.stringContaining('offline') });
      // In Nova's own chat, @Nova is not an address, not even for another computer's Nova.
      expect(companionAddressIn('@Nova hi', local, 'own-1', [otherNova])).toBeNull();
      expect(companionAddressIn('@Nova@involv-elio hi', local, 'own-1', [otherNova])?.companion.computer?.name).toBe('involv-elio');
    });
  });

  it('makes its Activity: what it started and how each does, and the questions waiting', () => {
    const nova = {
      sessionId: 'own',
      started: [
        { sessionId: 'w1', title: 'Fix', projectRoot: '/a', startedAt: 1, kind: 'worker' as const, lane: 0 },
        { sessionId: 'w2', title: 'Docs', projectRoot: '/a', startedAt: 3, kind: 'worker' as const, lane: 0 },
        { sessionId: 'o1', title: 'Big job', projectRoot: '/b', startedAt: 2, kind: 'orchestrator' as const, lane: 0 },
      ],
    };
    const status = new Map([['w1', 'running'], ['w2', 'needs-you'], ['o1', 'error']] as const);
    const activity = companionActivity(nova, (id) => status.get(id as 'w1'), [{ sessionId: 'w2', createdAt: 5 }, { sessionId: 'own', createdAt: 4 }, { sessionId: 'w2', createdAt: 6 }, { sessionId: 'x', createdAt: 1 }]);
    expect(activity.rows.map((r) => [r.sessionId, r.state])).toEqual([['w2', 'waiting'], ['o1', 'failed'], ['w1', 'working']]);
    expect(activity.questions).toEqual([{ sessionId: 'own', own: true }, { sessionId: 'w2', own: false }]);
    expect(activity.line).toBe('1 working · 2 waiting for you · 1 failed');
    expect(companionActivity({ sessionId: null, started: [] }, () => undefined, []).line).toBe('No sessions yet');
  });

  it('says which finished sessions are to review and which to follow up in its Activity', () => {
    const nova = {
      sessionId: 'own',
      started: [
        { sessionId: 'u', title: 'Unread', projectRoot: '/a', startedAt: 3, kind: 'worker' as const, lane: 0 },
        { sessionId: 'f', title: 'Pending', projectRoot: '/a', startedAt: 2, kind: 'worker' as const, lane: 0 },
        { sessionId: 'd', title: 'Done', projectRoot: '/a', startedAt: 1, kind: 'worker' as const, lane: 0 },
      ],
    };
    const status = new Map([['u', 'unread'], ['f', 'idle'], ['d', 'idle']] as const);
    const review = new Map([['u', 'follow-up'], ['f', 'follow-up']] as const);
    const activity = companionActivity(nova, (id) => status.get(id as 'u'), [], (id) => review.get(id as 'u'));
    // Unread is to review even with work pending; read with work pending is to follow up.
    expect(activity.rows.map((r) => [r.sessionId, r.state])).toEqual([['u', 'review'], ['f', 'follow-up'], ['d', 'done']]);
    expect(activity.line).toBe('1 to review · 1 to follow up');
    expect(filterActivityRows(activity.rows, 'active')).toEqual({ shown: activity.rows.slice(0, 2), hidden: 1 });
  });

  it('names, projects and "Started by"', () => {
    expect(suggestCompanionName(['Nova'])).toBe('Atlas');
    expect(companionNameError('', [])).toBe('Give it a name.');
    expect(companionNameError('a'.repeat(25), [])).toContain('24');
    expect(companionNameError('@nova', [])).toContain('no @');
    expect(companionProjectsLine(null, (r) => r)).toBe('All projects');
    expect(companionProjectsLine(['/a/x', '/a/y'], (r) => r.split('/').pop()!)).toBe('x, y');
    const nova = { id: 'c1', name: 'Nova', started: [{ sessionId: 's1', title: 'Fix', projectRoot: '/a/x', startedAt: 1, kind: 'worker' as const, lane: 0 }] };
    expect(startedBy([nova], 's1')?.name).toBe('Nova');
    expect(startedBy([nova], 's2')).toBeNull();
  });
});

describe('companionOfFolder and companionEntries', () => {
  const companions = [{ id: 'c1', name: 'Nova', folder: '/home/.seshboard/companions/83c78fba' }];
  it('says whose folder a session works in, and names that folder after the companion', () => {
    expect(companionOfFolder('/home/.seshboard/companions/83c78fba', companions)?.name).toBe('Nova');
    expect(companionOfFolder('/home/.seshboard/companions/83c78fba/notes', companions)?.name).toBe('Nova');
    expect(companionOfFolder('/work/app', companions)).toBeNull();
    expect(companionOfFolder(null, companions)).toBeNull();
    expect(companionEntries(companions)).toEqual([expect.objectContaining({ root: '/home/.seshboard/companions/83c78fba', name: 'Nova', added: false, sessionCount: 0 })]);
  });
});

describe('companionAvatarState', () => {
  const nova = { sessionId: 'own', started: [{ sessionId: 'w1' }, { sessionId: 'w2' }], looking: false, looks: [] as Array<{ error: string | null }> } as never;
  const states = (map: Record<string, RowStatus>) => (id: string) => map[id];
  it('takes the face from its sessions and its look, by priority', () => {
    expect(companionAvatarState(nova, states({ own: 'idle' }))).toBe('idle');
    expect(companionAvatarState(nova, states({ own: 'unread' }))).toBe('done');
    expect(companionAvatarState({ ...(nova as object), looking: true } as never, states({ own: 'unread' }))).toBe('looking');
    expect(companionAvatarState(nova, states({ own: 'unread', w1: 'running' }))).toBe('working');
    expect(companionAvatarState(nova, states({ own: 'idle' }), true)).toBe('working');
    expect(companionAvatarState({ ...(nova as object), looks: [{ error: 'Timed out' }] } as never, states({ w1: 'running' }))).toBe('error');
    expect(companionAvatarState(nova, states({ own: 'error', w2: 'needs-you' }))).toBe('question');
  });

  it('clears done once its session is read, as unread does', () => {
    expect(companionAvatarState(nova, states({ own: 'unread' }))).toBe('done');
    expect(companionAvatarState(nova, states({ own: 'idle' }))).toBe('idle');
  });
});

describe('the look fields', () => {
  it('shows the body picker for a playful face only', () => {
    expect(showsBody('face')).toBe(true);
    expect(showsBody('initial')).toBe(false);
  });

  it('says when another companion has the body picked', () => {
    expect(sameBodyHint('screen', [{ name: 'Atlas', body: 'screen' }])).toBe('Atlas is a screen too');
    expect(sameBodyHint('owl', [{ name: 'Atlas', body: 'owl' }])).toBe('Atlas is an owl too');
    expect(sameBodyHint('blob', [{ name: 'Atlas', body: 'screen' }])).toBeNull();
  });

  it('saves the look and the voice with the other fields', () => {
    expect(lookDraft({ appearance: 'initial', body: 'cup', color: 'amber' }, 'terse')).toEqual({ appearance: 'initial', body: 'cup', color: 'amber', voice: 'terse' });
  });
});

describe('the corner peek', () => {
  const companions = [
    { id: 'nova', sessionId: 'own-n', started: [{ sessionId: 'w1' }] },
    { id: 'atlas', sessionId: 'own-a', started: [] },
  ] as never;
  const requests = [
    { requestId: 'r2', sessionId: 'own-a', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which branch?\nMore here' }] }, createdAt: 20 },
    { requestId: 'r1', sessionId: 'w1', toolName: 'Bash', title: 'Claude wants to run npm test', input: {}, createdAt: 10 },
    { requestId: 'r0', sessionId: 'other', toolName: 'Bash', input: {}, createdAt: 1 },
  ];
  const questions = companionQuestions(companions, requests);
  const base = { openSessionId: null, companions, quiet: false, focused: true, dismissed: new Set<string>() };

  it('finds the questions its companions wait with, oldest first, by their first line', () => {
    expect(questions).toEqual([
      { companionId: 'nova', sessionId: 'w1', requestId: 'r1', text: 'Claude wants to run npm test', at: 10 },
      { companionId: 'atlas', sessionId: 'own-a', requestId: 'r2', text: 'Which branch?', at: 20 },
    ]);
  });

  it('shows one at a time, the oldest, with how many more wait', () => {
    expect(peekOf(questions, base)).toEqual({ question: questions[0], more: 1 });
  });

  it('stays away while the window is not focused, in quiet mode, and for a companion whose page is open', () => {
    expect(peekOf(questions, { ...base, focused: false })).toBeNull();
    expect(peekOf(questions, { ...base, quiet: true })).toBeNull();
    expect(peekOf(questions, { ...base, openSessionId: 'own-n' })).toEqual({ question: questions[1], more: 0 });
  });

  it('hides a dismissed question until the next one', () => {
    expect(peekOf(questions, { ...base, dismissed: new Set(['r1']) })).toEqual({ question: questions[1], more: 0 });
    expect(peekOf(questions, { ...base, dismissed: new Set(['r1', 'r2']) })).toBeNull();
  });
});

describe('the Started list of a companion’s Activity', () => {
  it('lists only working and waiting sessions under Active, and counts the rest as hidden', () => {
    const row = (sessionId: string, state: 'working' | 'waiting' | 'done' | 'failed') => ({ sessionId, title: sessionId, projectRoot: '/p', kind: 'worker' as const, state, startedAt: 0 });
    const rows = [row('a', 'working'), row('b', 'done'), row('c', 'waiting'), row('d', 'failed'), row('e', 'done')];
    expect(filterActivityRows(rows, 'active')).toEqual({ shown: [rows[0], rows[2]], hidden: 3 });
    expect(filterActivityRows(rows, 'all')).toEqual({ shown: rows, hidden: 0 });
    expect(filterActivityRows([row('b', 'done')], 'active')).toEqual({ shown: [], hidden: 1 });
    expect(filterActivityRows([], 'active')).toEqual({ shown: [], hidden: 0 });
  });
});


describe('activityStrip', () => {
  const row = (title: string, state: 'working' | 'waiting' | 'done' | 'failed') => ({ sessionId: title, title, projectRoot: '/p', kind: 'worker' as const, state, startedAt: 1 });
  it('says what it did last, newest first, at most three parts', () => {
    expect(activityStrip({ rows: [row('Docs: new pages', 'working'), row('Date library', 'done'), row('Login', 'failed'), row('Old', 'done')], questions: [{ own: true }], line: '' })).toBe('Asked you something · Started Docs: new pages · finished Date library');
    expect(activityStrip({ rows: [row('Upgrade', 'waiting')], questions: [], line: '' })).toBe('Upgrade waits for you');
  });
  it('falls back to its line when it did nothing yet', () => {
    expect(activityStrip({ rows: [], questions: [], line: 'No sessions yet' })).toBe('No sessions yet');
  });
});

describe('companionsFoldSummary', () => {
  const companion = (own: RowStatus | undefined, ...startedStates: RowStatus[]) => ({ own, hasSession: own !== undefined, started: startedStates });

  it('says nothing but the count when no companion needs you, works or has a new reply', () => {
    expect(companionsFoldSummary([])).toEqual({ count: 0, needsYou: 0, working: 0, unread: 0 });
    expect(companionsFoldSummary([companion('idle'), companion(undefined)])).toEqual({ count: 2, needsYou: 0, working: 0, unread: 0 });
  });

  it('counts a companion that needs you, itself or through a session it started, and not as working too', () => {
    expect(companionsFoldSummary([companion('needs-you'), companion('running', 'needs-you'), companion('idle')])).toEqual({ count: 3, needsYou: 2, working: 0, unread: 0 });
  });

  it('counts a companion working, itself or through its sessions, and a new reply', () => {
    expect(companionsFoldSummary([companion('running'), companion('idle', 'background'), companion('unread')])).toEqual({ count: 3, needsYou: 0, working: 2, unread: 1 });
    expect(companionsFoldSummary([companion('unread', 'running')])).toEqual({ count: 1, needsYou: 0, working: 1, unread: 1 });
  });

  it('counts a companion on an offline computer, but not its last state', () => {
    expect(companionsFoldSummary([{ ...companion('needs-you'), offline: true }])).toEqual({ count: 1, needsYou: 0, working: 0, unread: 0 });
  });
});
