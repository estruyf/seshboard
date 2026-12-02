import { create } from 'zustand';
import { showInMain } from './popoutsStore.ts';
import { useSessions } from './sessionsStore.ts';
import { DEFAULT_VIEW, isOldView, readView, VIEW_VERSION, type Facet, type GroupBy, type SortBy, type StatusFilter, type ViewPrefs } from './triggersList.ts';

// The Triggers view's filter, grouping and sort, remembered for the person looking (this browser profile), not per window.
const KEY = 'ui.triggersView';

function readStored(): ViewPrefs {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    const view = readView(raw);
    // An older view is saved again with its version, so the sort it was given is the person's from now on.
    if (isOldView(raw)) remember(view);
    return view;
  } catch {
    return DEFAULT_VIEW;
  }
}

function remember(view: ViewPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...view, version: VIEW_VERSION }));
  } catch {
    // Remembering is a convenience.
  }
}

interface TriggersViewState extends ViewPrefs {
  setSearch(search: string): void;
  setStatus(status: StatusFilter): void;
  setProject(root: string | null): void;
  /** Adds or removes one value of a chip. */
  toggleFacet(facet: Facet, key: string): void;
  clearFacet(facet: Facet): void;
  /** Back to everything: no search, no chips, no project, any status. */
  clearFilters(): void;
  setGroupBy(groupBy: GroupBy): void;
  setSortBy(sortBy: SortBy): void;
}

export const useTriggersView = create<TriggersViewState>()((set, get) => {
  const change = (patch: Partial<ViewPrefs>) => {
    set(patch);
    const { filter, groupBy, sortBy } = get();
    remember({ filter, groupBy, sortBy });
  };
  return {
    ...readStored(),
    setSearch: (search) => change({ filter: { ...get().filter, search } }),
    setStatus: (status) => change({ filter: { ...get().filter, status } }),
    setProject: (project) => change({ filter: { ...get().filter, project } }),
    toggleFacet: (facet, key) => {
      const filter = get().filter;
      const current = filter.facets[facet] ?? [];
      const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
      change({ filter: { ...filter, facets: { ...filter.facets, [facet]: next } } });
    },
    clearFacet: (facet) => change({ filter: { ...get().filter, facets: { ...get().filter.facets, [facet]: [] } } }),
    clearFilters: () => change({ filter: { search: '', status: 'all', project: null, facets: {} } }),
    setGroupBy: (groupBy) => change({ groupBy }),
    setSortBy: (sortBy) => change({ sortBy }),
  };
});

/**
 * Opens the Triggers view as a main view like Upcoming, optionally on a status or a project. A pop-out has no Triggers
 * view: the main window shows it.
 */
export function openTriggers(options: { status?: StatusFilter; project?: string | null } = {}): void {
  if (showInMain({ kind: 'triggers' })) return;
  const view = useTriggersView.getState();
  if (options.status !== undefined) view.setStatus(options.status);
  if (options.project !== undefined) view.setProject(options.project);
  useSessions.getState().setView('triggers');
}
