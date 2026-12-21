import { useEffect } from 'react';
import { create } from 'zustand';
import { useEngineConnection } from '../engine/useEngine.ts';
import { useSessions } from './sessionsStore.ts';
import { followSelection } from './sidebarSelection.ts';
import { useSidebar } from './sidebarStore.ts';
import { DEFAULT_SECTIONS, parseSections, toggleAllSections, type SectionKey, type SectionsOpen } from './sidebarSections.ts';

const SECTIONS_KEY = 'ui.sidebarSections';

interface SectionsStore {
  open: SectionsOpen;
  /** The saved state has been read: until then nothing is written back. */
  loaded: boolean;
  /** The open sidebar should scroll its list to this section's header (from the rail). */
  reveal: { section: SectionKey; seq: number } | null;
  setOpen(section: SectionKey, open: boolean): void;
  toggle(section: SectionKey): void;
  /** ⌥-click: every section follows the clicked one. */
  toggleAll(clicked: SectionKey): void;
  /** Opens the sidebar (from the rail), the section, and scrolls to it. */
  showSection(section: SectionKey): void;
  load(open: SectionsOpen): void;
}

let reveals = 0;

export const useSidebarSections = create<SectionsStore>()((set) => ({
  open: DEFAULT_SECTIONS,
  loaded: false,
  reveal: null,
  setOpen: (section, open) => set((s) => (s.open[section] === open ? {} : { open: { ...s.open, [section]: open } })),
  toggle: (section) => set((s) => ({ open: { ...s.open, [section]: !s.open[section] } })),
  toggleAll: (clicked) => set((s) => ({ open: toggleAllSections(s.open, clicked) })),
  showSection: (section) => {
    set((s) => ({ open: { ...s.open, [section]: true }, reveal: { section, seq: ++reveals } }));
    useSidebar.getState().setState('open');
  },
  load: (open) => set({ open, loaded: true }),
}));

/** Restores which sections are open and saves changes, and follows the selection (`followSelection`). */
export function useSidebarSectionsSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const open = useSidebarSections((s) => s.open);
  const loaded = useSidebarSections((s) => s.loaded);

  useEffect(() => {
    if (!client) return;
    void client.call('appState.get', { key: SECTIONS_KEY }).then(
      ({ value }) => useSidebarSections.getState().load(parseSections(value)),
      () => useSidebarSections.getState().load(DEFAULT_SECTIONS),
    );
  }, [client]);

  useEffect(() => {
    if (client && loaded) void client.call('appState.set', { key: SECTIONS_KEY, value: { open } });
  }, [client, loaded, open]);

  useEffect(() => useSessions.subscribe(followSelection), []);
}
