import { create } from 'zustand';
import type { PipelineRunState, RunView } from '@seshboard/protocol/client';
import type { SubSessionFold } from '@seshboard/protocol/bridge';

// The sidebar's tree (#179) in this window: which parents are open (closed by default, not saved), and where the runs
// come from for code that orders the sidebar without React (⌃⇥, ⌘P). The rules are in `pipelineTree.ts`.

interface PipelineTreeState {
  /** Parents (sessions and run rows) whose sub-sessions show under them. */
  open: ReadonlySet<string>;
  setOpen(id: string, open: boolean): void;
  toggle(id: string): void;
  /** Groups of sub-sessions opened or closed by hand under one parent, by `subGroupKey`. The others follow Settings › Appearance › Sidebar. */
  groups: ReadonlyMap<string, boolean>;
  setGroupOpen(parentId: string, group: SubSessionFold, open: boolean): void;
}

export const subGroupKey = (parentId: string, group: SubSessionFold): string => `${group}:${parentId}`;

export const usePipelineTree = create<PipelineTreeState>()((set) => ({
  open: new Set(),
  setOpen: (id, open) =>
    set((s) => {
      if (s.open.has(id) === open) return {};
      const next = new Set(s.open);
      if (open) next.add(id);
      else next.delete(id);
      return { open: next };
    }),
  toggle: (id) => usePipelineTree.getState().setOpen(id, !usePipelineTree.getState().open.has(id)),
  groups: new Map(),
  setGroupOpen: (parentId, group, open) => set((s) => ({ groups: new Map(s.groups).set(subGroupKey(parentId, group), open) })),
}));

let source: () => Iterable<PipelineRunState> = () => [];

/** The runs the sidebar's order nests sub-sessions under. The pipelines store registers itself (`SidebarShell`). */
export const treeRuns = (): PipelineRunState[] => [...source()];

/** Where `treeRuns` reads from: kept apart so the ordering code stays free of the engine connection. */
export function provideTreeRuns(read: () => Iterable<PipelineRunState>): void {
  source = read;
}

let remoteSource: () => readonly RunView[] = () => [];

/** Other computers' runs in their rows' ids (`remoteTreeRuns`), for the same order. The computers store registers itself (`SidebarShell`). */
export const remoteTreeRunsNow = (): readonly RunView[] => remoteSource();

/** Where `remoteTreeRunsNow` reads from. */
export function provideRemoteTreeRuns(read: () => readonly RunView[]): void {
  remoteSource = read;
}

let startedSource: () => ReadonlyMap<string, string> = () => new Map();

/** The sessions orchestrators started, each with its orchestrator (`startedBy`), for the same order. The orchestrator store registers itself (`SidebarShell`). */
export const startedNow = (): ReadonlyMap<string, string> => startedSource();

export function provideStarted(read: () => ReadonlyMap<string, string>): void {
  startedSource = read;
}

let groupsSource: () => boolean = () => false;

/** Whether an open parent's sub-sessions are listed by state (Settings › Appearance › Sidebar), for the same order. `SidebarShell` registers the preference. */
export const subSessionGroupsNow = (): boolean => groupsSource();

export function provideSubSessionGroups(read: () => boolean): void {
  groupsSource = read;
}
