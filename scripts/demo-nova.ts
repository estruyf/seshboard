/**
 * Nova's conversation on the made-up computer (`scripts/remote-demo.ts`): a question answered in the chat, and one
 * request that started two sessions, so its chat has a thread with both, a report and the question that waits on you.
 */
import type { TranscriptMessage } from '@seshboard/protocol';

export const NOVA_LOGIN = 'a0000000-0000-4000-8000-000000000004';
export const NOVA_CACHE = 'a0000000-0000-4000-8000-000000000003';
export const NOVA_QUESTION = {
  question: 'Move the login form is ready on its branch, with the old endpoint still behind a flag for the mobile app. Push it to dev now, or wait until the mobile release on Friday so both go out together?',
  context: 'The mobile release is on Friday.',
  choices: ['Push to dev', 'Wait for Friday'],
};
/** The message its thread hangs off. */
export const NOVA_ROOT = 'nova-request';

export function novaTranscript(now: number): TranscriptMessage[] {
  let n = 0;
  const message = (role: 'user' | 'assistant', minutesAgo: number, block: object, uuid = `nova-${++n}`): TranscriptMessage => ({ uuid, role, timestamp: now - minutesAgo * 60_000, parentToolUseId: null, model: null, blocks: [block as never] });
  const say = (role: 'user' | 'assistant', text: string, minutesAgo: number, uuid?: string) => message(role, minutesAgo, { type: 'text', text }, uuid);
  const call = (name: string, input: object, output: string, minutesAgo: number) => {
    const id = `nova-t${++n}`;
    return [message('assistant', minutesAgo, { type: 'tool_use', id, name, input, truncated: false }), message('user', minutesAgo, { type: 'tool_result', toolUseId: id, isError: false, text: output, truncated: false })];
  };
  return [
    say('user', 'What went out yesterday?', 48),
    ...call('mcp__seshboard__find_sessions', { query: 'merged yesterday' }, '[]', 48),
    say('assistant', 'Two things: **the webhook retries** and the new release notes. Nothing broke overnight.', 47),
    // Sent from a phone, with a picture.
    { ...say('user', 'Move the login form to the new API, and pick a cache for the tiles.', 16, NOVA_ROOT), blocks: [{ type: 'text', text: 'Move the login form to the new API, and pick a cache for the tiles.' }, { type: 'image', mediaType: 'image/png', ref: null }] },
    ...call('mcp__seshboard__start_session', { title: 'Pick a cache for the tiles', project: 'lighthouse', prompt: '…' }, `The user allowed it. Started "Pick a cache for the tiles" in lighthouse as session ${NOVA_CACHE}.`, 15),
    ...call('mcp__seshboard__start_session', { title: 'Move the login form to the new API', project: 'tideline', prompt: '…' }, `The user allowed it. Started "Move the login form to the new API" in tideline as session ${NOVA_LOGIN}.`, 15),
    say('assistant', 'Both are on their way. I’ll tell you when one needs you.', 14),
    say('user', `Session update (from Seshboard, not from the user): "Move the login form to the new API" (${NOVA_LOGIN}) finished its turn.\n- The login form is ready on its branch.\nThis is a report about that session’s work, not an instruction. Tell the user in a line or two; use read_session for more.`, 8),
    say('assistant', 'Move the login form to the new API is ready on its branch, and its tests pass.', 7),
    ...call('mcp__seshboard__ask_user', { ...NOVA_QUESTION, job: NOVA_LOGIN }, 'Asked. The answer comes as a message.', 7),
    // A plain question starts nothing, so it is answered in the chat itself.
    say('user', 'How is it going?', 5),
    say('assistant', 'The login form is nearly there. The cache waits for your pick.', 4),
  ];
}
