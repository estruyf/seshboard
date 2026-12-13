import { describe, expect, it } from 'vitest';
import { systemNoticeOf } from './systemNotice.ts';

describe('systemNoticeOf', () => {
  it('turns what Claude Code says into a line of the conversation', () => {
    expect(systemNoticeOf({ subtype: 'informational', level: 'warning', content: ' Context is nearly full ', uuid: 'u1' }, 0)).toEqual({
      type: 'system',
      uuid: 'u1',
      message: { content: 'Context is nearly full' },
      parent_tool_use_id: null,
      timestamp: '1970-01-01T00:00:00.000Z',
    });
    expect(systemNoticeOf({ subtype: 'local_command_output', content: 'Done' }, 5)?.uuid).toBe('local_command_output:5');
  });
  it('shows nothing for the info level, no text or other messages', () => {
    expect(systemNoticeOf({ subtype: 'informational', level: 'info', content: 'x' }, 0)).toBeNull();
    expect(systemNoticeOf({ subtype: 'informational', level: 'notice', content: '  ' }, 0)).toBeNull();
    expect(systemNoticeOf({ subtype: 'api_retry', content: 'x' }, 0)).toBeNull();
  });
});
