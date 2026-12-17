import type { HelperModel, LogLevel } from '@seshboard/protocol';
import type { AskResult, AskUsage } from '../host/sideQuestions.ts';
import type { SummarizerOptions } from './summary.ts';

export interface ProviderAskerDeps {
  /** Whether the provider's driver answers one question with no tools (`ProviderDriver.answerOnce`). */
  canAnswerOnce(profileId: string): boolean;
  /** The cheapest model the profile's account has; null when it can't tell (its default then). */
  cheapModel(profileId: string): Promise<string | null>;
  answerOnce(params: { profileId: string; model: string | null; system: string; prompt: string; timeoutMs: number }): Promise<AskResult>;
  /** The model ids the profile's account offers; a picked model that is not among them is not asked. Left out: no check. */
  models?(profileId: string): Promise<string[]>;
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
/** The least budget left for which the model list is still waited for. */
const MIN_LIST_BUDGET_MS = 1_500;
/** Questions that run at once, across every helper that asks a provider: a burst of turns ending can't start a runtime each. */
const MAX_AT_ONCE = 2;

/**
 * The one door the helpers (catch-up summaries, "why", commit messages, the day in short, Auto model) use to ask
 * another agent's profile a question: `ProviderHosts.answerOnce`, behind a limit of two at once and a remembered
 * cheapest model. One instance is shared, so the limit and the model are too.
 */
export class ProviderAsker {
  private readonly models = new Map<string, { model: string | null; until: number }>();
  private readonly lists = new Map<string, { ids: string[] | null; until: number }>();
  private running = 0;
  private readonly now: () => number;

  constructor(private readonly deps: ProviderAskerDeps) {
    this.now = deps.now ?? Date.now;
  }

  canAnswer(profileId: string): boolean {
    return this.deps.canAnswerOnce(profileId);
  }

  /** The cheapest model, remembered a few minutes. One that hangs, fails or isn't found is null (the default model), remembered for a minute only. */
  private async cheapest(profileId: string): Promise<string | null> {
    const known = this.models.get(profileId);
    if (known && known.until > this.now()) return known.model;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const model = await Promise.race([this.deps.cheapModel(profileId), new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('timed out')), this.deps.modelMs ?? MODEL_MS)))]);
      this.models.set(profileId, { model, until: this.now() + (model ? MODEL_TTL_MS : MISS_TTL_MS) });
      return model;
    } catch (error) {
      this.deps.log('debug', `The cheapest model of ${profileId} isn't known (${(error as Error).message}): its default model is used`);
      this.models.set(profileId, { model: null, until: this.now() + MISS_TTL_MS });
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The model ids of a profile, remembered a few minutes; null when they can't be read in time (then nothing is ruled
   * out), remembered for a minute. It waits only out of `budgetMs`, keeping a second for the question: with less than
   * 1.5 s left it isn't asked at all.
   */
  private async listed(profileId: string, budgetMs: number): Promise<string[] | null> {
    if (!this.deps.models) return null;
    const known = this.lists.get(profileId);
    if (known && known.until > this.now()) return known.ids;
    if (budgetMs < MIN_LIST_BUDGET_MS) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const ids = await Promise.race([this.deps.models(profileId), new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('timed out')), Math.min(this.deps.modelMs ?? MODEL_MS, budgetMs - 1_000))))]);
      this.lists.set(profileId, { ids, until: this.now() + MODEL_TTL_MS });
      return ids;
    } catch {
      this.lists.set(profileId, { ids: null, until: this.now() + MISS_TTL_MS });
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * One question on a profile. `model` left out: its cheapest. Null when it wasn't asked (the limit is reached, or the
   * provider can't answer); else what the provider said, with its tokens. Never throws on the provider's own failures.
   */
  async ask(params: { profileId: string; model?: string; sessionId: string; system: string; input: string; timeoutMs: number }): Promise<{ answer: string | null; usage: AskUsage[] } | null> {
    if (!this.canAnswer(params.profileId)) return null;
    if (this.running >= MAX_AT_ONCE) {
      this.deps.log('debug', `A question for ${params.profileId} (${params.sessionId}): ${MAX_AT_ONCE} others are running, skipped`);
      return null;
    }
    this.running++;
    try {
      const started = this.now();
      // A saved choice whose model the account no longer has: nothing is asked, and the caller's own model runs.
      const ids = params.model ? await this.listed(params.profileId, params.timeoutMs) : null;
      if (params.model && ids && !ids.includes(params.model)) {
        this.deps.log('debug', `A question for ${params.profileId} (${params.sessionId}): ${params.model} is not among its models, skipped`);
        return null;
      }
      const model = params.model ?? (await this.cheapest(params.profileId));
      // Finding the model is part of the time the helper has.
      const result = await this.deps.answerOnce({ profileId: params.profileId, model, system: params.system, prompt: params.input, timeoutMs: Math.max(1_000, params.timeoutMs - (this.now() - started)) });
      if (result.answer === null && result.error) this.deps.log('debug', `A question for ${params.profileId} (${params.sessionId}) failed: ${result.error}`);
      return { answer: result.answer, usage: result.usage };
    } catch (error) {
      this.deps.log('debug', `A question for ${params.profileId} (${params.sessionId}) failed: ${(error as Error).message}`);
      return { answer: null, usage: [] };
    } finally {
      this.running--;
    }
  }
}

export interface ProviderFallbackDeps extends ProviderAskerDeps {
  /** The provider profile a session belongs to; undefined for Claude Code's sessions. */
  providerProfileOf(sessionId: string): string | undefined;
  /** Keeps the call's tokens for Usage, on the provider profile's scope. */
  record(profileId: string, sessionId: string, usage: readonly AskUsage[]): void;
  /** Shared with the other helpers' provider calls; made from the other deps when left out. */
  asker?: ProviderAsker;
}

/**
 * `Summarizer.fallback`: a provider session's own agent writes the helper's answer when Claude Code can't run, on that
 * session's provider profile with its cheapest model, through the same one-question helper as Fit with AI. Claude Code's
 * own sessions, and a provider whose driver can't turn its tools off, have none (null).
 */
export function providerFallback(deps: ProviderFallbackDeps): NonNullable<SummarizerOptions['fallback']> {
  const asker = deps.asker ?? new ProviderAsker(deps);
  return async (sessionId, input, system, timeoutMs) => {
    const profileId = deps.providerProfileOf(sessionId);
    if (!profileId) return null;
    const result = await asker.ask({ profileId, sessionId, system, input, timeoutMs });
    if (!result) return null;
    if (result.usage.length) deps.record(profileId, sessionId, result.usage);
    return result.answer;
  };
}

/** What a picked provider model answered: the profile it ran on, its answer (null: none, or one the caller can't use) and the tokens it used. */
export interface PreferredAnswer {
  profileId: string;
  answer: string | null;
  usage: AskUsage[];
}

export interface PreferredHelperDeps {
  asker: ProviderAsker;
  /** Settings › Conversation › Helper model: the profile and model to ask in place of Claude Haiku, or null. */
  choice(): HelperModel | null;
  /** For tests. */
  now?: () => number;
}

/** A budget shorter than this (Auto model's) is too short for a cold start: running out of it doesn't rest the picked model. */
const SHORT_BUDGET_MS = 10_000;

/** How long Haiku asks directly after the picked model failed, timed out or gave an unusable answer. */
export const PREFERRED_COOLDOWN_MS = 60_000;

/**
 * `Summarizer.preferred` and `ModelRouter.preferred`: the profile and model picked in Settings answer in place of Haiku.
 * Null (Haiku asks) when none is picked, it wasn't asked (the profile can't answer one question, the model is gone, the
 * limit is reached) or it is cooling down after a failure. A failed call, or an answer `accept` refuses, comes back with
 * no answer (its tokens are still the caller's to record) and starts the cooldown for that profile and model, except a
 * call that ran out of a short budget (Auto model's 5 s): a slow start isn't a broken model, and a longer call may still use it.
 */
export function preferredHelper(deps: PreferredHelperDeps): (sessionId: string, input: string, system: string, timeoutMs: number, accept?: (text: string) => boolean) => Promise<PreferredAnswer | null> {
  const now = deps.now ?? Date.now;
  const coolUntil = new Map<string, number>();
  return async (sessionId, input, system, timeoutMs, accept) => {
    const choice = deps.choice();
    if (!choice) return null;
    const key = `${choice.profileId}\0${choice.model}`;
    if ((coolUntil.get(key) ?? 0) > now()) return null;
    const started = now();
    const result = await deps.asker.ask({ profileId: choice.profileId, model: choice.model, sessionId, system, input, timeoutMs });
    if (!result) return null;
    if (result.answer !== null && (!accept || accept(result.answer))) return { profileId: choice.profileId, ...result };
    const ranOut = result.answer === null && timeoutMs < SHORT_BUDGET_MS && now() - started >= timeoutMs;
    if (!ranOut) coolUntil.set(key, now() + PREFERRED_COOLDOWN_MS);
    return { profileId: choice.profileId, answer: null, usage: result.usage };
  };
}
