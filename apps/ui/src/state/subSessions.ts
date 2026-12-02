// Sub-sessions that are not a pipeline's steps or an orchestrator's workers: sessions the Claude app started from
// another (a spawned task, a side session, a fork) and sessions start_session started. They nest under their parent in
// the sidebar (`sidebarForest`); this is the wording and the rule for the bar that leads back to the parent.

/** A parent row's count in the sidebar: "1 sub-session", "24 sub-sessions". */
export const subSessionsWord = (count: number): string => `${count} ${count === 1 ? 'sub-session' : 'sub-sessions'}`;

/**
 * The parent the Started by bar names, or null. A pipeline step and an orchestrator's worker have their own way back
 * (Back to the run, the orchestrator's crumb), and a parent the window doesn't list has nothing to open.
 */
export function startedByParent(
  parentId: string | null | undefined,
  facts: { isStep: boolean; isWorker: boolean; titleOf: (id: string) => string | null },
): { id: string; title: string } | null {
  if (!parentId || facts.isStep || facts.isWorker) return null;
  const title = facts.titleOf(parentId);
  return title === null ? null : { id: parentId, title };
}
