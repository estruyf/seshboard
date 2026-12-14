import type { LogLevel } from '@seshboard/protocol';
import type { AskResult, AskUsage } from '../host/sideQuestions.ts';
import type { SummarizerOptions } from './summary.ts';

export interface ProviderFallbackDeps {
  /** The provider profile a session belongs to; undefined for Claude Code's sessions. */
  providerProfileOf(sessionId: string): string | undefined;
  /** Whether the provider's driver answers one question with no tools (`ProviderDriver.answerOnce`). */
  canAnswerOnce(profileId: string): boolean;
  /** The cheapest model the profile's account has; null when it can't tell (its default then). */
  cheapModel(profileId: string): Promise<string | null>;
  answerOnce(params: { profileId: string; model: string | null; system: string; prompt: string; timeoutMs: number }): Promise<AskResult>;
  /** Keeps the call's tokens for Usage, on the provider profile's scope. */
  record(profileId: string, sessionId: string, usage: readonly AskUsage[]): void;
  log(level: LogLevel, message: string): void;
  /** For tests: the clock, and how long the model list may take. */
  now?: () => number;
  modelMs?: number;
}

/** How long the model list may take before the profile's default model is used. */
const MODEL_MS = 5_000;
/** How long a profile's cheapest model is remembered. */
const MODEL_TTL_MS = 5 * 60_000;
/** How long a lookup that failed, hung or found nothing is remembered (the default model meanwhile), so calls don't each wait for another one. */
const MISS_TTL_MS = 60_000;
/** Fallbacks that run at once, across the summaries, the "why"s and the commit messages: a burst of turns ending can't start a Copilot runtime each. */
const MAX_AT_ONCE = 2;

/**
 * `Summarizer.fallback`: a provider session's own agent writes the helper's answer when Claude Code can't run, on that
 * session's provider profile with its cheapest model, through the same one-question helper as Fit with AI. Claude Code's
 * own sessions, and a provider whose driver can't turn its tools off, have none (null). One instance is shared by every
 * helper, so the limit and the remembered model are too.
 */
export function providerFallback(deps: ProviderFallbackDeps): NonNullable<SummarizerOptions['fallback']> {
  const now = deps.now ?? Date.now;
  const models = new Map<string, { model: string | null; until: number }>();
  let running = 0;

  /** The cheapest model, remembered a few minutes. One that hangs, fails or isn't found is null (the default model), remembered for a minute only. */
  const modelOf = async (profileId: string): Promise<string | null> => {
    const known = models.get(profileId);
    if (known && known.until > now()) return known.model;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const model = await Promise.race([deps.cheapModel(profileId), new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('timed out')), deps.modelMs ?? MODEL_MS)))]);
      models.set(profileId, { model, until: now() + (model ? MODEL_TTL_MS : MISS_TTL_MS) });
      return model;
    } catch (error) {
      deps.log('debug', `The cheapest model of ${profileId} isn't known (${(error as Error).message}): its default model is used`);
      models.set(profileId, { model: null, until: now() + MISS_TTL_MS });
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  return async (sessionId, input, system, timeoutMs) => {
    const profileId = deps.providerProfileOf(sessionId);
    if (!profileId || !deps.canAnswerOnce(profileId)) return null;
    if (running >= MAX_AT_ONCE) {
      deps.log('debug', `Catch-up fallback for ${sessionId}: ${MAX_AT_ONCE} others are running, skipped`);
      return null;
    }
    running++;
    try {
      const started = now();
      const model = await modelOf(profileId);
      // Finding the model is part of the time the helper has.
      const result = await deps.answerOnce({ profileId, model, system, prompt: input, timeoutMs: Math.max(1_000, timeoutMs - (now() - started)) });
      if (result.usage.length) deps.record(profileId, sessionId, result.usage);
      if (result.answer === null && result.error) deps.log('debug', `Catch-up fallback for ${sessionId} on ${profileId} failed: ${result.error}`);
      return result.answer;
    } finally {
      running--;
    }
  };
}
