import { useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { tildify } from '../../lib/format.ts';
import { useHomeFolder } from '../../state/homeStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { ProjectMultiSelect } from '../projects/ProjectMultiSelect.tsx';
import { Button } from '../ui/Button.tsx';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { CHOSEN_SHOWN, chosenProjects, type ChosenProject } from './chosenProjects.ts';

/**
 * The projects a companion works in, in New companion and Settings › Companions: all of them, or the ones you pick, each
 * by name with its icon and a button to remove it. One that left Seshboard, or whose folder is gone, says so and stays
 * removable. With none left it says what that means: it never goes back to all projects by itself. `hook` prefixes its
 * `data-` hooks, so each place keeps its own (`data-<hook>-projects`, `-project-list`, `-project-row`, `-project-picker`).
 */
export function CompanionProjectsField({ name, all, onAll, picked, onPicked, required = false, hook }: { name: string; all: boolean; onAll(all: boolean): void; picked: string[]; onPicked(roots: string[]): void; /** New companion for work on your projects: Next waits for one. */ required?: boolean; hook: string }) {
  const listed = useProjects((s) => s.listed);
  const loaded = useProjects((s) => s.loaded);
  const infos = useProjects((s) => s.projects);
  const home = useHomeFolder();
  const [unfolded, setUnfolded] = useState(false);
  const list = useRef<HTMLDivElement | null>(null);
  const rows = chosenProjects(picked, loaded ? listed : null);
  const shown = unfolded || rows.length <= CHOSEN_SHOWN + 1 ? rows : rows.slice(0, CHOSEN_SHOWN);
  const remove = (row: ChosenProject) => {
    const at = shown.findIndex((r) => r.root === row.root);
    onPicked(picked.filter((root) => root !== row.root));
    // Its button goes with it: the focus moves to the row that took its place, or to Add project.
    requestAnimationFrame(() => {
      const buttons = list.current?.querySelectorAll<HTMLElement>('[data-chosen-remove]') ?? [];
      (buttons[Math.min(at, buttons.length - 1)] ?? list.current?.querySelector<HTMLElement>('[data-prompt-projects]'))?.focus();
    });
  };
  return (
    <div className="flex flex-col gap-1.5">
      <RadioGroup label="Projects" className="flex flex-col items-start gap-1.5">
        <Radio checked={all} onSelect={() => onAll(true)} dataAttrs={{ [`data-${hook}-projects`]: 'all' }}>
          All projects, also ones you add later
        </Radio>
        <Radio checked={!all} onSelect={() => onAll(false)} dataAttrs={{ [`data-${hook}-projects`]: 'pick' }}>
          Only the ones I pick
        </Radio>
      </RadioGroup>
      {!all && (
        <div ref={list} className="ml-6 flex flex-col gap-1.5" {...{ [`data-${hook}-project-list`]: picked.length }}>
          {rows.length > 0 && (
            <ul role="list" aria-label={`Projects ${name} works in`} className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-x-2">
              {shown.map((row) => (
                <li key={row.root} className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-0.5 hover:bg-border/45" {...{ [`data-${hook}-project-row`]: row.root, [`data-${hook}-project-gone`]: row.gone ? true : undefined }}>
                  <span className={`flex min-w-0 flex-1 items-center gap-2 ${row.gone ? 'text-muted' : 'text-text'}`} data-tooltip={tildify(row.root, home)}>
                    <span className={`flex shrink-0 ${row.gone ? 'opacity-50' : ''}`}>
                      <ProjectIcon project={infos.get(row.root)} root={row.root} name={row.name} />
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="flex min-w-0 items-baseline gap-1.5 text-ui">
                        <span className="truncate">{row.name}</span>
                        {row.folder && <span className="min-w-0 shrink-[2] truncate text-meta text-muted">in {row.folder}</span>}
                      </span>
                      {row.gone && (
                        <span className="flex items-center gap-1 text-meta text-warn">
                          <AlertTriangle size={11} aria-hidden className="shrink-0" />
                          {row.gone}
                        </span>
                      )}
                    </span>
                  </span>
                  <Button variant="quiet" size="sm" iconOnly icon={<X size={13} aria-hidden />} aria-label={`Remove ${row.name}`} data-tooltip="Remove" onClick={() => remove(row)} data-chosen-remove />
                </li>
              ))}
            </ul>
          )}
          {rows.length > CHOSEN_SHOWN + 1 && (
            <Button variant="quiet" size="sm" className="self-start" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)} {...{ [`data-${hook}-project-more`]: rows.length }}>
              {unfolded ? 'Show fewer' : `Show all ${rows.length}`}
            </Button>
          )}
          {rows.length === 0 && (
            <p className={`text-meta ${required ? 'text-error' : 'text-muted'}`} {...{ [`data-${hook}-project-none`]: true }}>
              {required ? 'Pick at least one.' : `No projects picked, so ${name} has none of its own. It does not go back to all projects.`}
            </p>
          )}
          {listed.length === 0 ? (
            loaded && <p className="text-meta text-muted">Add a project to Seshboard first.</p>
          ) : (
            <ProjectMultiSelect projects={listed} picked={picked} onChange={onPicked} label={`Add a project for ${name}`} search="Find a project" action="Add project" dataAttrs={{ [`data-${hook}-project-picker`]: true }} />
          )}
        </div>
      )}
    </div>
  );
}
