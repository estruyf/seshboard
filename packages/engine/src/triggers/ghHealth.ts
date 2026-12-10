import type { TriggerGhHealth } from '@seshboard/protocol';
import { failureOf } from '../git/github.ts';
import { json, type GhRun } from './sources/gh.ts';

/** An answer is kept this long, so opening the view again and again never asks gh again. */
export const GH_HEALTH_KEEP_MS = 3 * 60_000;
/** `fresh` (Check again) still waits this long after the last ask. */
export const GH_HEALTH_FRESH_MS = 15_000;

type RateLimit = NonNullable<TriggerGhHealth['rateLimit']>;

/** The tighter of the core and GraphQL limits, which is what triggers use; null when gh's answer doesn't read. */
export function tightestLimit(stdout: string): RateLimit | null {
  const resources = (json(stdout) as { resources?: Record<string, { limit?: unknown; remaining?: unknown; reset?: unknown } | undefined> } | null)?.resources;
  const found: RateLimit[] = [];
  for (const name of ['core', 'graphql']) {
    const r = resources?.[name];
    if (typeof r?.limit === 'number' && typeof r.remaining === 'number' && typeof r.reset === 'number' && r.limit > 0) found.push({ limit: r.limit, remaining: r.remaining, resetsAt: r.reset * 1000 });
  }
  return found.sort((a, b) => a.remaining / a.limit - b.remaining / b.limit)[0] ?? null;
}

/** Asks gh who it is and what is left of its limit (`gh api rate_limit` doesn't count against it). */
export async function readGhHealth(gh: GhRun, cwd: string, now: number): Promise<TriggerGhHealth> {
  const user = await gh(['api', 'user', '--jq', '.login'], cwd, 15_000);
  if (user.code !== 0 || user.missing) {
    const { reason, message } = failureOf(user);
    // A rate limit on this very call is a rate limit problem, not a sign-in one: the limit call below says when it resets.
    if (reason !== 'rate-limited') return { state: reason === 'no-gh' ? 'missing' : reason === 'not-signed-in' ? 'signed-out' : reason === 'offline' ? 'offline' : 'failed', login: null, rateLimit: null, message, at: now };
  }
  const login = user.code === 0 ? user.stdout.trim() || null : null;
  const limit = await gh(['api', 'rate_limit'], cwd, 15_000);
  return { state: 'ok', login, rateLimit: limit.code === 0 ? tightestLimit(limit.stdout) : null, message: null, at: now };
}

/** Keeps gh's health for a few minutes, and asks once when several ask at the same time. */
export class GhHealthReader {
  private kept: TriggerGhHealth | null = null;
  private asking: Promise<TriggerGhHealth> | null = null;

  constructor(private readonly deps: { gh: GhRun; cwd: string; now?: () => number }) {}

  read(fresh = false): Promise<TriggerGhHealth> {
    const now = (this.deps.now ?? Date.now)();
    const age = this.kept ? now - this.kept.at : Infinity;
    if (this.kept && age < (fresh ? GH_HEALTH_FRESH_MS : GH_HEALTH_KEEP_MS)) return Promise.resolve(this.kept);
    this.asking ??= readGhHealth(this.deps.gh, this.deps.cwd, now)
      .then((health) => (this.kept = health))
      .finally(() => (this.asking = null));
    return this.asking;
  }
}
