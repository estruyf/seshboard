import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Contract, RemoteMessage, RpcClient } from '@seshboard/protocol/client';
import { useRemoteTranscript, type RemoteTranscriptState } from './useRemoteTranscript.ts';

const list = (uuids: string): RemoteMessage[] => [...uuids].map((uuid) => ({ uuid, role: 'assistant', timestamp: 1, parentToolUseId: null, blocks: [] }));

/** The hook in a component that draws nothing, so React needs no more of a page than this. */
async function open(sessionId: string) {
  vi.stubGlobal('window', {});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const page = { nodeType: 9, addEventListener() {}, activeElement: null, defaultView: { HTMLIFrameElement: class {} } };
  const root = createRoot({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, addEventListener() {} } as never);
  const asked: string[] = [];
  let answer: { ok(page: unknown): void; fail(error: unknown): void };
  let listener: (event: unknown) => void = () => {};
  const client = {
    call: (_: string, { method, params }: { method: string; params: { before?: string; after?: string } }) =>
      new Promise((ok, fail) => {
        if (method !== 'transcript.get') return;
        asked.push(params.after ? `>${params.after}` : params.before ? `<${params.before}` : 'newest');
        answer = { ok, fail };
      }),
    on: (_: string, l: typeof listener) => ((listener = l), () => {}),
  } as unknown as RpcClient<Contract>;
  let state!: RemoteTranscriptState;
  const View = ({ at }: { at: number }) => ((state = useRemoteTranscript(client, { computerId: 'mac', sessionId }, at)), null);
  const draw = (at: number) => act(async () => root.render(createElement(View, { at })));
  await draw(1);
  return {
    asked,
    shows: () => `${state.status} ${state.messages.map((m) => m.uuid).join('')}${state.hasMore ? ' more' : ''}`,
    page: (uuids: string, hasMore = false, reset = false) => act(async () => answer.ok({ messages: list(uuids), hasMore, reset })),
    refuse: (code: string) => act(async () => answer.fail(Object.assign(new Error('no'), { code }))),
    update: (mode: string, uuids: string, hasMore?: boolean) => act(async () => listener({ computerId: 'mac', name: 'transcript.updated', payload: { sessionId, mode, messages: list(uuids), hasMore } })),
    changed: (at = 2) => draw(at),
    earlier: () => act(async () => state.loadEarlier()),
    leave: () => act(async () => root.unmount()),
  };
}

it('shows what you left at once, as loading, until that computer sent it', async () => {
  const first = await open('s');
  expect(first.shows()).toBe('loading ');
  await first.update('append', 'd');
  await first.page('cd', true);
  expect(first.shows()).toBe('ready cd more');
  await first.earlier();
  await first.page('ab');
  expect(first.shows()).toBe('ready abcd');
  expect(first.asked).toEqual(['newest', '<c']);
  await first.leave();
  const again = await open('s');
  expect(again.shows()).toBe('loading abcd');
  await again.page('cde', true);
  expect(again.shows()).toBe('ready abcde');
  await again.leave();
});

it('keeps a live update over a page read before it, and nothing that computer did not answer', async () => {
  const one = await open('t');
  await one.update('replace', 'abc');
  await one.page('ab');
  expect(one.shows()).toBe('ready abc');
  await one.changed();
  await one.page('xy', true, true);
  expect(one.shows()).toBe('ready xy more');
  await one.leave();
  const left = await open('t');
  await left.update('append', 'z');
  await left.leave();
  const refused = await open('t');
  expect(refused.shows()).toBe('loading xy more');
  await refused.refuse('UNAVAILABLE');
  expect(refused.shows()).toBe('error xy more');
  await refused.leave();
});

it.each(['NOT_FOUND', 'FORBIDDEN'])('lets go of a session that computer does not share any more (%s)', async (code) => {
  const one = await open(code);
  await one.page('ab');
  await one.leave();
  const gone = await open(code);
  await gone.refuse(code);
  expect(gone.shows()).toBe('error ');
  await gone.leave();
  expect((await open(code)).shows()).toBe('loading ');
});

it('takes the live conversation when the page fails, before or after it', async () => {
  const before = await open('v');
  await before.refuse('UNAVAILABLE');
  expect(before.shows()).toBe('error ');
  await before.update('replace', 'ab');
  expect(before.shows()).toBe('ready ab');
  await before.leave();
  const after = await open('v');
  await after.update('replace', 'abc');
  await after.refuse('UNAVAILABLE');
  expect(after.shows()).toBe('ready abc');
  await after.leave();
});

it('reads on to the newest message when more than a page came since', async () => {
  const one = await open('u');
  await one.page('ab');
  await one.changed();
  await one.page('cd', true);
  await one.page('ef');
  expect(one.shows()).toBe('ready abcdef');
  expect(one.asked).toEqual(['newest', '>b', '>d']);
  // Closed halfway: it asks for no more.
  await one.changed(3);
  await one.leave();
  await one.page('gh', true);
  expect(one.asked).toEqual(['newest', '>b', '>d', '>f']);
});
