import { describe, expect, it, vi } from 'vitest';
import type { SdkRuntime } from '../host/hostManager.ts';
import { ProviderAsker, preferredHelper, providerFallback, type ProviderAskerDeps } from './providerFallback.ts';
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
    expect(claudeCannotRun({ ...none, noBinary: false, thrown: 'spawn /x/claude EACCES' })).toBe(true);
    expect(claudeCannotRun({ ...none, noBinary: true, thrown: 'anything went wrong' })).toBe(true);
    // Words of an unrelated error are not a missing binary.
    expect(claudeCannotRun({ ...none, noBinary: false, thrown: 'EACCES: permission denied, open /work/notes.txt' })).toBe(false);
    expect(claudeCannotRun({ ...none, noBinary: false, thrown: 'The plugin "lint" is not installed' })).toBe(false);
    expect(claudeCannotRun({ ...none, noBinary: false, thrown: 'ENOENT: no such file or directory, scandir /x' })).toBe(false);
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

  it('skips the doomed start for a minute after a real failure, but not for a session that has no fallback', async () => {
    let starts = 0;
    const counting: SdkRuntime = { query: (args: never) => (starts++, (fakeSdk(signedOut) as SdkRuntime).query(args)) } as unknown as SdkRuntime;
    const { ask } = summarizer(counting, { fallback: async (id) => (id === 'copilot-session' ? 'card' : null) });
    expect(await ask.ask('p', 'copilot-session', 'i', 's')).toBe('card');
    expect(starts).toBe(1);
    expect(await ask.ask('p', 'copilot-session', 'i', 's')).toBe('card');
    expect(starts).toBe(1);
    // Claude Code's own session has no fallback: it still tries.
    expect(await ask.ask('p', 'claude-session', 'i', 's')).toBeNull();
    expect(starts).toBe(2);
  });

  it('asks the fallback once for a call, even when it had no answer and Claude Code fails again', async () => {
    const other = vi.fn(async () => null);
    const { ask } = summarizer(fakeSdk(signedOut), { fallback: other, answerMs: 1_000, startMs: 1_000 });
    expect(await ask.ask('p', 'copilot-session', 'i', 's')).toBeNull();
    expect(other).toHaveBeenCalledTimes(1);
    // Within the minute the early try runs first, and Claude Code's second failure doesn't ask again.
    expect(await ask.ask('p', 'copilot-session', 'i', 's')).toBeNull();
    expect(other).toHaveBeenCalledTimes(2);
  });

  it('does nothing without a fallback', async () => {
    expect(await summarizer(fakeSdk(signedOut)).ask.ask('p', 's1', 'i', 's')).toBeNull();
  });
});

describe('providerFallback', () => {
  const deps = (over: Partial<Parameters<typeof providerFallback>[0]> = {}) => {
    const asked: Array<{ profileId: string; model: string | null; timeoutMs: number }> = [];
    const recorded: unknown[] = [];
    const logged: string[] = [];
    const fallback = providerFallback({
      providerProfileOf: (id) => (id === 'copilot-session' ? 'work-copilot' : undefined),
      canAnswerOnce: () => true,
      cheapModel: async () => 'gpt-6-luna',
      answerOnce: async (p) => (asked.push({ profileId: p.profileId, model: p.model, timeoutMs: p.timeoutMs }), { answer: 'the card', usage: [{ model: 'gpt-6-luna', tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 } }] }),
      record: (profileId, sessionId, usage) => void recorded.push([profileId, sessionId, usage.length]),
      log: (level, message) => void logged.push(`${level}: ${message}`),
      // A still clock, so the time left for the question is exact (a tick on a real one made it 4999).
      now: () => 0,
      ...over,
    });
    return { fallback, asked, recorded, logged };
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
  it('uses the default model when the model list hangs or fails, and remembers that only for a minute', async () => {
    let calls = 0;
    let skew = 0;
    const hang = deps({ now: () => Date.now() + skew, modelMs: 20, cheapModel: () => (calls++, new Promise<string | null>(() => {})) });
    expect(await hang.fallback('copilot-session', 'in', 'sys', 5_000)).toBe('the card');
    expect(hang.asked[0]!.model).toBeNull();
    // The wait is part of the helper's time.
    expect(hang.asked[0]!.timeoutMs).toBeLessThan(5_000);
    // A burst during an outage doesn't start a lookup each.
    await hang.fallback('copilot-session', 'in', 'sys', 5_000);
    expect(calls).toBe(1);
    skew = 61_000;
    await hang.fallback('copilot-session', 'in', 'sys', 5_000);
    expect(calls).toBe(2);
    const reject = deps({ cheapModel: async () => { throw new Error('runtime gone'); } });
    expect(await reject.fallback('copilot-session', 'in', 'sys', 5_000)).toBe('the card');
    expect(reject.asked[0]!.model).toBeNull();
  });

  it('asks again after a minute when the lookup failed or found nothing, not after five', async () => {
    let at = 0;
    const answers: Array<string | null | Error> = [new Error('runtime not ready'), null, 'gpt-6-luna'];
    const { fallback, asked } = deps({ now: () => at, cheapModel: async () => { const a = answers.shift()!; if (a instanceof Error) throw a; return a; } });
    await fallback('copilot-session', 'in', 'sys', 5_000);
    at += 61_000;
    await fallback('copilot-session', 'in', 'sys', 5_000);
    at += 61_000;
    await fallback('copilot-session', 'in', 'sys', 5_000);
    expect(asked.map((a) => a.model)).toEqual([null, null, 'gpt-6-luna']);
    at += 4 * 60_000;
    await fallback('copilot-session', 'in', 'sys', 5_000);
    expect(answers).toEqual([]);
    expect(asked.at(-1)!.model).toBe('gpt-6-luna');
  });

  it('remembers a profile’s cheapest model for a few minutes', async () => {
    let calls = 0;
    let at = 0;
    const { fallback } = deps({ now: () => at, cheapModel: async () => (calls++, 'gpt-6-luna') });
    await fallback('copilot-session', 'in', 'sys', 5_000);
    await fallback('copilot-session', 'in', 'sys', 5_000);
    expect(calls).toBe(1);
    at = 6 * 60_000;
    await fallback('copilot-session', 'in', 'sys', 5_000);
    expect(calls).toBe(2);
  });

  it('runs two at once and skips the rest', async () => {
    const release: Array<() => void> = [];
    const { fallback, asked } = deps({ answerOnce: (p) => new Promise((resolve) => release.push(() => resolve({ answer: 'late', usage: [] }))) });
    const first = fallback('copilot-session', 'a', 's', 5_000);
    const second = fallback('copilot-session', 'b', 's', 5_000);
    await new Promise((r) => setTimeout(r, 10));
    expect(await fallback('copilot-session', 'c', 's', 5_000)).toBeNull();
    release.forEach((r) => r());
    expect(await Promise.all([first, second])).toEqual(['late', 'late']);
    expect(asked).toEqual([]);
    // Room again.
    const again = fallback('copilot-session', 'd', 's', 5_000);
    await new Promise((r) => setTimeout(r, 10));
    release.at(-1)!();
    expect(await again).toBe('late');
  });

  it('says why a fallback gave no answer', async () => {
    const { fallback, logged } = deps({ answerOnce: async () => ({ answer: null, error: 'Copilot took too long to answer', usage: [] }) });
    expect(await fallback('copilot-session', 'in', 'sys', 5_000)).toBeNull();
    expect(logged.some((l) => l.includes('Copilot took too long to answer'))).toBe(true);
  });
});

describe('the helper model (Summarizer.preferred)', () => {
  const tokens = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 };
  const setup = (over: { answer?: string | null; error?: string; canAnswer?: boolean; choice?: { profileId: string; model: string } | null } = {}) => {
    const asked: Array<{ profileId: string; model: string | null; system: string; prompt: string }> = [];
    const logged: string[] = [];
    const asker = new ProviderAsker({
      canAnswerOnce: () => over.canAnswer ?? true,
      cheapModel: async () => 'cheap',
      answerOnce: async (p) => (asked.push({ profileId: p.profileId, model: p.model, system: p.system, prompt: p.prompt }), { answer: over.answer === undefined ? 'picked answer' : over.answer, ...(over.error ? { error: over.error } : {}), usage: [{ model: 'gpt-6-luna', tokens }] }),
      log: (level, message) => void logged.push(`${level}: ${message}`),
    });
    const choice = over.choice === undefined ? { profileId: 'copilot', model: 'gpt-6-luna' } : over.choice;
    return { asked, logged, asker, preferred: preferredHelper({ asker, choice: () => choice }) };
  };
  const haiku = [{ type: 'system', subtype: 'init' }, { type: 'result', subtype: 'success', is_error: false, result: 'haiku answer', modelUsage: { 'claude-haiku-4-5': { inputTokens: 1, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } }];

  it('asks the picked profile and model with the same prompt and system, records its tokens on that profile, and never starts Haiku', async () => {
    const { asked, preferred } = setup();
    let starts = 0;
    const counting: SdkRuntime = { query: () => (starts++, (fakeSdk(haiku) as SdkRuntime).query({} as never)) } as unknown as SdkRuntime;
    const { ask, record } = summarizer(counting, { preferred });
    expect(await ask.ask('claude-profile', 's1', 'the input', 'the system')).toBe('picked answer');
    expect(asked).toEqual([{ profileId: 'copilot', model: 'gpt-6-luna', system: 'the system', prompt: 'the input' }]);
    expect(record).toHaveBeenCalledWith('copilot', expect.objectContaining({ model: 'gpt-6-luna', sessionId: 's1', tokens }));
    expect(starts).toBe(0);
  });

  it('asks Haiku when the picked model fails, and says so at debug', async () => {
    const { preferred } = setup({ answer: null, error: 'not signed in' });
    const { ask, log } = summarizer(fakeSdk(haiku), { preferred });
    expect(await ask.ask('p', 's1', 'i', 's')).toBe('haiku answer');
    expect(log).toHaveBeenCalledWith('debug', expect.stringContaining('Haiku asks instead'));
  });

  it('asks Haiku when none is picked or the profile cannot answer one question', async () => {
    for (const over of [{ choice: null }, { canAnswer: false }]) {
      const { asked, preferred } = setup(over);
      expect(await summarizer(fakeSdk(haiku), { preferred }).ask.ask('p', 's1', 'i', 's')).toBe('haiku answer');
      expect(asked).toEqual([]);
    }
  });

  it('passes the caller\'s validator down, and gives the picked model only the start and answer time', async () => {
    const seen: Array<{ timeoutMs: number; accept?: (text: string) => boolean }> = [];
    const preferred: SummarizerOptions['preferred'] = async (_s, _i, _y, timeoutMs, accept) => (seen.push({ timeoutMs, accept }), null);
    await summarizer(fakeSdk(haiku), { preferred, startMs: 1_000, answerMs: 2_000 }).ask.ask('p', 's1', 'i', 's', (t) => t.startsWith('{'));
    expect(seen[0]!.timeoutMs).toBe(3_000);
    expect(seen[0]!.accept!('{"a":1}')).toBe(true);
    expect(seen[0]!.accept!('prose')).toBe(false);
  });

  it('asks Haiku for an answer the validator refuses, still records the picked model\'s tokens, and rests it for a minute', async () => {
    let at = 0;
    const { asked, asker } = setup({ answer: 'not json' });
    const preferred = preferredHelper({ asker, choice: () => ({ profileId: 'copilot', model: 'gpt-6-luna' }), now: () => at });
    const { ask, record } = summarizer(fakeSdk(haiku), { preferred });
    const json = (t: string) => t.startsWith('{');
    expect(await ask.ask('p', 's1', 'i', 's', json)).toBe('haiku answer');
    expect(record).toHaveBeenCalledWith('copilot', expect.objectContaining({ model: 'gpt-6-luna' }));
    // Resting: Haiku asks directly, the provider is not asked again.
    at = 30_000;
    expect(await ask.ask('p', 's2', 'i', 's', json)).toBe('haiku answer');
    expect(asked).toHaveLength(1);
    // After the minute it is tried again.
    at = 61_000;
    await ask.ask('p', 's3', 'i', 's', json);
    expect(asked).toHaveLength(2);
  });

  it('rests the picked model after a failed call too, but not when it was only skipped', async () => {
    let at = 0;
    const failing = setup({ answer: null, error: 'not signed in' });
    const preferred = preferredHelper({ asker: failing.asker, choice: () => ({ profileId: 'copilot', model: 'gpt-6-luna' }), now: () => at });
    await preferred('a', 'i', 's', 5_000);
    expect(await preferred('b', 'i', 's', 5_000)).toBeNull();
    expect(failing.asked).toHaveLength(1);
    at = 61_000;
    await preferred('c', 'i', 's', 5_000);
    expect(failing.asked).toHaveLength(2);
  });

  it('does not rest the picked model when a short budget (Auto model) ran out, so a longer call still asks it', async () => {
    let at = 0;
    const budgets: number[] = [];
    const asker = new ProviderAsker({
      canAnswerOnce: () => true,
      cheapModel: async () => 'cheap',
      answerOnce: async (p) => {
        budgets.push(p.timeoutMs);
        if (budgets.length > 1) return { answer: 'ok', usage: [] };
        at += 5_000;
        return { answer: null, error: 'Copilot took too long to answer', usage: [] };
      },
      log: () => {},
    });
    const preferred = preferredHelper({ asker, choice: () => ({ profileId: 'copilot', model: 'm' }), now: () => at });
    expect(await preferred('auto-model', 'i', 's', 5_000)).toMatchObject({ answer: null });
    expect(await preferred('catch-up', 'i', 's', 16_000)).toMatchObject({ answer: 'ok' });
    expect(budgets).toHaveLength(2);
  });

  it('skips the model list when little budget is left, and remembers a list that failed', async () => {
    const lists: string[] = [];
    const asked: Array<string | null> = [];
    const asker = new ProviderAsker({
      canAnswerOnce: () => true,
      cheapModel: async () => 'cheap',
      answerOnce: async (p) => (asked.push(p.model), { answer: 'ok', usage: [] }),
      models: async (id) => (lists.push(id), Promise.reject(new Error('runtime gone'))),
      log: () => {},
    });
    const preferred = preferredHelper({ asker, choice: () => ({ profileId: 'copilot', model: 'm' }) });
    await preferred('a', 'i', 's', 1_000);
    expect(lists).toEqual([]);
    await preferred('b', 'i', 's', 5_000);
    await preferred('c', 'i', 's', 5_000);
    expect(lists).toEqual(['copilot']);
    expect(asked).toEqual(['m', 'm', 'm']);
  });

  it('does not ask for a saved model the profile no longer has, and asks when the list cannot be read', async () => {
    const asked: Array<string | null> = [];
    const asker = (models: ProviderAskerDeps['models']) =>
      new ProviderAsker({ canAnswerOnce: () => true, cheapModel: async () => 'cheap', answerOnce: async (p) => (asked.push(p.model), { answer: 'ok', usage: [] }), models, log: () => {} });
    const gone = preferredHelper({ asker: asker(async () => ['gpt-6-luna']), choice: () => ({ profileId: 'copilot', model: 'old-model' }) });
    expect(await gone('a', 'i', 's', 5_000)).toBeNull();
    expect(asked).toEqual([]);
    const there = preferredHelper({ asker: asker(async () => ['gpt-6-luna']), choice: () => ({ profileId: 'copilot', model: 'gpt-6-luna' }) });
    expect(await there('a', 'i', 's', 5_000)).toMatchObject({ answer: 'ok' });
    const unknown = preferredHelper({ asker: asker(async () => { throw new Error('runtime gone'); }), choice: () => ({ profileId: 'copilot', model: 'old-model' }) });
    expect(await unknown('a', 'i', 's', 5_000)).toMatchObject({ answer: 'ok' });
  });

  it('shares the two-at-once limit with the fallback', async () => {
    const release: Array<() => void> = [];
    const asker = new ProviderAsker({ canAnswerOnce: () => true, cheapModel: async () => 'cheap', answerOnce: () => new Promise((resolve) => release.push(() => resolve({ answer: 'late', usage: [] }))), log: () => {} });
    const preferred = preferredHelper({ asker, choice: () => ({ profileId: 'copilot', model: 'm' }) });
    const fallback = providerFallback({ providerProfileOf: () => 'copilot', canAnswerOnce: () => true, cheapModel: async () => 'cheap', answerOnce: async () => ({ answer: 'x', usage: [] }), record: () => {}, log: () => {}, asker });
    const first = preferred('a', 'i', 's', 5_000);
    const second = fallback('b', 'i', 's', 5_000);
    await new Promise((r) => setTimeout(r, 10));
    expect(await preferred('c', 'i', 's', 5_000)).toBeNull();
    expect(await fallback('d', 'i', 's', 5_000)).toBeNull();
    release.forEach((r) => r());
    await Promise.all([first, second]);
  });
});
