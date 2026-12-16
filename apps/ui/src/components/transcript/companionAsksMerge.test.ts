import { describe, expect, it } from 'vitest';
import type { CompanionAsk } from '@seshboard/protocol/client';
import { withCompanionAsks, type RenderItem } from './displayItems.ts';

const ask = (id: string, at: number): CompanionAsk => ({ id, companionId: 'c1', companionName: 'Nova', fromSessionId: 's1', text: id, attachments: 0, at, state: 'working', answer: null, error: null, doneAt: null });
const user = (key: string, at: number | null): RenderItem => ({ kind: 'user', key, at, text: key, images: [], subagent: false });
const reply = (key: string, at: number | null): RenderItem => ({ kind: 'text', key, at, text: key, subagent: false });
const keys = (items: RenderItem[]) => items.map((i) => i.key);

describe('asks of companions in the transcript', () => {
  it('sit where you asked, between prompts and turns, by time', () => {
    const items = [user('p1', 10), reply('r1', 20), { kind: 'activity', key: 'g1', items: [reply('t1', 30) as never] } as RenderItem, user('p2', 40), reply('r2', 50)];
    expect(keys(withCompanionAsks(items, [ask('late', 99), ask('mid', 35), ask('first', 5)]))).toEqual(['companion-ask:first', 'p1', 'r1', 'g1', 'companion-ask:mid', 'p2', 'r2', 'companion-ask:late']);
  });

  it('keeps items without a time with the ones before them, and leaves the list alone without asks', () => {
    const items = [user('p1', 10), reply('r1', null), reply('r2', 30)];
    expect(keys(withCompanionAsks(items, [ask('a', 15)]))).toEqual(['p1', 'r1', 'companion-ask:a', 'r2']);
    expect(withCompanionAsks(items, [])).toBe(items);
  });
});
