import { cleanUpNow, useWorktreeCleanup } from '../../state/worktreeCleanupStore.ts';
import { toast } from '../../state/toastStore.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';

/**
 * "Clean up worktrees now?": the confirmation for Run now, in Settings, Upcoming and the palette. A run can take minutes
 * (a fetch per project), so it goes on behind the closed dialog, and a toast says what went.
 */
export function CleanUpNowDialog({ onClose }: { onClose(): void }) {
  const { settings, preview, running } = useWorktreeCleanup();
  const go = preview?.items.filter((i) => i.result === 'would').length ?? null;
  return (
    <ConfirmDialog
      title="Clean up worktrees now?"
      danger
      confirmLabel="Clean up"
      blockedReason={running ? 'A clean-up is running already.' : null}
      blockedTone="info"
      body={
        <>
          Removes the worktrees in all your projects whose work is merged and that had no activity for {settings.afterDays} days{go ? `: ${go} when you last looked` : ''}. Each one is checked again first, and one that holds anything you could lose stays.{' '}
          {settings.deleteBranches ? 'Their local branches go too, with a recovery ref for each.' : 'Their branches stay.'}
        </>
      }
      data={{ 'data-clean-up-now-dialog': true }}
      onConfirm={async () => {
        toast('Cleaning up worktrees…');
        void cleanUpNow();
      }}
      onClose={onClose}
    />
  );
}
