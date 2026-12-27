import { describe, expect, it } from 'vitest';
import type { RemoteMessage } from './remote.ts';
import { appendMessages, applyUpdate, withEarlier, withNewest, type RemoteConversation } from './remoteTranscript.ts';

const message = (uuid: string, text = uuid): RemoteMessage => ({ uuid, role: 'assistant', timestamp: 1, parentToolUseId: null, blocks: [{ type: 'text', text }] });
const talk = (uuids: string, hasMore = false): RemoteConversation => ({ messages: [...uuids].map((uuid) => message(uuid)), hasMore });
const brief = (conversation: RemoteConversation) => [conversation.messages.map((m) => m.uuid).join(''), conversation.hasMore];

describe('a conversation of another computer', () => {
  it('keeps each message once, the newer copy winning at its new place', () => {
    const merged = appendMessages([message('a'), message('b')], [message('b', 'b2'), message('c')]);
    expect(merged.map((m) => (m.blocks[0] as { text: string }).text)).toEqual(['a', 'b2', 'c']);
    expect(appendMessages(talk('abc').messages, talk('sc').messages).map((m) => m.uuid).join('')).toBe('absc');
  });

  it('keeps what is before the newest messages when they join on, and only them when there would be a gap', () => {
    expect(brief(withNewest(talk('abcd'), talk('cde', true)))).toEqual(['abcde', false]);
    expect(brief(withNewest(talk('abcd', true), talk('cde', true)))).toEqual(['abcde', true]);
    // One that is gone goes: c was in the part that came again.
    expect(brief(withNewest(talk('abcd'), talk('bd', true)))).toEqual(['abd', false]);
    expect(brief(withNewest(talk('ab'), talk('yz', true)))).toEqual(['yz', true]);
    expect(brief(withNewest(talk('ab', true), talk('bc')))).toEqual(['bc', false]);
    expect(brief(withNewest(talk(''), talk('bc', true)))).toEqual(['bc', true]);
  });

  it('puts an earlier page in front, unless the conversation starts elsewhere by now', () => {
    expect(brief(withEarlier(talk('cd', true), 'c', talk('abc', true)))).toEqual(['abcd', true]);
    expect(brief(withEarlier(talk('cd', true), 'c', talk('ab')))).toEqual(['abcd', false]);
    expect(brief(withEarlier(talk('xy', true), 'c', talk('ab')))).toEqual(['xy', true]);
  });

  it('takes live updates, also from a computer that says nothing about earlier messages', () => {
    const update = (mode: 'append' | 'replace', uuids: string, hasMore?: boolean) => ({ sessionId: 's', mode, messages: talk(uuids).messages, ...(hasMore === undefined ? {} : { hasMore }) });
    expect(brief(applyUpdate(talk('ab', true), update('append', 'c')))).toEqual(['abc', true]);
    expect(brief(applyUpdate(talk('ab', true), update('replace', 'bc')))).toEqual(['bc', false]);
    expect(brief(applyUpdate(talk('abc', true), update('replace', 'bcd', true)))).toEqual(['abcd', true]);
  });
});
