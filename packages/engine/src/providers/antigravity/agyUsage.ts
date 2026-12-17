import { execFile } from 'node:child_process';
import type { UsageLimit, UsageSnapshot } from '@seshboard/protocol';

type Loose = Record<string, unknown>;

const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** How long a read of the quota is reused, as Claude Code's plan usage is. */
const MAX_AGE_MS = 60_000;

/** `agy usage --json`'s answer to a signed out CLI, and its plain failures, in the words `usage.get` gives. */
export const AGY_USAGE_SIGNED_OUT = 'Not signed in to Antigravity CLI';
export const AGY_NO_LIMITS = 'No usage limits to show on this plan';

/**
 * `agy usage --json` (agy 1.5.22 and later) as plan usage: each group's metered buckets (`remaining_fraction` of 0 to
 * 1, and the time it resets) as plan meters in the kinds Claude Code's have, so the same meters show them. The first
 * group's weekly bucket is `weekly_all`, any other group's `weekly_scoped` with the group's name; a bucket of another
 * window is `window`. A bucket without a fraction (a count, or text only) is left out. Antigravity grades nothing: 75%
 * used is a warning, 90% or a spent bucket critical. Null when no bucket is metered.
 */
export function agyUsageSnapshot(output: unknown, now = Date.now()): UsageSnapshot | null {
  const groups = obj(obj(obj(output).command).data).groups;
  const limits: UsageLimit[] = [];
  (Array.isArray(groups) ? groups : []).forEach((rawGroup, index) => {
    const group = obj(rawGroup);
    const main = index === 0;
    const name = str(group.name);
    for (const rawBucket of Array.isArray(group.buckets) ? group.buckets : []) {
      const bucket = obj(rawBucket);
      const left = num(bucket.remaining_fraction);
      if (left === null) continue;
      const percent = Math.max(0, Math.min(100, (1 - left) * 100));
      const reset = Date.parse(str(bucket.reset_time) ?? '');
      const window = str(bucket.window);
      const base = { percent, resetsAt: Number.isFinite(reset) ? reset : null, severity: percent >= 90 ? 'critical' : percent >= 75 ? 'warning' : 'normal', isActive: percent >= 100 };
      if (window === 'weekly') limits.push({ ...base, kind: main ? 'weekly_all' : 'weekly_scoped', group: 'weekly', scope: main ? null : name });
      else limits.push({ ...base, kind: 'window', group: 'window', scope: [name, window ?? str(bucket.name)].filter(Boolean).join(' · ') || null });
    }
  });
  return limits.length ? { fetchedAt: now, limits, extraUsage: null } : null;
}

/** Runs `agy usage --json` and parses what it prints. Throws with agy's own words when it fails. */
export function runAgyUsage(agyPath: string, env: Record<string, string | undefined>): Promise<unknown> {
  return new Promise((resolve, reject) =>
    execFile(agyPath, ['usage', '--json'], { env: env as NodeJS.ProcessEnv, timeout: 30_000, windowsHide: true, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
      try {
        const parsed = JSON.parse(stdout) as unknown;
        // An answer that says it failed counts as a failure even when the exit code is 0.
        const status = str(obj(parsed).status);
        if (status && status !== 'SUCCESS') return reject(new Error(str(obj(parsed).response) ?? `agy usage: ${status}`));
        return resolve(parsed);
      } catch {
        reject(new Error((stderr || stdout || error?.message || 'agy usage printed nothing').trim().split('\n')[0]!));
      }
    }),
  );
}

/** The words `usage.get` gives for a failed read: signed out, else agy's own message. */
export function usageFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return /auth|sign.?in|log.?in|unauthori[sz]ed|401|credential/i.test(message) ? AGY_USAGE_SIGNED_OUT : message;
}

export interface AgyUsageOptions {
  /** `agy usage --json`, parsed. */
  read(): Promise<unknown>;
  maxAgeMs?: number;
  now?: () => number;
}

/**
 * One Antigravity profile's quota as plan usage: read when asked (reused for a minute). The quota is the account's,
 * so a profile's folder makes no difference (`agy usage` has no `--gemini-dir`). A read that fails keeps the last
 * numbers, and says why; none yet, it says why alone.
 */
export class AgyUsage {
  private snapshot: UsageSnapshot | null = null;
  private error: string | null = null;
  private readAt = 0;
  private reading: Promise<{ usage: UsageSnapshot | null; error: string | null }> | null = null;

  constructor(private readonly options: AgyUsageOptions) {}

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  get(refresh = false): Promise<{ usage: UsageSnapshot | null; error: string | null }> {
    if (!refresh && this.readAt && this.now() - this.readAt < (this.options.maxAgeMs ?? MAX_AGE_MS)) return Promise.resolve({ usage: this.snapshot, error: this.error });
    this.reading ??= this.read().finally(() => (this.reading = null));
    return this.reading;
  }

  private async read() {
    try {
      this.snapshot = agyUsageSnapshot(await this.options.read(), this.now());
      this.error = this.snapshot ? null : AGY_NO_LIMITS;
    } catch (error) {
      this.error = usageFailure(error);
      // Signed out: there are no numbers. Any other failure is passing, and the last ones stay.
      if (this.error === AGY_USAGE_SIGNED_OUT) this.snapshot = null;
    }
    this.readAt = this.now();
    return { usage: this.snapshot, error: this.error };
  }
}

/**
 * How a failed turn's message speaks of the account's quota: `limit` in the words agy's own release notes give for a
 * used-up quota ("You have exhausted your quota on this model.", "Your AI credits balance is too low to continue."),
 * `maybe` for the bare status code behind them (`RESOURCE_EXHAUSTED`, which a passing 429 carries too: it counts only
 * when a fresh read of the quota shows every bucket full), else null. Not checked against a real limit.
 */
export function agyLimitText(message: string | null | undefined): 'limit' | 'maybe' | null {
  if (!message) return null;
  if (/exhausted your quota|AI credits balance is too low/i.test(message)) return 'limit';
  return /RESOURCE_EXHAUSTED/i.test(message) ? 'maybe' : null;
}

/**
 * When the quota that stopped a turn resets: the full bucket that resets last, else unknown (`kind` as Claude Code's, for the
 * notice's name). A bucket whose reset is past is stale and left out, as Codex's and Vibe's are. With `every`, only when no
 * bucket has room (a bare status code does not say which model's bucket ran out, and another model's full one is no reason
 * to stop this one).
 */
export function agyLimitReset(usage: UsageSnapshot | null, now: number = Date.now(), every = false): { kind: string | null; resetsAt: number | null } {
  const limits = usage?.limits ?? [];
  if (every && !limits.every((l) => l.isActive)) return { kind: null, resetsAt: null };
  const full = limits.filter((l) => l.isActive && l.resetsAt !== null && l.resetsAt > now).sort((a, b) => b.resetsAt! - a.resetsAt!)[0];
  return { kind: full?.group === 'weekly' ? 'seven_day' : null, resetsAt: full?.resetsAt ?? null };
}
