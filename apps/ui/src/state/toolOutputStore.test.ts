import { beforeEach, describe, expect, it } from 'vitest';
import { applyToolOutput, clearToolOutputs, resetToolOutputs, useToolOutputs } from './toolOutputStore.ts';

const get = (sessionId: string, toolUseId: string) => useToolOutputs.getState().outputs.get(sessionId)?.get(toolUseId);

describe('toolOutputStore', () => {
  beforeEach(resetToolOutputs);

  it('keeps the latest output of each running tool, and drops it at its end', () => {
    applyToolOutput({ sessionId: 's', toolUseId: 't', kind: 'output', text: 'a' });
    applyToolOutput({ sessionId: 's', toolUseId: 't', kind: 'output', text: 'a\nb' });
    applyToolOutput({ sessionId: 's', toolUseId: 'm', kind: 'progress', text: 'Indexing' });
    expect(get('s', 't')).toEqual({ kind: 'output', text: 'a\nb' });
    expect(get('s', 'm')).toEqual({ kind: 'progress', text: 'Indexing' });
    applyToolOutput({ sessionId: 's', toolUseId: 't', kind: 'output', text: null });
    expect(get('s', 't')).toBeUndefined();
    applyToolOutput({ sessionId: 's', toolUseId: 'm', kind: 'output', text: null });
    expect(useToolOutputs.getState().outputs.has('s')).toBe(false);
  });

  it("drops a session's tools at once, and leaves the store alone when it has none", () => {
    applyToolOutput({ sessionId: 's', toolUseId: 't', kind: 'output', text: 'a' });
    applyToolOutput({ sessionId: 'o', toolUseId: 'u', kind: 'output', text: 'b' });
    clearToolOutputs('s');
    expect(get('s', 't')).toBeUndefined();
    expect(get('o', 'u')).toEqual({ kind: 'output', text: 'b' });
    const before = useToolOutputs.getState().outputs;
    clearToolOutputs('none');
    applyToolOutput({ sessionId: 'o', toolUseId: 'gone', kind: 'output', text: null });
    expect(useToolOutputs.getState().outputs).toBe(before);
  });
});
