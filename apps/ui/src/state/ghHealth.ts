import { pausedBySeshboard, untilClock, type Trigger, type TriggerGhHealth } from '@seshboard/protocol/client';

/** Below this share of the limit, the health line says it is low. */
export const RATE_LOW_SHARE = 0.1;
/** The health is asked again this often while the Triggers view is open. */
export const GH_HEALTH_POLL_MS = 5 * 60_000;

export interface HealthLine {
  text: string;
  /** `muted` when all is well; `caution` for something to watch; `error` when gh can't do its job. */
  tone: 'muted' | 'caution' | 'error';
}

/** "gh signed in as X · rate limit fine", or what is wrong with gh. */
export function healthLine(health: TriggerGhHealth, now: number): HealthLine {
  if (health.state === 'signed-out') return { text: 'gh is signed out. Run gh auth login in a terminal.', tone: 'error' };
  if (health.state === 'missing') return { text: "GitHub CLI (gh) isn't installed", tone: 'error' };
  if (health.state === 'offline') return { text: "Can't reach GitHub right now", tone: 'caution' };
  if (health.state === 'failed') return { text: `gh didn't answer${health.message ? `: ${health.message.replace(/\.$/, '')}` : ''}`, tone: 'caution' };
  const who = health.login ? `gh signed in as ${health.login}` : 'gh signed in';
  const limit = health.rateLimit;
  // A reset that has passed means the number is old: the limit is full again.
  if (!limit || limit.resetsAt <= now) return { text: `${who} · rate limit fine`, tone: 'muted' };
  const resets = untilClock(limit.resetsAt, now);
  if (limit.remaining <= 0) return { text: `${who} · rate limit used up, resets ${resets}`, tone: 'error' };
  if (limit.remaining < limit.limit * RATE_LOW_SHARE) return { text: `${who} · rate limit low: ${limit.remaining.toLocaleString('en-US')} left, resets ${resets}`, tone: 'caution' };
  return { text: `${who} · rate limit fine`, tone: 'muted' };
}

export type GhProblem = 'signed-out' | 'missing' | 'rate-limited';

export interface GhBanner {
  problem: GhProblem;
  /** The triggers it holds back. */
  triggers: Trigger[];
  title: string;
  body: string;
  /** gh works again, by an answer newer than the failed checks: the triggers can be resumed. */
  fixed: boolean;
}

/** Why a trigger is held back by gh: paused for it (signed out, not installed), or waiting out GitHub's rate limit. */
export function ghProblemOf(trigger: Trigger, now: number): GhProblem | null {
  if (pausedBySeshboard(trigger)) {
    if (/signed out/i.test(trigger.pausedReason!)) return 'signed-out';
    if (/\(gh\) isn.t installed/i.test(trigger.pausedReason!)) return 'missing';
    return null;
  }
  return !trigger.paused && trigger.blockedUntil !== null && trigger.blockedUntil > now ? 'rate-limited' : null;
}

/** The triggers a signed-out or missing gh paused, to ask gh again when that set changes. */
export const ghPausedKey = (triggers: readonly Trigger[], now: number): string =>
  triggers
    .filter((t) => ['signed-out', 'missing'].includes(ghProblemOf(t, now) ?? ''))
    .map((t) => t.id)
    .sort()
    .join(',');

/**
 * One banner for a gh problem that holds back two or more triggers, never one per trigger. `health` says whether the
 * fix already happened (signed in again), so the body can say to resume them.
 */
export function ghBanner(triggers: readonly Trigger[], health: TriggerGhHealth | null, now: number): GhBanner | null {
  for (const problem of ['signed-out', 'missing', 'rate-limited'] as const) {
    const held = triggers.filter((t) => ghProblemOf(t, now) === problem);
    if (held.length < 2) continue;
    const n = held.length;
    if (problem === 'rate-limited') {
      const back = untilClock(Math.max(...held.map((t) => t.blockedUntil!)), now);
      return { problem, triggers: held, title: 'GitHub asked triggers to slow down', body: `${n} triggers wait for the rate limit. They look again by ${back}.`, fixed: false };
    }
    // An answer from before the last failed check says nothing about now (it may be minutes old, from before gh signed out).
    const fixed = health?.state === 'ok' && health.at > Math.max(0, ...held.map((t) => t.lastCheckedAt ?? 0));
    if (problem === 'signed-out') {
      return { problem, triggers: held, title: 'gh is signed out', body: fixed ? `gh is signed in again. Resume the ${n} triggers it paused.` : `${n} triggers are paused because gh can't reach GitHub. Run gh auth login in a terminal, then resume them.`, fixed };
    }
    return { problem, triggers: held, title: "GitHub CLI (gh) isn't installed", body: fixed ? `gh is back. Resume the ${n} triggers it paused.` : `${n} triggers are paused. Install gh and run gh auth login, then resume them.`, fixed };
  }
  return null;
}
