import { describe, expect, it } from 'vitest';
import { backgroundFailure } from './runInBackground.ts';

describe('backgroundFailure', () => {
  it('says plainly that background tasks are turned off, and keeps any other error as it is', () => {
    expect(backgroundFailure('Background tasks are disabled (CLAUDE_CODE_DISABLE_BACKGROUND_TASKS)')).toBe('Background tasks are turned off for this session');
    expect(backgroundFailure('background tasks disabled')).toBe('Background tasks are turned off for this session');
    expect(backgroundFailure('This session is not running in Seshboard')).toBe("Couldn't run in the background: This session is not running in Seshboard");
  });
});
