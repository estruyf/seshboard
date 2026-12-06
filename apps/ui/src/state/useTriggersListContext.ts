import { useMemo } from 'react';
import { BUILT_IN_PIPELINES } from '@seshboard/protocol/client';
import { modelLabel } from '../lib/autoModel.ts';
import { basename } from '../lib/format.ts';
import { useHosts } from './hostsStore.ts';
import { usePipelines } from './pipelinesStore.ts';
import { useProfiles } from './profilesStore.ts';
import { useProjects } from './projectsStore.ts';
import type { ListContext } from './triggersList.ts';
import { useTriggers } from './triggersStore.ts';

/**
 * What the Triggers list looks things up in (project names, accounts, models, pipelines, who the GitHub login is), from
 * the stores. `now` moves the relative words ("checked 2m ago") on.
 */
export function useTriggersListContext(now: number): ListContext {
  const settings = useTriggers((s) => s.settings);
  const projectSwitches = useTriggers((s) => s.projectSwitches);
  const repoInfo = useTriggers((s) => s.repoInfo);
  const profiles = useProfiles((s) => s.profiles);
  const defaultId = useProfiles((s) => s.defaultId);
  const models = useHosts((s) => s.models);
  const pipelines = usePipelines((s) => s.pipelines);
  const projects = useProjects((s) => s.projects);
  return useMemo(
    () => ({
      switches: { global: settings.switch, projects: projectSwitches, hours: settings.activeHours },
      now,
      projectName: (root) => projects.get(root)?.name ?? basename(root),
      repoOf: (root) => repoInfo.get(root)?.repo ?? null,
      login: (root) => repoInfo.get(root)?.login ?? null,
      projectOrder: settings.projectOrder ?? [],
      profile: (id) => {
        const profile = profiles.find((p) => p.id === (id ?? defaultId));
        return profile ? { id: profile.id, name: profile.name, provider: profile.provider, defaultModel: profile.defaults.model ?? null } : undefined;
      },
      modelName: (model) => modelLabel(models, model),
      // A built-in hidden from the list still has a name.
      pipelineName: (id) => pipelines.find((p) => p.id === id)?.name ?? BUILT_IN_PIPELINES.find((p) => p.id === id)?.name ?? null,
    }),
    [settings.switch, settings.activeHours, projectSwitches, repoInfo, profiles, defaultId, models, pipelines, projects, now],
  );
}
