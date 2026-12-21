import { describe, expect, it } from 'vitest';
import { choicesInOrder, readAskUser } from './companionQuestion.ts';
import { contract } from './contract.ts';

describe('readAskUser', () => {
  const ask = { question: 'Push?', choices: ['Yes'] };
  it('accepts old questions and trims optional context', () => {
    expect(readAskUser(ask)).toEqual({ ...ask, job: null });
    expect(readAskUser({ ...ask, context: '  Tests passed.  ' })).toMatchObject({ context: 'Tests passed.' });
    expect(readAskUser({ ...ask, context: '   ' })).not.toHaveProperty('context');
  });

  it('checks the context limit after trimming', () => {
    const context = 'a'.repeat(160);
    expect(readAskUser({ ...ask, context: ` ${context} ` })).toMatchObject({ context });
    expect(readAskUser({ ...ask, context: `${context}!` })).toMatchObject({ error: expect.stringMatching(/context.*160/) });
  });
});

describe('companions.relay', () => {
  const params = contract.requests['companions.relay'].params;
  const reply = { id: 'nova', sessionId: 'job', text: 'Please stop.' };
  it('queues by default and preserves an explicit delivery mode', () => {
    expect(params.parse(reply).mode).toBe('queue');
    for (const mode of ['now', 'steer']) expect(params.parse({ ...reply, mode }).mode).toBe(mode);
    expect(params.safeParse({ ...reply, mode: 'other' }).success).toBe(false);
  });

  it('takes a line for each choice and the one it recommends, by their places', () => {
    expect(readAskUser({ question: 'Which plan?', choices: ['Short', '', 'Long'], details: ['Two  weeks', 'x'], recommended: 2 })).toEqual({ question: 'Which plan?', choices: ['Short', 'Long'], job: null, details: ['Two weeks', ''], recommended: 1 });
    expect(readAskUser({ question: 'Which plan?', choices: ['Short'], recommended: 3 })).toMatchObject({ error: expect.stringMatching(/recommended/) });
    expect(readAskUser({ question: 'Which plan?', choices: ['Short'], details: ['x'.repeat(101)] })).toMatchObject({ error: expect.stringMatching(/100/) });
    expect(choicesInOrder({ choices: ['Short', 'Long'], recommended: 1 })).toEqual(['Long', 'Short']);
  });
});
