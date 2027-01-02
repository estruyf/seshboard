import { describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_ARCHIVED, REMOTE_FEATURE_READ_DONE, type RemoteSession } from '@seshboard/protocol/client';
import { elsewhereLine, elsewhereOf, olderElsewhere } from './sessionElsewhere.ts';

const session = { id: 's1', title: 'A clear line' } as RemoteSession;

describe('a session its computer no longer lists', () => {
  it('opens one in Done, and waits for the list for one that is back in it', () => {
    expect(elsewhereOf({ state: 'done', session })).toEqual({ kind: 'done', session });
    expect(elsewhereOf({ state: 'done', session: null })).toEqual({ kind: 'done-run' });
    expect(elsewhereOf({ state: 'listed', session })).toEqual({ kind: 'asking' });
  });

  it('says deleted only when that computer says so, and never guesses at Done', () => {
    const gone = elsewhereLine('mystic', elsewhereOf({ state: 'gone', session: null }));
    expect(gone).toBe('This session is no longer on mystic. It was deleted there.');
    expect(gone).not.toContain('Done');
    expect(elsewhereLine('mystic', elsewhereOf({ state: 'hidden', session: null }))).toContain('doesn’t share it with this computer');
  });

  it('asks a computer that can say, and tells from its Done what an older one can’t', () => {
    expect(olderElsewhere({ features: [REMOTE_FEATURE_ARCHIVED, REMOTE_FEATURE_READ_DONE] }, 's1', [])).toBeNull();
    const inDone = olderElsewhere({ features: [REMOTE_FEATURE_ARCHIVED] }, 's1', [{ id: 's1' }])!;
    expect(inDone).toEqual({ kind: 'older', inDone: true });
    expect(elsewhereLine('mystic', inDone)).toBe('This session is in Done on mystic. Update Seshboard there to read it from here, or reopen it.');
    const unknown = olderElsewhere({ features: [] }, 's1', undefined)!;
    expect(unknown).toEqual({ kind: 'older', inDone: false });
    expect(elsewhereLine('mystic', unknown)).toContain('Update Seshboard there to see which');
  });
});
