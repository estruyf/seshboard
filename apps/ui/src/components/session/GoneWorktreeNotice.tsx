import { FolderGit2, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { WorktreeCleanupRun } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { useProjectName } from '../../state/useQueue.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

type Gone = { path: string; name: string; root: string; again: { branch: string; from: 'branch' | 'recoveryRef' } | null };

/**
 * Above the message box of a session whose worktree was removed (by the clean-up, the Worktrees tab or an agent): the
 * next message would run in the project's main checkout. Make the worktree again puts it back on its branch, or on the
 * commits its recovery ref kept, and runs the project's "new worktree" actions there.
 */
export function GoneWorktreeNotice({ sessionId, busy }: { sessionId: string; busy: boolean }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const cwd = useSessions((s) => s.sessions.get(sessionId)?.cwd ?? null);
  const updatedAt = useSessions((s) => s.sessions.get(sessionId)?.updatedAt ?? 0);
  const projectName = useProjectName();
  const [gone, setGone] = useState<Gone | null>(null);
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Asked when the session opens or changes, and after a clean-up took worktrees while it is on screen.
  useEffect(() => {
    if (!client || !cwd) return setGone(null);
    let cancelled = false;
    const ask = () => void client.call('worktrees.gone', { sessionId }).then(({ gone: now }) => !cancelled && setGone(now), () => {});
    ask();
    const off = client.on('worktreeCleanup.finished', ({ run }: { run: WorktreeCleanupRun }) => run.removed > 0 && ask());
    return () => {
      cancelled = true;
      off();
    };
  }, [client, sessionId, cwd, updatedAt]);
  useEffect(() => setError(null), [sessionId]);
  if (!gone || busy) return null;

  const make = async () => {
    if (!client || making) return;
    setMaking(true);
    setError(null);
    try {
      // A checkout of a big repository takes longer than a call's usual time.
      const { branch } = await client.call('worktrees.makeAgain', { sessionId }, { timeoutMs: Infinity });
      setGone(null);
      toast(`Made the worktree ${gone.name} again, on ${branch}`, { data: { 'data-worktree-again-toast': true } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setMaking(false);
    }
  };

  return (
    <Notice
      tone={error ? 'error' : 'info'}
      icon={<FolderGit2 size={14} aria-hidden />}
      data-worktree-gone={gone.again?.from ?? 'lost'}
      actions={
        gone.again && (
          <Button
            variant="secondary"
            size="sm"
            icon={making ? <Loader2 size={11} className="animate-spin motion-reduce:animate-none" aria-hidden /> : undefined}
            aria-busy={making || undefined}
            onClick={() => void make()}
            data-worktree-make-again
          >
            {making ? 'Making the worktree…' : 'Make the worktree again'}
          </Button>
        )
      }
    >
      {error ? (
        <>Couldn’t make the worktree again: {error}</>
      ) : (
        <>
          Its worktree <strong className="font-medium">{gone.name}</strong> was removed. Messages from now on run in the main checkout of {projectName(gone.root)}.
          {gone.again ? (gone.again.from === 'recoveryRef' ? ` Its branch ${gone.again.branch} is gone too, but a recovery ref kept its commits.` : '') : ' Its branch is gone too, so the worktree can’t be made again.'}
        </>
      )}
    </Notice>
  );
}
