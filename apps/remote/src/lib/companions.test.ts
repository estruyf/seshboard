import { describe, expect, it } from 'vitest';
import type { RemoteCompanion, RemoteCompanionAsk } from '@seshboard/protocol/remote-client';
import { ASK_FACE, askLine, boxFaceImage, withCompanionAsks, companionActivity, companionBadge, companionLine, companionOfPrompt, companionSessionKeys, companionStarting, listCompanions, stripOrder, faceImage, phoneFace } from './companions.ts';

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

  it('makes its Activity from the computer’s list', () => {
    const [nova] = listCompanions([{ id: 'a', sessions: { companions: [companion({ started: ['w1', 'w2', 'gone'] })] } }]);
    const list = [
      { id: 'a:w1', title: 'Fix', projectName: 'app', status: 'working', updatedAt: 1 },
      { id: 'a:w2', title: 'Docs', projectName: 'site', status: 'needs-you', updatedAt: 2 },
    ];
    const activity = companionActivity(nova!, list, [{ sessionId: 'a:w2' }, { sessionId: 'a:own' }, { sessionId: 'a:w2' }]);
    expect(activity.rows.map((r) => [r.key, r.state])).toEqual([['a:w2', 'waiting'], ['a:w1', 'working']]);
    expect(activity.questions).toEqual(['a:w2', 'a:own']);
    expect(activity.line).toBe('1 working · 2 waiting for you');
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
