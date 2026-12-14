import { describe, expect, it, vi } from 'vitest';
import type { SdkRuntime } from '../host/hostManager.ts';
import { providerFallback } from './providerFallback.ts';
import { claudeCannotRun, Summarizer, type SummarizerOptions } from './summary.ts';

/** A Claude Code runtime that yields `events`, or throws `thrown` when started. */
function fakeSdk(events: unknown[], thrown?: string): SdkRuntime {
  return {
    query: () => {
      const iterator = (async function* () {
        if (thrown) throw new Error(thrown);
        for (const event of events) yield event;
      })();
      return Object.assign(iterator, { close: () => {} });
    },
  } as unknown as SdkRuntime;
}

const signedOut = [
  { type: 'system', subtype: 'init' },
  { type: 'assistant', error: 'authentication_failed', message: { content: [] } },
  { type: 'result', subtype: 'success', is_error: true, result: 'Invalid API key · Please run /login' },
];

function summarizer(sdk: SdkRuntime, extra: Partial<SummarizerOptions> = {}) {
  const log = vi.fn();
  const record = vi.fn();
  const ask = new Summarizer({ sdk: async () => sdk, env: async () => ({}), claudePath: async () => '/usr/bin/claude', ephemeral: { add() {}, delete() {} }, record, log, ...extra });
  return { ask, log, record };
}

describe('claudeCannotRun', () => {
  it('is true for a missing binary and for a login that does not work, and for nothing else', () => {
    const none = { thrown: null, code: null, text: null };
    expect(claudeCannotRun({ ...none, noBinary: false, code: 'authentication_failed' })).toBe(true);
    expect(claudeCannotRun({ ...none, noBinary: false, text: 'OAuth token has expired · Please run /login' })).toBe(true);
    expect(claudeCannotRun({ ...none, noBinary: false, thrown: 'Failed to spawn Claude Code: spawn /x/claude ENOENT' })).toBe(true);
    expect(claudeCannotRun({ ...none, noBinary: true, thrown: 'anything went wrong' })).toBe(true);
    // A rate limit, an overload, a crash with a binary that exists, and a call that went fine.
    expect(claudeCannotRun({ ...none, noBinary: false, code: 'rate_limit', text: 'You hit your limit' })).toBe(false);
    expect(claudeCannotRun({ ...none, noBinary: false, thrown: 'Claude Code process exited with code 1' })).toBe(false);
    expect(claudeCannotRun({ ...none, noBinary: false })).toBe(false);
  });
});

describe('Summarizer with a fallback', () => {
  const fallback = () => vi.fn(async () => '{"did":["Copilot wrote it"]}');

  it('asks the session’s own agent when Claude Code is signed out', async () => {
    const other = fallback();
    const { ask } = summarizer(fakeSdk(signedOut), { fallback: other, answerMs: 1_000, startMs: 1_000 });
    expect(await ask.ask('claude-profile', 's1', 'input', 'system')).toBe('{"did":["Copilot wrote it"]}');
    expect(other).toHaveBeenCalledWith('s1', 'input', 'system', expect.any(Number));
  });

  it('asks it when `claude` cannot be started', async () => {
    const other = fallback();
    const { ask } = summarizer(fakeSdk([], 'Failed to spawn Claude Code process: spawn /x/claude ENOENT'), { fallback: other });
    expect(await ask.ask('p', 's1', 'input', 'system')).not.toBeNull();
    expect(other).toHaveBeenCalledOnce();
  });

  it('does not, for a rate limit, a timeout, a bad answer or an answer that came', async () => {
    const other = fallback();
    const limited = [{ type: 'assistant', error: 'rate_limit', message: { content: [] } }, { type: 'result', subtype: 'success', is_error: true, result: 'You hit your limit' }];
    expect(await summarizer(fakeSdk(limited), { fallback: other }).ask.ask('p', 's1', 'i', 's')).toBeNull();
    // Not JSON, but an answer: the reader of it decides, not this.
    const garbled = [{ type: 'result', subtype: 'success', is_error: false, result: 'not json', modelUsage: {} }];
    expect(await summarizer(fakeSdk(garbled), { fallback: other }).ask.ask('p', 's1', 'i', 's')).toBe('not json');
    // Claude Code never says init: the start clock runs out.
    const never: SdkRuntime = {
      query: () => {
        let end: (r: IteratorResult<unknown>) => void = () => {};
        const pending = new Promise<IteratorResult<unknown>>((resolve) => (end = resolve));
        return Object.assign({ [Symbol.asyncIterator]: () => ({ next: () => pending }) }, { close: () => end({ done: true, value: undefined }) });
      },
    } as unknown as SdkRuntime;
    expect(await summarizer(never, { fallback: other, startMs: 20 }).ask.ask('p', 's1', 'i', 's')).toBeNull();
    expect(other).not.toHaveBeenCalled();
  });

  it('is null, and quiet, when the fallback has none or fails too', async () => {
    const none = summarizer(fakeSdk(signedOut), { fallback: async () => null });
    expect(await none.ask.ask('p', 's1', 'i', 's')).toBeNull();
    const broken = summarizer(fakeSdk(signedOut), { fallback: async () => { throw new Error('Copilot is signed out too'); } });
    expect(await broken.ask.ask('p', 's1', 'i', 's')).toBeNull();
  });

  it('does nothing without a fallback', async () => {
    expect(await summarizer(fakeSdk(signedOut)).ask.ask('p', 's1', 'i', 's')).toBeNull();
  });
});

describe('providerFallback', () => {
  const deps = (over: Partial<Parameters<typeof providerFallback>[0]> = {}) => {
    const asked: Array<{ profileId: string; model: string | null; timeoutMs: number }> = [];
    const recorded: unknown[] = [];
    const fallback = providerFallback({
      providerProfileOf: (id) => (id === 'copilot-session' ? 'work-copilot' : undefined),
      canAnswerOnce: () => true,
      cheapModel: async () => 'gpt-6-luna',
      answerOnce: async (p) => (asked.push({ profileId: p.profileId, model: p.model, timeoutMs: p.timeoutMs }), { answer: 'the card', usage: [{ model: 'gpt-6-luna', tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 } }] }),
      record: (profileId, sessionId, usage) => void recorded.push([profileId, sessionId, usage.length]),
      ...over,
    });
    return { fallback, asked, recorded };
  };

  it('asks the session’s provider profile with its cheapest model, and keeps the tokens on it', async () => {
    const { fallback, asked, recorded } = deps();
    expect(await fallback('copilot-session', 'in', 'sys', 5_000)).toBe('the card');
    expect(asked).toEqual([{ profileId: 'work-copilot', model: 'gpt-6-luna', timeoutMs: 5_000 }]);
    expect(recorded).toEqual([['work-copilot', 'copilot-session', 1]]);
  });

  it('has none for a Claude Code session, or a provider that cannot answer one question', async () => {
    const claude = deps();
    expect(await claude.fallback('claude-session', 'in', 'sys', 5_000)).toBeNull();
    expect(claude.asked).toEqual([]);
    const codex = deps({ canAnswerOnce: () => false });
    expect(await codex.fallback('copilot-session', 'in', 'sys', 5_000)).toBeNull();
    expect(codex.asked).toEqual([]);
  });
});
