import { describe, expect, it } from 'vitest';
import type { RemoteCompanion, RemoteCompanionAsk } from '@seshboard/protocol/remote-client';
import { ASK_FACE, askLine, boxFaceImage, withCompanionAsks, companionPanelView, computerLabel, companionLine, companionOfPrompt, companionSessionKeys, companionStarting, listCompanions, stripOrder, faceImage, phoneFace } from './companions.ts';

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

  it('says New reply for a reply or a card not read, and Needs you for a question of its own', () => {
    const chat = (unread: boolean) => ({ id: 'own', unread }) as never;
    const of = (unread: boolean, over: Partial<RemoteCompanion> = {}) => listCompanions([{ id: 'a', sessions: { sessions: [chat(unread)], companions: [companion(over)] } }])[0]!;
    expect(of(false).unread).toBe(false);
    expect(companionLine(of(true))).toBe('New reply');
    expect(phoneFace(of(true))).toBe('done');
    expect(companionLine(of(true, { working: 1, state: 'working' }))).toBe('New reply · 1 working');
    const asking = of(true, { state: 'needs-you', asks: true });
    expect(companionLine(asking)).toBe('Needs you');
    expect(phoneFace(asking)).toBe('question');
  });

  it('orders the strip by what needs you, then what works, paused last', () => {
    const order = stripOrder([companion({ name: 'A', paused: true, state: 'needs-you' }), companion({ name: 'B' }), companion({ name: 'C', state: 'working' }), companion({ name: 'D', state: 'needs-you' }), companion({ name: 'E' })]);
    expect(order.map((c) => c.name)).toEqual(['D', 'C', 'B', 'E', 'A']);
  });

  it('counts what needs your call in its work, and no suggestion', () => {
    const asks = (sessionId: string) => ({ requestId: `r-${sessionId}`, sessionId, toolName: 'Bash', input: { command: 'ls' }, title: null, description: null, alwaysLabel: null, createdAt: NOW });
    const own = companion({ started: ['w1', 'w2'], suggestions: [{ id: 's', text: 'Fix it', project: null }], questions: [{ id: 'q', job: null, question: 'Push it?', choices: ['Yes'], askedAt: NOW, later: false }] });
    const list = (prompts: Array<ReturnType<typeof asks>>) => listCompanions([{ id: 'a', sessions: { companions: [own], sessions: [{ id: 'w2', title: 'Docs', status: 'needs-you', updatedAt: NOW }] as never, prompts } }], NOW)[0]!.waiting;
    expect(list([asks('own'), asks('w2'), asks('other')])).toBe(3);
    expect(list([])).toBe(2);
  });

  it('says how it is, and names it on a card and a started session', () => {
    const [nova] = listCompanions([{ id: 'a', sessions: { companions: [companion({ started: ['w1', 'w2'] })] } }]);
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

  it('lists a read job with work pending under To follow up with what is pending, and an unread one under To review', () => {
    const [nova] = listCompanions([
      {
        id: 'a',
        sessions: {
          companions: [
            companion({
              started: ['w1', 'w2', 'w3'],
              startedSessions: [
                { id: 'w1', title: 'Pending', startedAt: NOW - 100, followUp: { kind: 'uncommitted', label: 'Uncommitted changes' } },
                { id: 'w2', title: 'Unread', startedAt: NOW - 90, followUp: { kind: 'unpushed', label: 'Not pushed' } },
                { id: 'w3', title: 'Cleared', startedAt: NOW - 80 },
              ],
            }),
          ],
        },
      },
    ]);
    const list = [
      { id: 'a:w1', title: 'Pending', projectName: 'app', status: 'idle', updatedAt: NOW - 30 },
      { id: 'a:w2', title: 'Unread', projectName: 'app', status: 'unread', updatedAt: NOW - 20 },
      { id: 'a:w3', title: 'Cleared', projectName: 'app', status: 'idle', updatedAt: NOW - 10 },
    ];
    const panel = companionPanelView(nova!, list, [], NOW);
    expect(panel.toReview.map((r) => [r.key, r.state, r.followUp])).toEqual([['a:w2', 'review', null]]);
    expect(panel.toFollowUp.map((r) => [r.key, r.state, r.followUp])).toEqual([['a:w1', 'follow-up', 'Uncommitted changes']]);
    expect(panel.doneToday.map((r) => r.key)).toEqual(['a:w3']);
    expect(panel.line).toBe('1 to review · 1 to follow up');
  });

  it("lists a job whose session was marked Done under Done today, read or not, though it left the computer's list", () => {
    const [nova] = listCompanions([
      {
        id: 'a',
        sessions: {
          companions: [
            companion({
              started: ['w1', 'w2'],
              startedSessions: [
                // Marked Done on the computer while unread and with changes not committed: it has left the list.
                { id: 'w1', title: 'Closed', startedAt: NOW - 100, doneAt: NOW - 5 },
                { id: 'w2', title: 'Unread', startedAt: NOW - 90 },
              ],
            }),
          ],
        },
      },
    ]);
    const panel = companionPanelView(nova!, [{ id: 'a:w2', title: 'Unread', projectName: 'app', status: 'unread', updatedAt: NOW - 20 }], [], NOW);
    expect(panel.toReview.map((r) => r.key)).toEqual(['a:w2']);
    expect(panel.doneToday.map((r) => [r.key, r.state])).toEqual([['a:w1', 'done']]);
    expect(panel.line).toBe('1 to review');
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
    // Offline: the state it last had, not dropped. Newest started first, as on the computer.
    expect(panel.running.map((r) => [r.title, r.computer])).toEqual([
      ['Old box', { name: 'studio', offline: true }],
      ['Windows smoke', { name: 'mystic', offline: false }],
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
    expect(phoneFace({ state: 'idle', paused: true })).toBe('sleeping');
    expect(phoneFace({ state: 'working', paused: true })).toBe('working');
    expect(phoneFace({ state: 'idle', paused: true, unread: true })).toBe('done');
    const image = faceImage({ appearance: 'face', body: 'cup', color: 'amber', state: 'idle' }, false);
    expect(image).toMatch(/^data:image\/svg\+xml;utf8,%3Csvg/);
    expect(decodeURIComponent(image!)).toContain('#f7efe1');
    expect(decodeURIComponent(image!)).toContain('prefers-reduced-motion: no-preference');
    expect(faceImage({ appearance: 'face', body: 'cup', color: 'amber', state: 'idle' }, false)).toBe(image);
    const reduced = faceImage({ appearance: 'face', body: 'cup', color: 'amber', state: 'idle' }, false, true);
    expect(decodeURIComponent(reduced!)).not.toContain('<style>');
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
