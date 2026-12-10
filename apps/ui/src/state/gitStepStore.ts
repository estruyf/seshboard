import { create } from 'zustand';

/**
 * A git step asked for from outside a session's view (a job's Follow-up on its card: Commit…, Create PR…): the
 * session's git button opens its dialog once the session shows and its status is known, then clears it. A step for a
 * session that never opens goes after a minute.
 */
export interface GitStep {
  sessionId: string;
  kind: 'commit' | 'create-pr';
  at: number;
}

export const useGitStep = create<{ step: GitStep | null }>()(() => ({ step: null }));

export const requestGitStep = (sessionId: string, kind: GitStep['kind']) => useGitStep.setState({ step: { sessionId, kind, at: Date.now() } });

/** The step waiting for this session, if one is (and still recent), taken so it runs once. */
export function takeGitStep(sessionId: string, now = Date.now()): GitStep['kind'] | null {
  const step = useGitStep.getState().step;
  if (!step || step.sessionId !== sessionId) return null;
  useGitStep.setState({ step: null });
  return now - step.at < 60_000 ? step.kind : null;
}
