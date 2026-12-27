import { expect, it } from 'vitest';
import type { RemoteMessage } from '@seshboard/protocol/client';
import { forgetTranscript, keepTranscript, keptTranscript } from './keptTranscripts.ts';

const messages: RemoteMessage[] = [{ uuid: 'a', role: 'assistant', timestamp: 1, parentToolUseId: null, blocks: [] }];

it('keeps the conversations left last, per computer, and never an empty one', () => {
  for (let i = 0; i < 8; i++) keepTranscript('mac', `s${i}`, { messages, hasMore: true });
  keepTranscript('mac', 's0', { messages, hasMore: false });
  keepTranscript('mac', 'empty', { messages: [], hasMore: false });
  keepTranscript('win', 's0', { messages, hasMore: true });
  expect(keptTranscript('mac', 's0')).toEqual({ messages, hasMore: false });
  expect(keptTranscript('win', 's0')?.hasMore).toBe(true);
  expect(keptTranscript('mac', 's1')).toBeNull();
  expect(keptTranscript('mac', 's2')).not.toBeNull();
  expect(keptTranscript('mac', 'empty')).toBeNull();
  forgetTranscript('mac', 's0');
  expect(keptTranscript('mac', 's0')).toBeNull();
  expect(keptTranscript('win', 's0')).not.toBeNull();
});
