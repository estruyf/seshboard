import { describe, expect, it } from 'vitest';
import { companionChatAccess } from './remoteCompanionChat.ts';
import { REMOTE_FEATURE_ARCHIVED, REMOTE_FEATURE_COMPANION_CHATS } from './remoteConstants.ts';

describe('companionChatAccess', () => {
  const companions = [{ sessionId: 'chat' }, { sessionId: null }];

  it('opens a chat the list has', () => {
    expect(companionChatAccess({ sessions: [{ id: 'chat' }], companions }, 'chat', [REMOTE_FEATURE_ARCHIVED])).toBe('listed');
  });

  it('reopens a chat an older computer left in Done (1.6.0-beta.43: idle past the archive days, out of its list)', () => {
    expect(companionChatAccess({ sessions: [{ id: 'work' }], companions }, 'chat', [REMOTE_FEATURE_ARCHIVED])).toBe('reopen');
  });

  it('says missing when that computer lists every chat, or cannot reopen one', () => {
    expect(companionChatAccess({ sessions: [], companions }, 'chat', [REMOTE_FEATURE_ARCHIVED, REMOTE_FEATURE_COMPANION_CHATS])).toBe('missing');
    expect(companionChatAccess({ sessions: [], companions }, 'chat', [])).toBe('missing');
  });

  it('leaves a session that is no companion’s chat to the session view', () => {
    expect(companionChatAccess({ sessions: [], companions }, 'other', [REMOTE_FEATURE_ARCHIVED])).toBeNull();
    expect(companionChatAccess({ sessions: [] }, 'chat', [REMOTE_FEATURE_ARCHIVED])).toBeNull();
  });
});
