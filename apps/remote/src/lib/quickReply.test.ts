import { describe, expect, it } from 'vitest';
import { offeredReply, REPLY_CHIP_MAX, replyLabel, takesReply, type ReplyBox } from './quickReply.ts';

const empty: ReplyBox = { reply: 'go', text: '', attachments: 0, working: false, answering: false, disabled: false };
const tab = { key: 'Tab', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false };

describe('offeredReply', () => {
  it('offers the reply in an empty box after a turn', () => {
    expect(offeredReply(empty)).toBe('go');
    expect(offeredReply({ ...empty, reply: '  yes, run it \n' })).toBe('yes, run it');
  });

  it('offers nothing without a reply', () => {
    expect(offeredReply({ ...empty, reply: undefined })).toBeNull();
    expect(offeredReply({ ...empty, reply: '  ' })).toBeNull();
  });

  it('never covers or joins what is in the box', () => {
    expect(offeredReply({ ...empty, text: 'n' })).toBeNull();
    expect(offeredReply({ ...empty, attachments: 1 })).toBeNull();
  });

  it('offers nothing while Claude works, a prompt waits or the connection is gone', () => {
    expect(offeredReply({ ...empty, working: true })).toBeNull();
    expect(offeredReply({ ...empty, answering: true })).toBeNull();
    expect(offeredReply({ ...empty, disabled: true })).toBeNull();
  });
});

describe('replyLabel', () => {
  it('puts a reply on one line and cuts a long one', () => {
    expect(replyLabel('yes\n  run it')).toBe('yes run it');
    const label = replyLabel('x'.repeat(200));
    expect(label).toHaveLength(REPLY_CHIP_MAX);
    expect(label.endsWith('…')).toBe(true);
  });
});

describe('takesReply', () => {
  it('is a plain Tab only', () => {
    expect(takesReply(tab)).toBe(true);
    expect(takesReply({ ...tab, shiftKey: true })).toBe(false);
    expect(takesReply({ ...tab, ctrlKey: true })).toBe(false);
    expect(takesReply({ ...tab, isComposing: true })).toBe(false);
    expect(takesReply({ ...tab, key: 'Enter' })).toBe(false);
  });
});
