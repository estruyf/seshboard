import { describe, expect, it } from 'vitest';
import { DEFAULT_AUTO_MODEL, type AutoModelPrefs } from '@seshboard/protocol';
import type { SdkRuntime } from '../host/hostManager.ts';
import { clampTier, ModelRouter, ONLY_MODEL_REASON, parseRoute, ROUTE_FAILURES, stubRoute, type ModelRouterOptions, type RoutingRecord } from './router.ts';
import { ROUTING_PROMPT_MAX, routingSystemPrompt, routingUserMessage } from './routingRules.ts';

describe('parseRoute', () => {
  it('reads the model, effort and reason from strict JSON, also with text around it', () => {
    expect(parseRoute('{"model":"sonnet","effort":"low","reason":"A small, local change."}', ['haiku', 'sonnet', 'opus'])).toEqual({ model: 'sonnet', effort: 'low', reason: 'A small, local change.' });
    expect(parseRoute('Sure: {"model":" OPUS ","effort":" High ","reason":"Planning\\nacross  files."} done', ['haiku', 'sonnet', 'opus'])).toEqual({ model: 'opus', effort: 'high', reason: 'Planning across files.' });
    expect(parseRoute('{"model":"fable","effort":"high","reason":"A whole-codebase migration."}', ['haiku', 'sonnet', 'opus', 'fable'])?.model).toBe('fable');
  });

  it('starts at medium effort when Haiku leaves it out or names one Auto never sets', () => {
    expect(parseRoute('{"model":"sonnet"}', ['sonnet'])?.effort).toBe('medium');
    expect(parseRoute('{"model":"sonnet","effort":"max"}', ['sonnet'])?.effort).toBe('medium');
    expect(parseRoute('{"model":"sonnet","effort":3}', ['sonnet'])?.effort).toBe('medium');
  });

  it('clamps the model to the allowed ones', () => {
    expect(parseRoute('{"model":"opus","reason":"Big."}', ['haiku', 'sonnet'])?.model).toBe('sonnet');
    expect(parseRoute('{"model":"haiku","reason":"Quick."}', ['opus'])?.model).toBe('opus');
    // Fable is off by default: a Fable answer then goes to Opus.
    expect(parseRoute('{"model":"fable","reason":"Huge."}', ['haiku', 'sonnet', 'opus'])?.model).toBe('opus');
  });

  it('gives a plain reason when Haiku leaves it out, and keeps it short', () => {
    expect(parseRoute('{"model":"haiku"}', ['haiku'])?.reason).toBe('Picked from your prompt.');
    expect(parseRoute(`{"model":"haiku","reason":"${'x'.repeat(400)}"}`, ['haiku'])?.reason).toHaveLength(200);
  });

  it('treats anything else as unusable', () => {
    for (const text of ['', 'Sonnet', '{"model":"gpt"}', '{"model":42}', '{not json}', '[]', '{"reason":"no model"}']) expect(parseRoute(text, ['haiku', 'sonnet', 'opus'])).toBeNull();
    expect(parseRoute('{"model":"sonnet"}', [])).toBeNull();
  });
});

describe('clampTier', () => {
  it('takes the nearest allowed model, the stronger one on a tie', () => {
    expect(clampTier('sonnet', ['haiku', 'opus'])).toBe('opus');
    expect(clampTier('opus', ['haiku'])).toBe('haiku');
    expect(clampTier('haiku', ['sonnet', 'opus'])).toBe('sonnet');
    expect(clampTier('haiku', [])).toBeNull();
    expect(clampTier('fable', ['sonnet', 'opus'])).toBe('opus');
  });
});

describe('routing rules', () => {
  it('lists only the allowed models and the lean', () => {
    const prompt = routingSystemPrompt(['haiku', 'sonnet'], 'cheaper');
    expect(prompt).toContain('"model":"haiku|sonnet"');
    expect(prompt).not.toMatch(/^- opus/m);
    expect(prompt).toContain('pick the cheaper one');
    // Without Opus, images still go to the strongest allowed model.
    expect(prompt).toContain('images or screenshots needs the strongest allowed model');
  });

  it('asks for an effort, and falls back to Opus on a close call when it is allowed', () => {
    const prompt = routingSystemPrompt(['haiku', 'sonnet', 'opus'], 'balanced');
    expect(prompt).toContain('"effort":"low|medium|high"');
    expect(prompt).toContain('If you cannot tell, pick opus.');
    expect(prompt).not.toContain('needs the strongest allowed model');
    expect(prompt).not.toMatch(/^- fable/m);
    expect(routingSystemPrompt(['haiku', 'sonnet'], 'balanced')).not.toContain('pick opus');
  });

  it('keeps code edits off Haiku and lists Fable only when allowed', () => {
    expect(routingSystemPrompt(['haiku', 'sonnet', 'opus'], 'balanced')).toMatch(/^- haiku: quick answers that change no code/m);
    expect(routingSystemPrompt(['haiku', 'sonnet', 'opus', 'fable'], 'balanced')).toMatch(/^- fable: the hardest technical work/m);
  });

  it('sends the text and a note about images it cannot see', () => {
    expect(routingUserMessage('Fix it', 0)).toBe('<request>\nFix it\n</request>');
    expect(routingUserMessage('Fix it', 2)).toContain('2 attached images, not shown here');
  });

  it('sends only the start of a long prompt, and says how much is left out', () => {
    const message = routingUserMessage(`Explain this:\n${'x'.repeat(ROUTING_PROMPT_MAX + 1_500)}`, 1);
    expect(message.length).toBeLessThan(ROUTING_PROMPT_MAX + 300);
    expect(message).toContain('<request>\nExplain this:\n');
    expect(message).toContain('[The message goes on for 1,514 more characters, not shown here.]');
    expect(message).toContain('1 attached image, not shown here');
  });
});

interface Call {
  options: Record<string, unknown>;
  messages: unknown[];
}

/** A Claude Code stand-in for the routing call: answers `answer` (or never, or throws), with some tokens. */
function routerSdk(calls: Call[], answer: { text?: string; hang?: boolean; fail?: boolean; tokens?: number }): SdkRuntime {
  return {
    query: ({ prompt, options }) => {
      const call: Call = { options: options as Record<string, unknown>, messages: [] };
      calls.push(call);
      let closed: () => void = () => {};
      const closedNow = new Promise<void>((resolve) => (closed = resolve));
      return {
        async *[Symbol.asyncIterator]() {
          for await (const message of prompt) call.messages.push(message.message.content);
          yield { type: 'system', subtype: 'init' };
          if (answer.fail) throw new Error('spawn failed');
          if (answer.hang) {
            await closedNow;
            throw new Error('closed');
          }
          const tokens = answer.tokens ?? 900;
          yield {
            type: 'result',
            subtype: 'success',
            is_error: false,
            result: answer.text ?? '',
            modelUsage: { 'claude-haiku-4-5': { inputTokens: tokens, outputTokens: 30, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } },
          };
        },
        close: () => closed(),
      } as never;
    },
    startup: async () => ({}) as never,
  };
}

function routerFor(sdk: SdkRuntime, prefs: AutoModelPrefs = DEFAULT_AUTO_MODEL, extra: Partial<ModelRouterOptions> = {}) {
  const records: Array<{ profileId: string; entry: Omit<RoutingRecord, 'scope'> }> = [];
  const hidden: string[] = [];
  const router = new ModelRouter({
    sdk: async () => sdk,
    env: async (profileId) => ({ PROFILE: profileId }),
    claudePath: async () => '/bin/claude',
    ephemeral: { add: (id) => hidden.push(id), delete: () => {} },
    prefs: () => prefs,
    record: (profileId, entry) => records.push({ profileId, entry }),
    log: () => {},
    ...extra,
  });
  return { router, records, hidden };
}

describe('ModelRouter with a helper model', () => {
  const usage = [{ model: 'gpt-6-luna', tokens: { input: 400, output: 20, cacheRead: 0, cacheWrite: 0 } }];

  it('asks the picked model with the same text, records on its profile and never starts Haiku', async () => {
    const calls: Call[] = [];
    const asked: Array<{ input: string; system: string }> = [];
    const { router, records } = routerFor(routerSdk(calls, { text: '{"model":"haiku"}' }), DEFAULT_AUTO_MODEL, {
      preferred: async (_id, input, system) => (asked.push({ input, system }), { profileId: 'copilot', answer: '{"model":"opus","effort":"high","reason":"Planning."}', usage }),
    });
    const result = await router.route({ profileId: 'work', prompt: 'Plan the migration', imageCount: 1 });
    expect(result).toMatchObject({ ok: true, model: 'opus', effort: 'high', tokens: 420 });
    expect(asked).toEqual([{ input: routingUserMessage('Plan the migration', 1), system: routingSystemPrompt(DEFAULT_AUTO_MODEL.allowed, DEFAULT_AUTO_MODEL.lean) }]);
    expect(calls).toEqual([]);
    // The pick on the session's own profile (no tokens), so "by Auto" finds it; the tokens on the provider's.
    expect(records).toEqual([
      { profileId: 'work', entry: expect.objectContaining({ picked: 'opus', tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }) },
      { profileId: 'copilot', entry: expect.objectContaining({ model: 'gpt-6-luna', picked: null, tokens: usage[0]!.tokens }) },
    ]);
    expect(result.ok && result.routeId).toBe(records[0]!.entry.id);
  });

  it('gives the picked model 5 seconds and asks the helper to refuse an answer that is no pick', async () => {
    let seen: { timeoutMs: number; accept?: (text: string) => boolean } | null = null;
    const { router } = routerFor(routerSdk([], { text: '{"model":"sonnet"}' }), DEFAULT_AUTO_MODEL, { preferred: async (_id, _input, _system, timeoutMs, accept) => ((seen = { timeoutMs, accept }), null) });
    await router.route({ profileId: 'work', prompt: 'Rename it', imageCount: 0 });
    expect(seen!.timeoutMs).toBe(5_000);
    expect(seen!.accept!('{"model":"opus","reason":"Big."}')).toBe(true);
    expect(seen!.accept!('maybe sonnet?')).toBe(false);
  });

  it('keeps a good pick when a usage row cannot be recorded, and records a row per model', async () => {
    const two = [...usage, { model: 'gpt-6-mini', tokens: { input: 5, output: 1, cacheRead: 0, cacheWrite: 0 } }];
    const rows: string[] = [];
    const { router } = routerFor(routerSdk([], {}), DEFAULT_AUTO_MODEL, { preferred: async () => ({ profileId: 'copilot', answer: '{"model":"opus"}', usage: two }), record: (profileId, entry) => void rows.push(`${profileId}:${entry.model}`) });
    expect(await router.route({ profileId: 'work', prompt: 'Plan it', imageCount: 0 })).toMatchObject({ ok: true, model: 'opus' });
    expect(rows.filter((r) => r.startsWith('copilot'))).toEqual(['copilot:gpt-6-luna', 'copilot:gpt-6-mini']);
    const broken = routerFor(routerSdk([], {}), DEFAULT_AUTO_MODEL, { preferred: async () => ({ profileId: 'copilot', answer: '{"model":"opus"}', usage }), record: () => { throw new Error('no scope'); } });
    expect(await broken.router.route({ profileId: 'work', prompt: 'Plan it', imageCount: 0 })).toMatchObject({ ok: true, model: 'opus' });
  });

  it('asks Haiku when the picked model fails, gives nothing usable, or was not asked', async () => {
    for (const preferred of [
      async () => ({ profileId: 'copilot', answer: null, usage: [] }),
      async () => ({ profileId: 'copilot', answer: 'maybe sonnet?', usage }),
      async () => null,
      async () => {
        throw new Error('runtime gone');
      },
    ]) {
      const calls: Call[] = [];
      const { router } = routerFor(routerSdk(calls, { text: '{"model":"sonnet","reason":"Small."}' }), DEFAULT_AUTO_MODEL, { preferred });
      expect(await router.route({ profileId: 'work', prompt: 'Rename it', imageCount: 0 })).toMatchObject({ ok: true, model: 'sonnet' });
      expect(calls).toHaveLength(1);
    }
  });
});

describe('ModelRouter', () => {
  it('asks Haiku with only the prompt text and an image count, and no tools, settings or memory', async () => {
    const calls: Call[] = [];
    const { router, hidden } = routerFor(routerSdk(calls, { text: '{"model":"sonnet","effort":"low","reason":"A small change."}' }));
    const result = await router.route({ profileId: 'work', prompt: 'Rename the setting in General', imageCount: 3 });
    expect(result).toMatchObject({ ok: true, model: 'sonnet', effort: 'low', reason: 'A small change.', tokens: 930, estimateVsOpus: 0.5, allowed: ['haiku', 'sonnet', 'opus'] });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.messages).toEqual([routingUserMessage('Rename the setting in General', 3)]);
    expect(calls[0]!.options).toMatchObject({ model: 'haiku', tools: [], mcpServers: {}, strictMcpConfig: true, settingSources: [], maxTurns: 1, persistSession: false, env: { PROFILE: 'work' } });
    // Never the project's folder: the home folder, so no CLAUDE.md is found either.
    expect(String(calls[0]!.options.cwd)).not.toContain('work');
    expect(calls[0]!.options.sessionId).toBe(hidden[0]);
  });

  it('records the call\'s tokens on the profile it ran on, with what it picked', async () => {
    const { router, records } = routerFor(routerSdk([], { text: '{"model":"opus","reason":"Planning."}', tokens: 1_000 }));
    const result = await router.route({ profileId: 'work', prompt: 'Plan the migration', imageCount: 0 });
    expect(records).toEqual([{ profileId: 'work', entry: expect.objectContaining({ model: 'claude-haiku-4-5', picked: 'opus', tokens: { input: 1_000, output: 30, cacheRead: 0, cacheWrite: 0 } }) }]);
    expect(result.ok && result.routeId).toBe(records[0]!.entry.id);
  });

  it('picks the only allowed model in code, without asking Haiku', async () => {
    const calls: Call[] = [];
    const { router, records } = routerFor(routerSdk(calls, { text: '{"model":"opus"}' }), { ...DEFAULT_AUTO_MODEL, allowed: ['sonnet'] });
    expect(await router.route({ profileId: 'p', prompt: 'Plan the migration', imageCount: 0 })).toMatchObject({ ok: true, model: 'sonnet', effort: 'medium', reason: ONLY_MODEL_REASON('sonnet'), tokens: 0 });
    expect(calls).toEqual([]);
    expect(records).toEqual([]);
  });

  it('clamps to the allowed models', async () => {
    const { router } = routerFor(routerSdk([], { text: '{"model":"opus","reason":"Big."}' }), { ...DEFAULT_AUTO_MODEL, allowed: ['haiku', 'sonnet'] });
    expect(await router.route({ profileId: 'p', prompt: 'x', imageCount: 0 })).toMatchObject({ ok: true, model: 'sonnet' });
  });

  it('falls back when Haiku answers something unusable, and still counts its tokens', async () => {
    const { router, records } = routerFor(routerSdk([], { text: 'I think Sonnet would be good.' }));
    const result = await router.route({ profileId: 'p', prompt: 'x', imageCount: 0 });
    expect(result).toMatchObject({ ok: false, reason: ROUTE_FAILURES.unusable, tokens: 930 });
    expect(records[0]!.entry.picked).toBeNull();
  });

  it('falls back when Haiku takes too long', async () => {
    const { router, records } = routerFor(routerSdk([], { hang: true }), DEFAULT_AUTO_MODEL, { answerMs: 20 });
    const result = await router.route({ profileId: 'p', prompt: 'x', imageCount: 0 });
    expect(result).toMatchObject({ ok: false, reason: ROUTE_FAILURES.timeout, tokens: 0, routeId: null });
    expect(records).toEqual([]);
  });

  it('falls back when Claude Code fails', async () => {
    const { router } = routerFor(routerSdk([], { fail: true }));
    expect(await router.route({ profileId: 'p', prompt: 'x', imageCount: 0 })).toMatchObject({ ok: false, reason: ROUTE_FAILURES.failed });
  });

  it('never calls a model when stubbed', async () => {
    const calls: Call[] = [];
    const router = new ModelRouter({
      sdk: async () => routerSdk(calls, {}),
      env: async () => ({}),
      claudePath: async () => undefined,
      ephemeral: { add: () => {}, delete: () => {} },
      prefs: () => DEFAULT_AUTO_MODEL,
      record: () => {},
      log: () => {},
      stub: stubRoute,
    });
    expect(await router.route({ profileId: 'p', prompt: 'Plan the refactor of the parser', imageCount: 0 })).toMatchObject({ ok: true, model: 'opus' });
    expect(await router.route({ profileId: 'p', prompt: 'What does this flag do?', imageCount: 0 })).toMatchObject({ ok: true, model: 'haiku', effort: 'low' });
    // Fable is off by default, so a whole-codebase ask stays on Opus.
    expect(await router.route({ profileId: 'p', prompt: 'Migrate the whole codebase to the new API', imageCount: 0 })).toMatchObject({ ok: true, model: 'opus' });
    expect(calls).toEqual([]);
  });
});
