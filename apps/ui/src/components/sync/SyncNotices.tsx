import { RefreshCw, RotateCw, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useHosts } from '../../state/hostsStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { restartForSync, useSync } from '../../state/syncStore.ts';
import { displayIssues, footerView, hostBusy, restartText } from '../../state/syncView.ts';
import { useMinute } from '../focus/useMinute.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { SectionHeader } from '../ui/SectionHeader.tsx';
import { useSyncClient } from './syncParts.tsx';

/**
 * Above the message box of a running session that a sync's new settings reached: "New settings from MacBook Air:
 * settings.json and 2 skills. Restart to use them." Restart stops the process and resumes the same session; a session
 * in a turn restarts once the turn ends. Later hides it.
 */
export function SyncRestartNotice({ sessionId }: { sessionId: string }) {
  const notice = useSync((s) => s.notices.get(sessionId));
  const afterTurn = useSync((s) => s.afterTurn.has(sessionId));
  const busy = useHosts((s) => hostBusy(s.hosts.get(sessionId)));
  const client = useSyncClient();
  const [restarting, setRestarting] = useState(false);
  if (!notice) return null;
  const restart = () => {
    if (restarting) return;
    setRestarting(true);
    void restartForSync(client, sessionId).finally(() => setRestarting(false));
  };
  return (
    <Notice
      tone="info"
      icon={<RefreshCw size={14} aria-hidden />}
      data-sync-restart-banner={sessionId}
      actions={
        <span className="flex flex-wrap items-center gap-1.5">
          {afterTurn ? (
            <span className="text-meta text-muted" data-sync-restart-after-turn>
              Restarts after this turn
            </span>
          ) : (
            <Button variant="primary" size="sm" icon={<RotateCw size={11} aria-hidden />} disabled={restarting} aria-busy={restarting} onClick={restart} data-sync-restart-session>
              {restarting ? 'Restarting…' : busy ? 'Restart after this turn' : 'Restart session'}
            </Button>
          )}
          <Button size="sm" variant="quiet" onClick={() => useSync.getState().dismiss(sessionId)} data-sync-restart-later>
            Later
          </Button>
        </span>
      }
    >
      {restartText(notice)} The conversation stays.
    </Notice>
  );
}

/**
 * Home's Sync needs you: what to fix on this device (projects not here count as one), until it is fixed. Each opens
 * Settings › Sync and backup, where its fix is.
 */
export function SyncNeedsYouCard() {
  const status = useSync((s) => s.status);
  const openSettings = useSessions((s) => s.openSettings);
  if (!status || status.state === 'off') return null;
  const issues = displayIssues(status.issues);
  if (issues.length === 0) return null;
  return (
    <section aria-labelledby="home-sync" className="grid gap-1 rounded-xl border border-border bg-card p-3" data-home-sync-needs-you={issues.length}>
      <div className="flex items-center gap-2 px-1 pb-1">
        <SectionHeader as="h2" headingId="home-sync" tone="caution" count={issues.length} className="min-w-0 flex-1">
          <TriangleAlert size={12} className="shrink-0" aria-hidden />
          Sync needs you
        </SectionHeader>
        <Button size="sm" onClick={() => openSettings('sync')} data-home-sync-open>
          Open Sync
        </Button>
      </div>
      <p className="px-1 text-ui text-muted">
        {issues.length} {issues.length === 1 ? 'thing' : 'things'} to fix on this device
      </p>
      <ul className="grid gap-0.5">
        {issues.map((issue) => (
          <li key={issue.key} className="rounded-lg px-1 py-1.5" data-home-sync-issue={issue.kind}>
            <span className="block text-ui text-text">{issue.label}</span>
            {issue.detail && <span className="block text-meta text-muted">{issue.detail}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

const TONE = { muted: 'text-muted', caution: 'text-caution', error: 'text-error' } as const;

/** The sidebar footer's sync state (Synced, Syncing, Offline, N to fix, Sync paused): hover says why, click opens Settings › Sync and backup. */
export function SyncFooterState() {
  const status = useSync((s) => s.status);
  const now = useMinute();
  const openSettings = useSessions((s) => s.openSettings);
  const view = footerView(status, now);
  if (!view) return null;
  return (
    <button type="button" onClick={() => openSettings('sync')} className={`shrink-0 truncate rounded hover:text-text ${TONE[view.tone]}`} data-tooltip={view.tooltip} aria-label={`${view.label}. ${view.tooltip}. Open Sync settings`} data-footer-sync={view.kind}>
      {view.label}
    </button>
  );
}
