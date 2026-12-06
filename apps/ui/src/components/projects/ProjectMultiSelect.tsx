import { ChevronDown, Search } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Checkbox } from '../ui/Checkbox.tsx';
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
 * A dropdown of projects where you tick several (a prompt for more than one project, the projects a companion reaches).
 * It stays open while you tick; Escape or a click outside closes it. With `search`, a field over the list filters it
 * by name, as Select's does: Enter ticks or unticks the best match.
 */
export function ProjectMultiSelect({ projects, picked, onChange, label, search, placeholder, className = 'w-full', dataAttrs }: { projects: PickerProject[]; picked: string[]; onChange(roots: string[]): void; label: string; search?: string; placeholder?: string; className?: string; dataAttrs?: Record<`data-${string}`, string | boolean | undefined> }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<{ x: number; y: number; width: number } | null>(null);
  const [query, setQuery] = useState('');
  const toggle = (root: string, on: boolean) => onChange(on ? [...picked, root] : picked.filter((r) => r !== root));
  const options = useMemo(() => projects.map((p) => ({ ...p, label: p.name })), [projects]);
  const shown = useMemo(() => filterOptions(options, search ? query : ''), [options, search, query]);
  const onSearchKey = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const best = shown[0]?.option;
    if (best) toggle(best.root, !picked.includes(best.root));
  };
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open !== null}
        aria-label={label}
        onClick={() => {
          if (open) return setOpen(null);
          const rect = buttonRef.current!.getBoundingClientRect();
          setQuery('');
          setOpen({ x: rect.left, y: rect.bottom + 4, width: Math.max(rect.width, 220) });
        }}
        className={`${FIELD} no-drag flex h-7 items-center gap-1.5 px-2.5 text-left text-ui text-text ${className}`}
        data-prompt-projects
        {...dataAttrs}
      >
        <span className="min-w-0 flex-1 truncate">{pickerSummary(projects, picked, placeholder)}</span>
        <ChevronDown size={12} aria-hidden className="shrink-0 text-muted" />
      </button>
      {open && (
        <Popover x={open.x} y={open.y} width={open.width} onClose={() => setOpen(null)} anchor={buttonRef}>
          {search && (
            <div className="px-2 pt-0.5 pb-1.5">
              <label className="field flex h-7 items-center gap-2 px-2.5 text-ui">
                <Search size={13} className="shrink-0 text-faint" aria-hidden />
                <input autoFocus aria-label={search} placeholder={search} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onSearchKey} className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint" data-project-multi-search />
              </label>
            </div>
          )}
          <div role="group" aria-label={label} className="max-h-60 overflow-y-auto py-1">
            {search && shown.length === 0 && <p className="px-3 py-1 text-ui text-muted">Nothing matches.</p>}
            {shown.map(({ option: project, indices }) => (
              <Checkbox key={project.root} checked={picked.includes(project.root)} onChange={(on) => toggle(project.root, on)} className="w-full px-3 py-1 text-ui hover:bg-border/45" dataAttrs={{ 'data-prompt-project': project.root }}>
                <Highlight className="block truncate" text={project.name} indices={indices} mark="font-semibold text-accent-ink" />
              </Checkbox>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}
