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
}

/**
 * `Summarizer.fallback`: a provider session's own agent writes the helper's answer when Claude Code can't run, on that
 * session's provider profile with its cheapest model, through the same one-question helper as Fit with AI. Claude Code's
 * own sessions, and a provider whose driver can't turn its tools off, have none (null).
 */
export function providerFallback(deps: ProviderFallbackDeps): NonNullable<SummarizerOptions['fallback']> {
  return async (sessionId, input, system, timeoutMs) => {
    const profileId = deps.providerProfileOf(sessionId);
    if (!profileId || !deps.canAnswerOnce(profileId)) return null;
    const result = await deps.answerOnce({ profileId, model: await deps.cheapModel(profileId), system, prompt: input, timeoutMs });
    if (result.usage.length) deps.record(profileId, sessionId, result.usage);
    return result.answer;
  };
}
