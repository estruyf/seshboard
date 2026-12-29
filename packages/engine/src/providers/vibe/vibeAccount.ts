import type { UsageSnapshot } from '@seshboard/protocol';

type Loose = Record<string, unknown>;

const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** What `account/read` and `identity/read` answer, as read from a session: loosely typed, every field may be missing. */
export interface VibeAccountRead {
  account: unknown;
  identity: unknown;
}

/** Vibe's plan, in its own words: "Free", "Pro". */
function planName(account: Loose): string | null {
  const plan = obj(account.plan);
  return str(plan.title) ?? str(plan.name);
}

/** Who Vibe is signed in as and on which plan, for Settings › Profiles: "Ada Lovelace (Free)". Null when it says neither. */
export function vibeAccountLabel(read: VibeAccountRead): { label: string; email: string | null } | null {
  const identity = obj(obj(read.identity).identity);
  const email = str(identity.email);
  const name = [str(identity.firstName), str(identity.lastName)].filter(Boolean).join(' ') || email;
  const plan = planName(obj(obj(read.account).account));
  if (!name && !plan) return null;
  return { label: name && plan ? `${name} (${plan})` : (name ?? plan)!, email };
}

/** Mistral refused the key (HTTP 401), or Vibe has none for it. Vibe only says so while the active model is Mistral's; offline or a refused request is `unavailable`. */
export function vibeKeyRefused(read: VibeAccountRead): boolean {
  const status = obj(obj(read.account).account).status;
  return status === 'unauthorized' || status === 'missing_key';
}

/** Why there is no monthly budget to show, in Vibe's own words where it has them. */
function noBudget(read: VibeAccountRead): string {
  const account = obj(obj(read.account).account);
  const status = str(account.status);
  const kind = str(obj(account.plan).kind);
  if (vibeKeyRefused(read)) return 'Not signed in to Mistral Vibe';
  if (kind === 'api') return 'Your API key is billed per use, so there is no Vibe plan usage to show';
  if (kind === 'mistral_code') return 'Codestral keys have no Vibe plan usage to show';
  if (status === 'unavailable') return 'Vibe plan usage only counts Mistral models';
  return 'No Vibe plan usage to show';
}

/**
 * Vibe's monthly budget (`account/read`'s `budget`: percent used, when it resets) as one plan meter, so the same meters
 * show it as Claude Code's and Codex's: a window named "Monthly". Vibe grades nothing: 75% used is a warning, 90% or
 * the whole allowance critical (with pay-as-you-go on, the allowance can pass 100%, and that is billed, not paused).
 * Without a budget (an API key, a signed out Vibe) there is none, and `error` says why.
 */
export function vibePlanUsage(read: VibeAccountRead | null, now = Date.now()): { usage: UsageSnapshot | null; error: string | null } {
  if (!read) return { usage: null, error: 'Vibe did not report its plan usage' };
  const account = obj(obj(read.account).account);
  const budget = obj(account.budget);
  const used = num(budget.usagePercentage);
  if (used === null) return { usage: null, error: noBudget(read) };
  const resets = str(budget.resetAt) ? Date.parse(str(budget.resetAt)!) : NaN;
  const reached = used >= 100;
  return {
    usage: {
      fetchedAt: now,
      limits: [
        {
          kind: 'window',
          group: 'window',
          percent: Math.max(0, Math.min(100, used)),
          resetsAt: Number.isFinite(resets) ? resets : null,
          scope: 'Monthly',
          severity: used >= 90 ? 'critical' : used >= 75 ? 'warning' : 'normal',
          // Past the allowance Vibe Code pauses, unless pay-as-you-go bills the rest.
          isActive: reached && budget.paygEnabled !== true,
        },
      ],
      extraUsage: null,
    },
    error: null,
  };
}

/**
 * When the allowance that stopped a turn resets: the monthly budget's reset, when the last read says it is used up and
 * that reset is still ahead. Null otherwise (not read yet, an old reading, or the budget has room: the refusal was for
 * another reason, such as no credit).
 */
export function vibeLimitReset(read: VibeAccountRead | null, now: number = Date.now()): number | null {
  const meter = vibePlanUsage(read).usage?.limits.find((l) => l.isActive && l.resetsAt !== null && l.resetsAt > now);
  return meter?.resetsAt ?? null;
}
