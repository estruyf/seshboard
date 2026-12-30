import { describe, expect, it } from 'vitest';
import { offeredCanvas, openedCanvases, type OfferMessage } from './canvasOffer.ts';

type Message = OfferMessage & { uuid: string };
let n = 0;
const say = (role: 'user' | 'assistant', text: string): Message => ({ uuid: `m${++n}`, role, blocks: [{ type: 'text', text }] });
const open = (input: object, isError = false, name = 'mcp__seshboard__open_canvas'): Message[] => {
  const id = `t${++n}`;
  return [
    { uuid: `m${id}`, role: 'assistant', blocks: [{ type: 'tool_use', id, name, input }] },
    { uuid: `r${id}`, role: 'user', blocks: [{ type: 'tool_result', toolUseId: id, isError }] },
  ];
};
const week = { key: 'k1', id: 'week', name: 'Weekly overview', project: 'Training' };
const plan = { key: 'k2', id: 'plan', name: 'Plan', project: 'Training' };
const canvases = [week, plan];

describe('the canvas a conversation offers', () => {
  it('is the one the agent opened since your last message, by its folder or its name', () => {
    expect(offeredCanvas([say('user', 'Show me'), ...open({ canvas: 'week' }), say('assistant', 'There.')], canvases)?.canvas).toBe(week);
    expect(offeredCanvas([say('user', 'Show me'), ...open({ canvas: 'weekly overview', project: 'Training' })], canvases)?.canvas).toBe(week);
    expect(offeredCanvas([say('user', 'Show me'), ...open({ canvas: 'week' }), ...open({ canvas: 'plan' })], canvases)?.canvas).toBe(plan);
    // You went on.
    expect(offeredCanvas([...open({ canvas: 'week' }), say('user', 'Thanks')], canvases)).toBeNull();
  });

  it('is also one a reply names, unless its name is an ordinary word', () => {
    expect(offeredCanvas([say('assistant', 'Your weekly overview has the new ride.')], canvases)?.canvas).toBe(week);
    expect(offeredCanvas([say('assistant', 'The plan is set.')], canvases)).toBeNull();
    expect(offeredCanvas([say('assistant', 'Weekly overviews differ')], canvases)).toBeNull();
  });

  it('is none for a call that failed, for another tool, or for a canvas this device doesn’t have', () => {
    expect(openedCanvases([...open({ canvas: 'week' }, true), ...open({ canvas: 'week' }, false, 'mcp__other__open_canvas'), ...open({})])).toEqual([]);
    expect(offeredCanvas(open({ canvas: 'week', project: 'Taxes' }), canvases)).toBeNull();
    expect(offeredCanvas(open({ canvas: 'gone' }), canvases)).toBeNull();
    expect(offeredCanvas(open({ canvas: 'week' }), [])).toBeNull();
  });
});
