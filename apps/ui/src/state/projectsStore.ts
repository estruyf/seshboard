import { useEffect } from 'react';
import { create } from 'zustand';
import type { ProjectInfo, SessionSummary } from '@seshboard/protocol/client';
import { useEngineConnection } from '../engine/useEngine.ts';
import { withQuestions } from '../lib/questions.ts';
import { companionEntries } from './companions.ts';
import { useSessions } from './sessionsStore.ts';
import { secondaryWindow } from './popoutsStore.ts';

const FILTER_KEY = 'ui.projectFilter';

interface ProjectsState {
  /** By folder: the engine's list, plus the quick questions folder (named Questions) and each companion's (named after it), never projects. */
  projects: Map<string, ProjectInfo>;
  /** The list as the engine sent it. */
  listed: ProjectInfo[];
  /** The folder New session starts quick questions in (each gets a folder of its own inside it); null until the engine has said. */
  questionsDir: string | null;
  /** Every questions folder: `questionsDir` and the one questions shared before, whose sessions stay there. */
  questionsDirs: string[];
  /** The companions' folders and names (`companionsStore` keeps them here). */
  companionFolders: Array<{ folder: string; name: string }>;
  /** The first list has arrived. */
  loaded: boolean;
  /** Show only this project's sessions; null = all projects. */
  filter: string | null;
  archivedOpen: boolean;
  /** Bumped to ask for a reload after icon or project changes. */
  version: number;
  /** The Add project dialog is open. */
  adding: boolean;
  /** A folder the New session view should switch to when it opens (from the palette or the Projects view). */
  newSessionIn: string | null;
  /** ...and in a new worktree there (a session header's "New worktree…"), or in the folder as it is (New session in this worktree); null: as the defaults say. */
  newSessionWorkspace: 'worktree' | 'current' | null;
  /** A prompt New session should fill in with that folder (Home's start box), or null. */
  newSessionPrompt: string | null;
  /** A profile New session should pick for one session when it opens (Copilot is ready's Start a Copilot session). */
  newSessionProfile: string | null;
  setProjects(projects: ProjectInfo[]): void;
  setQuestionsDir(dir: string, legacy?: string | null): void;
  setCompanionFolders(companions: Array<{ folder: string; name: string }>): void;
  setFilter(root: string | null): void;
  toggleArchived(): void;
  reload(): void;
  showAdd(open: boolean): void;
  startIn(root: string | null, options?: { worktree?: boolean; current?: boolean; prompt?: string }): void;
  startWith(profileId: string | null): void;
}

/** The projects map: the engine's list, the quick questions folder, and the companions' folders. */
function projectsMap(listed: readonly ProjectInfo[], questionsDirs: readonly string[], companions: ReadonlyArray<{ folder: string; name: string }>): Map<string, ProjectInfo> {
  const map = withQuestions(listed, questionsDirs);
  for (const entry of companionEntries(companions)) map.set(entry.root, entry);
  return map;
}

const sameFolders = (a: ReadonlyArray<{ folder: string; name: string }>, b: ReadonlyArray<{ folder: string; name: string }>) => a.length === b.length && a.every((c, i) => c.folder === b[i]!.folder && c.name === b[i]!.name);

export const useProjects = create<ProjectsState>()((set) => ({
  projects: new Map(),
  listed: [],
  questionsDir: null,
  questionsDirs: [],
  companionFolders: [],
  loaded: false,
  filter: null,
  archivedOpen: false,
  version: 0,
  adding: false,
  newSessionIn: null,
  newSessionWorkspace: null,
  newSessionPrompt: null,
  newSessionProfile: null,
  setProjects: (listed) => set((s) => ({ listed, projects: projectsMap(listed, s.questionsDirs, s.companionFolders), loaded: true })),
  setQuestionsDir: (questionsDir, legacy = null) =>
    set((s) => {
      const questionsDirs = legacy && legacy !== questionsDir ? [questionsDir, legacy] : [questionsDir];
      return { questionsDir, questionsDirs, projects: projectsMap(s.listed, questionsDirs, s.companionFolders) };
    }),
  setCompanionFolders: (companionFolders) =>
    set((s) => (sameFolders(s.companionFolders, companionFolders) ? {} : { companionFolders, projects: projectsMap(s.listed, s.questionsDirs, companionFolders) })),
  setFilter: (filter) => set({ filter }),
  toggleArchived: () => set((s) => ({ archivedOpen: !s.archivedOpen })),
  reload: () => set((s) => ({ version: s.version + 1 })),
  showAdd: (adding) => set({ adding }),
  startIn: (newSessionIn, options = {}) => set({ newSessionIn, newSessionWorkspace: options.worktree ? 'worktree' : options.current ? 'current' : null, newSessionPrompt: options.prompt || null }),
  startWith: (newSessionProfile) => set({ newSessionProfile }),
}));

/**
 * The project folders of all sessions, as one string to compare. The sessions map is replaced only when
 * the list changes, so the key is rebuilt then and not on every live status update.
 */
let rootsCache: { sessions: Map<string, SessionSummary>; key: string } | null = null;
function rootsKeyOf(sessions: Map<string, SessionSummary>): string {
  if (rootsCache?.sessions !== sessions) rootsCache = { sessions, key: [...new Set([...sessions.values()].map((x) => x.projectRoot))].sort().join('\n') };
  return rootsCache.key;
}

/** Loads projects (with icons) whenever the set of project folders changes, and persists the filter. */
export function useProjectsSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const rootsKey = useSessions((s) => rootsKeyOf(s.sessions));
  const version = useProjects((s) => s.version);
  const filter = useProjects((s) => s.filter);

  useEffect(() => {
    if (!client) return;
    void client.call('projects.list', {}).then(({ projects }) => useProjects.getState().setProjects(projects));
  }, [client, rootsKey, version]);

  // Where quick questions run (the engine makes the folder).
  useEffect(() => {
    if (!client) return;
    void client.call('questions.folder', {}).then(({ path, legacy }) => useProjects.getState().setQuestionsDir(path, legacy), () => {});
  }, [client]);

  // An import (in any window) can add, remove and reorder projects.
  useEffect(() => client?.on('settings.imported', () => useProjects.getState().reload()), [client]);

  // The sidebar's filter: a pop-out has no sidebar, and leaves it alone.
  useEffect(() => {
    if (!client || secondaryWindow) return;
    void client.call('appState.get', { key: FILTER_KEY }).then(({ value }) => {
      if (typeof value === 'string') useProjects.getState().setFilter(value);
    });
  }, [client]);

  useEffect(() => {
    if (client && !secondaryWindow) void client.call('appState.set', { key: FILTER_KEY, value: filter });
  }, [client, filter]);
}
