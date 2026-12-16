import type { SyncStatus } from '@seshboard/protocol/client';
import type { AttentionEvent } from './attention.ts';

/**
 * Device sync's things to fix on this device, as notifications: each once (a synced project not on this device, a token
 * to add here, an expired Git sign-in, this app too old), never again while it stays unfixed, and again if it comes back
 * after it was fixed. Synced projects not on this device are one notification however many there are. Pure apart from
 * `save`, which keeps the keys across restarts.
 */
export class SyncAlerts {
  private notified: Set<string>;

  constructor(
    notified: readonly string[],
    private readonly save: (keys: string[]) => void = () => {},
  ) {
    this.notified = new Set(notified);
  }

  onStatus(status: SyncStatus): AttentionEvent[] {
    if (status.state === 'off') {
      if (this.notified.size) this.keep(new Set());
      return [];
    }
    const missing = status.issues.filter((i) => i.kind === 'projectNotHere');
    const issues = [
      ...status.issues.filter((i) => i.kind !== 'projectNotHere').map((i) => ({ key: i.key, title: i.label, body: i.detail ?? 'Open Settings › Sync and backup to fix it.' })),
      ...(missing.length > 1
        ? [{ key: 'projects-not-here', title: `${missing.length} projects are not on this device`, body: 'Clone them, link their folders, or leave them off this device.' }]
        : missing.map((i) => ({ key: i.key, title: i.label, body: i.detail ?? 'Open Settings › Sync and backup to fix it.' }))),
    ];
    const now = new Set(issues.map((i) => i.key));
    const events: AttentionEvent[] = issues.filter((i) => !this.notified.has(i.key)).map((i) => ({ kind: 'sync-issue', sessionId: '', title: `Sync needs you: ${i.title}`, body: i.body, sync: true }));
    this.keep(now);
    return events;
  }

  /** Only the issues there now stay notified: one that was fixed notifies again if it comes back. */
  private keep(keys: Set<string>): void {
    const same = keys.size === this.notified.size && [...keys].every((k) => this.notified.has(k));
    this.notified = keys;
    if (!same) this.save([...keys]);
  }
}
