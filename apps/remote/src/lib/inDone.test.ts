import { describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_READ_DONE } from '@seshboard/protocol/remote-client';
import { notHereLine, opensJob } from './inDone.ts';

const NEW = [REMOTE_FEATURE_READ_DONE];

describe('a session the phone’s list doesn’t have', () => {
  it('opens a companion’s session in Done, from a computer that reads those', () => {
    const done = { listed: false, where: null, cantSend: null };
    expect(opensJob(done, NEW)).toBe(true);
    expect(opensJob(done, [])).toBe(false);
    expect(opensJob({ ...done, listed: true }, [])).toBe(true);
    expect(opensJob({ ...done, cantSend: 'gone' }, NEW)).toBe(false);
    expect(opensJob({ ...done, where: 'mystic' }, NEW)).toBe(false);
  });

  it('says deleted only when the computer does', () => {
    expect(notHereLine('gone', NEW, 'mystic')).toBe('This session is no longer on mystic. It was deleted there.');
    expect(notHereLine('hidden', NEW, null)).toContain('doesn’t share it with this phone');
    expect(notHereLine('done', NEW, 'mystic')).toBeNull();
    expect(notHereLine(null, NEW, 'mystic')).toBeNull();
    expect(notHereLine(null, [], 'mystic')).toContain('Update Seshboard there');
  });
});
