import { useState } from 'react';
import { useHosts } from '../../state/hostsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { useProviderChoices } from '../projects/ProjectDefaultsEditor.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Select } from '../ui/Select.tsx';
import { setsItsOwn, whatWins, type WinsRow } from './whatWins.ts';

/** No project, or the profile the project runs with. */
const NONE = '';

const cell = 'px-3 py-2 text-left align-top';

/**
 * Settings › New sessions › What wins: for a project and a profile, what each level sets and what a new session starts
 * on. It only reads: the levels are changed above, on the Profiles page and in the project.
 */
export function WhatWinsSettings() {
  const prefs = usePreferences((s) => s.prefs);
  const models = useHosts((s) => s.models);
  const projects = useProjects((s) => s.listed);
  const { profiles, defaultId } = useProfiles();
  // Starts on a project that sets something, as that is the one to wonder about.
  const [picked, setPicked] = useState<string | null>(null);
  const [pickedProfile, setPickedProfile] = useState(NONE);
  const root = picked ?? projects.find((p) => setsItsOwn(p.defaults))?.root ?? NONE;
  const project = projects.find((p) => p.root === root) ?? null;
  const profile = profiles.find((p) => p.id === (pickedProfile || project?.profileId || defaultId)) ?? profiles[0] ?? null;
  const provider = useProviderChoices(profile);
  const rows = whatWins({ prefs, project: project?.defaults ?? null, profile: profile?.defaults ?? null, models, provider });
  const FROM: Record<WinsRow['from'], string> = {
    project: `From project ${project?.name ?? ''}`,
    profile: `From profile ${profile?.name ?? ''}`,
    seshboard: 'From Seshboard',
    agent: 'Nothing sets it',
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3" data-what-wins>
      <div className="flex flex-wrap items-center gap-2">
        <Select<string>
          label="Project"
          value={root}
          // Another project brings its own profile.
          onChange={(next) => {
            setPicked(next);
            setPickedProfile(NONE);
          }}
          options={[{ value: NONE, label: 'No project' }, ...projects.map((p) => ({ value: p.root, label: p.name }))]}
          menuWidth={240}
          search={projects.length > 8 ? 'Find a project' : undefined}
          className={`${FIELD} h-7 max-w-64 px-2.5 text-ui`}
          dataAttrs={{ 'data-what-wins-project': true }}
        />
        {profiles.length > 1 && profile && (
          <Select<string>
            label="Profile"
            value={profile.id}
            onChange={setPickedProfile}
            options={profiles.map((p) => ({ value: p.id, label: p.name }))}
            menuWidth={200}
            className={`${FIELD} h-7 max-w-64 px-2.5 text-ui`}
            dataAttrs={{ 'data-what-wins-profile': true }}
          />
        )}
      </div>
      <div className="overflow-x-auto rounded-xl bg-text/6 forced-colors:border">
        <table className="w-full min-w-[560px] text-ui" aria-label="What a new session starts on">
          <thead className="text-meta text-muted">
            <tr>
              {['Setting', 'Seshboard', 'Profile', 'Project', 'A session starts on'].map((head) => (
                <th key={head} scope="col" className={`${cell} font-medium`}>
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.field} data-what-wins-row={row.field} data-from={row.from}>
                <th scope="row" className={`${cell} font-normal`}>
                  {row.label}
                </th>
                {(['seshboard', 'profile', 'project'] as const).map((level) => (
                  <td key={level} className={`${cell} ${row[level] === null ? 'text-faint' : row.from === level ? 'text-text' : 'text-muted'}`}>
                    {row[level] ?? 'Not set'}
                  </td>
                ))}
                <td className={cell}>
                  <span className="block font-semibold" data-what-wins-result>
                    {row.result}
                  </span>
                  <span className="block text-meta text-muted">{FROM[row.from]}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
