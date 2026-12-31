import { describe, expect, it } from 'vitest';
import { VISUAL_TOOL, type TranscriptMessage } from '@seshboard/protocol/client';
import { latestVisual, MAX_ANSWER_TEXT, sessionAnswer } from './cardAnswer.ts';

type Block = TranscriptMessage['blocks'][number];
let n = 0;
const message = (role: 'user' | 'assistant', blocks: unknown[], parentToolUseId: string | null = null): TranscriptMessage => ({ uuid: String(++n), role, timestamp: n, parentToolUseId, model: null, blocks: blocks as Block[] });
const says = (text: string) => ({ type: 'text', text });
const calls = (name: string, input: unknown = {}, id = `t${++n}`) => ({ type: 'tool_use', id, name, input });
const draws = (title: string, id?: string) => calls(VISUAL_TOOL, { title, widget_code: `<svg>${title}</svg>` }, id);
const chart = (title: string) => ({ kind: 'visual', code: `<svg>${title}</svg>`, title });
const text = (t: string) => ({ kind: 'text', text: t });

describe('sessionAnswer', () => {
  const report = [
    message('user', [says('Do the daily report.')]),
    message('assistant', [says('Not ready yet. Say “again” later.')]),
    message('user', [says('Again')]),
    message('assistant', [says('A time-out. I try once more.'), calls('Bash')]),
    message('assistant', [draws('steps')]),
    message('assistant', [says('### Report\n\nAll steps passed.\n\n<!-- keep: "All steps" -->')]),
  ];

  it('is the latest turn’s text and visual in order, without what it wrote between its steps or its keep line', () => {
    expect(sessionAnswer(report)).toEqual([chart('steps'), text('### Report\n\nAll steps passed.')]);
  });

  it('keeps text on both sides of a visual, and a visual drawn before another tool call', () => {
    expect(sessionAnswer([message('user', [says('Go')]), message('assistant', [says('Here is the flow.'), calls('mcp__visualize__read_me'), draws('flow'), says('Each box is a service.')])])).toEqual([text('Here is the flow.'), chart('flow'), text('Each box is a service.')]);
    expect(sessionAnswer([message('user', [says('Go')]), message('assistant', [draws('flow'), says('Now I save it.'), calls('Write'), says('Saved.')])])).toEqual([chart('flow'), text('Saved.')]);
  });

  it('finds an earlier answer by its first words, when the session went on', () => {
    const later = [...report, message('user', [says('Thanks')]), message('assistant', [says('You’re welcome.')])];
    expect(sessionAnswer(later)).toEqual([text('You’re welcome.')]);
    expect(sessionAnswer(later, '### Report  all steps')).toEqual([chart('steps'), text('### Report\n\nAll steps passed.')]);
    expect(sessionAnswer(later, 'nobody said this')).toBeNull();
  });

  it('leaves out subagents and failed visuals, and has none without text', () => {
    expect(sessionAnswer([message('user', [says('Go')]), message('assistant', [says('From a subagent')], 'task')])).toBeNull();
    const failed = [message('user', [says('Go')]), message('assistant', [draws('broken', 'v1')]), message('user', [{ type: 'tool_result', toolUseId: 'v1', isError: true, text: 'no' }]), message('assistant', [says('Done.')])];
    expect(sessionAnswer(failed)).toEqual([text('Done.')]);
    expect(latestVisual(failed)).toBeNull();
    expect(latestVisual(report)).toEqual(chart('steps'));
  });

  it('cuts a very long answer, and says so', () => {
    const part = sessionAnswer([message('user', [says('Go')]), message('assistant', [says('x'.repeat(MAX_ANSWER_TEXT + 10))])])![0];
    expect(part?.kind === 'text' && part.text.endsWith('…\n\nThe answer goes on in its session.')).toBe(true);
  });
});
