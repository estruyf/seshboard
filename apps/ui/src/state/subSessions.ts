// Sub-sessions that are not a pipeline's steps or an orchestrator's workers: sessions the Claude app started from
// another (a spawned task, a side session, a fork), sessions start_session started, and forks (Claude Code's, the
// Claude app's and Seshboard's own). They nest under their parent in
// the sidebar (`sidebarForest`); this is the wording and the rule for the bar that leads back to the parent.

/** A parent row's count in the sidebar: "1 sub-session", "24 sub-sessions". */
export const subSessionsWord = (count: number): string => `${count} ${count === 1 ? 'sub-session' : 'sub-sessions'}`;

/**
 * The parent the bar names, and how it says so: "Forked from" when the session is a fork of its parent, else "Started
 * by". Null for a pipeline step and an orchestrator's worker, which have their own way back (Back to the run, the
 * orchestrator's crumb), and for a parent the window doesn't list (nothing to open).
 */
export function startedByParent(
  parentId: string | null | undefined,
  facts: { isStep: boolean; isWorker: boolean; forkedFrom?: string | null; titleOf: (id: string) => string | null },
): { id: string; title: string; words: 'Started by' | 'Forked from' } | null {
  if (!parentId || facts.isStep || facts.isWorker) return null;
  const title = facts.titleOf(parentId);
  return title === null ? null : { id: parentId, title, words: facts.forkedFrom === parentId ? 'Forked from' : 'Started by' };
}
