import { describe, expect, it } from 'vitest';
import { writeSessionUpdate } from '@seshboard/protocol/client';
import type { DisplayItem } from '../transcript/displayItems.ts';
import { chatSide, reportLine, threadBesideWidth, threadRoomOf } from './companionChatLayout.ts';

const user = (key: string, text: string, at: number | null = null): DisplayItem => ({ kind: 'user', key, at, text, images: [], subagent: false });
const text = (key: string, value = 'Noted.', at: number | null = null): DisplayItem => ({ kind: 'text', key, at, text: value, subagent: false });
const update = (key: string, sessionId: string, did: string, at: number) => user(key, writeSessionUpdate({ sessionId, title: sessionId, end: 'finished', did: [did], need: null, pr: null }), at);
describe('the thread’s layout', () => {
  it('distinguishes your messages, session reports and companion replies', () => {
    const items = [user('p1', 'Go'), update('u1', 'job-a', 'Done', 1), text('a1'), text('a2'), user('p2', 'Thanks')];
    expect(items.map(chatSide)).toEqual(['you', 'update', 'companion', 'companion', 'you']);
  });

  it('says a report’s first line', () => {
    expect(reportLine(update('u1', 'job-a', 'Opened PR #212', 1))).toBe('Opened PR #212');
    expect(reportLine(user('p', 'Hi'))).toBeNull();
  });
});

describe('the room for the chat and its thread', () => {
  it('leaves out a panel the rail of tools opened, and only what sits beside the chat', () => {
    expect(threadRoomOf(1060, threadBesideWidth([]))).toBe(1060);
    expect(threadRoomOf(1060, threadBesideWidth([420]))).toBe(640);
    expect(threadRoomOf(null, 420)).toBeNull();
    expect(threadRoomOf(300, 420)).toBe(0);
  });

});
