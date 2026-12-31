import { Check, ChevronDown, Plus, Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useProjects } from '../../state/projectsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Highlight } from '../ui/Highlight.tsx';
import { Popover } from '../ui/Popover.tsx';
import { filterOptions } from '../ui/selectFilter.ts';

export interface PickerProject {
  root: string;
  name: string;
}

/** The button's text: the project, how many are picked, or what to do. */
export function pickerSummary(projects: PickerProject[], picked: string[], empty = 'Choose projects'): string {
  if (picked.length === 0) return empty;
  if (picked.length === 1) return projects.find((p) => p.root === picked[0])?.name ?? 'One project';
  return `${picked.length} projects`;
}

/**
 * A dropdown of projects where you pick several (a prompt for more than one project, the projects a companion reaches).
 * It looks like the project Select on a project's page: each project with its icon, and a check on the ones picked. It
 * stays open while you pick; Escape or a click outside closes it. With `search`, a field over the list filters it by
 * name, as Select's does: the arrow keys move and Enter picks or unpicks the row highlighted. `action` makes it a plain
 * button with those words, for a place that lists the picks itself.
 */
export function ProjectMultiSelect({ projects, picked, onChange, label, search, placeholder, action, className = 'w-full', dataAttrs }: { projects: PickerProject[]; picked: string[]; onChange(roots: string[]): void; label: string; search?: string; placeholder?: string; action?: string; className?: string; dataAttrs?: Record<`data-${string}`, string | boolean | undefined> }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const infos = useProjects((s) => s.projects);
  const [open, setOpen] = useState<{ x: number; y: number; width: number } | null>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const toggle = (root: string) => onChange(picked.includes(root) ? picked.filter((r) => r !== root) : [...picked, root]);
  const options = useMemo(() => projects.map((p) => ({ ...p, label: p.name })), [projects]);
  const shown = useMemo(() => filterOptions(options, search ? query : ''), [options, search, query]);
  const index = Math.min(active, Math.max(0, shown.length - 1));
  const icon = (project: PickerProject) => <ProjectIcon project={infos.get(project.root)} root={project.root} name={project.name} />;
  const only = picked.length === 1 ? projects.find((p) => p.root === picked[0]) : undefined;

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (shown.length) setActive((index + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const row = shown[index]?.option;
      if (row) toggle(row.root);
    }
  };
  const show = () => {
    if (open) return setOpen(null);
    const rect = buttonRef.current!.getBoundingClientRect();
    setQuery('');
    setActive(0);
    setOpen({ x: rect.left, y: rect.bottom + 4, width: Math.max(rect.width, 220) });
  };
  return (
    <>
      {action ? (
        <Button ref={buttonRef} size="sm" className="self-start" icon={<Plus size={13} aria-hidden />} aria-haspopup="listbox" aria-expanded={open !== null} aria-label={label} onClick={show} data-prompt-projects {...dataAttrs}>
          {action}
        </Button>
      ) : (
        <button
          ref={buttonRef}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open !== null}
          aria-label={label}
          onClick={show}
          className={`${FIELD} no-drag flex h-7 items-center gap-1.5 px-2.5 text-left text-ui text-text ${className}`}
          data-prompt-projects
          {...dataAttrs}
        >
          {only && <span className="flex shrink-0 items-center">{icon(only)}</span>}
          <span className="min-w-0 flex-1 truncate">{pickerSummary(projects, picked, placeholder)}</span>
          <ChevronDown size={12} aria-hidden className="shrink-0 text-muted" />
        </button>
      )}
      {open && (
        <Popover x={open.x} y={open.y} minWidth={open.width} onClose={() => setOpen(null)} anchor={buttonRef} className="max-w-[min(32rem,calc(100vw-16px))]">
          {search && (
            <div className="px-2 pt-0.5 pb-1.5">
              <label className="field flex h-7 items-center gap-2 px-2.5 text-ui">
                <Search size={13} className="shrink-0 text-faint" aria-hidden />
                <input
                  autoFocus
                  role="combobox"
                  aria-expanded
                  aria-controls={id}
                  aria-autocomplete="list"
                  aria-activedescendant={shown[index] ? `${id}-${index}` : undefined}
                  aria-label={search}
                  placeholder={search}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onKey}
                  className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint"
                  data-project-multi-search
                />
              </label>
            </div>
          )}
          <div ref={listRef} id={id} role="listbox" aria-label={label} aria-multiselectable className="max-h-72 overflow-y-auto">
            {search && shown.length === 0 && <p className="px-3 py-1 text-ui text-muted">Nothing matches.</p>}
            {shown.map(({ option: project, indices }, i) => (
              <div
                key={project.root}
                id={`${id}-${i}`}
                role="option"
                aria-selected={picked.includes(project.root)}
                data-index={i}
                onMouseEnter={() => setActive(i)}
                // Keep the focus in the search field, so the keys still filter after a click.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => toggle(project.root)}
                className={`flex cursor-default items-center gap-2 px-3 py-1 text-ui text-text ${i === index ? 'bg-accent/15' : ''}`}
                data-prompt-project={project.root}
                data-prompt-project-name={project.name}
              >
                <span className="flex w-4 shrink-0 justify-center">{icon(project)}</span>
                <Highlight className="min-w-0 flex-1 truncate" text={project.name} indices={indices} mark="font-semibold text-accent-ink" />
                <Check size={12} aria-hidden className={`shrink-0 text-accent-ink ${picked.includes(project.root) ? '' : 'invisible'}`} />
              </div>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}
