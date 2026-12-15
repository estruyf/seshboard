import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { filterTargets, targetSummary, type TargetOption } from '../lib/payload.ts';

/**
 * Where to send: a button with the choice, which opens a search field over the list of sessions and projects. Type to
 * filter, ↑ and ↓ to move, ↩ to pick, Esc to close without changing it.
 */
export function TargetPicker({ options, value, onChange, loading }: { options: readonly TargetOption[]; value: string | null; onChange(value: string): void; loading: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [projectsOnly, setProjectsOnly] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);

  const chosen = options.find((o) => o.value === value) ?? null;
  const projects = useMemo(() => options.filter((option) => option.group === 'new'), [options]);
  const shown = useMemo(() => {
    if (projectsOnly) return filterTargets(projects, query);
    if (query.trim()) return filterTargets(options, query);
    return options.filter((option) => option.group === 'sessions');
  }, [options, projects, projectsOnly, query]);
  const offerNew = !projectsOnly && !query.trim() && projects.length > 0;
  const count = shown.length + Number(offerNew);

  // Opening starts on the current choice; typing starts on the first match.
  useEffect(() => {
    if (!open) {
      if (restoreFocus.current) button.current?.focus();
      restoreFocus.current = false;
      return;
    }
    setActive(chosen?.group === 'new' ? shown.length : Math.max(0, shown.findIndex((o) => o.value === value)));
    search.current?.focus();
    // Only when it opens: the list changes as you type.
  }, [open]);
  useEffect(() => {
    if (open) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const close = (restore = true) => {
    restoreFocus.current = restore;
    setOpen(false);
    setProjectsOnly(false);
    setQuery('');
  };
  const pick = (option: TargetOption | undefined) => {
    if (!option) return;
    onChange(option.value);
    close();
  };
  const start = () => {
    const matched = projects.find((project) => project.tag === 'This page');
    if (matched || projects.length === 1) return pick(matched ?? projects[0]);
    setProjectsOnly(true);
    setActive(Math.max(0, projects.findIndex((o) => o.value === value)));
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') setActive((i) => Math.max(0, Math.min(count - 1, i + 1)));
    else if (event.key === 'ArrowUp') setActive((i) => Math.max(0, i - 1));
    else if (event.key === 'Enter') {
      if (offerNew && active === shown.length) start();
      else pick(shown[active]);
    }
    else if (event.key === 'Escape') close();
    else return;
    // Esc would close the whole popup.
    event.preventDefault();
    event.stopPropagation();
  };

  if (!open) {
    return (
      <button
        ref={button}
        type="button"
        className="flex h-11 w-full items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-left hover:border-faint disabled:opacity-50"
        disabled={options.length === 0}
        aria-label={`Session: ${chosen ? targetSummary(chosen) : 'Choose a session'}`}
        aria-haspopup="listbox"
        aria-expanded={false}
        onClick={() => setOpen(true)}
        data-target-picker
      >
        {chosen ? <Option option={chosen} closed /> : loading ? 'Loading…' : options.length ? 'Choose a session' : 'No sessions or projects'}
        <span aria-hidden className="text-muted">
          ▾
        </span>
      </button>
    );
  }

  return (
    <div className="grid gap-1 rounded-md border border-border bg-card p-1" onKeyDown={onKeyDown} onBlur={() => close(false)} data-target-picker-open>
      <input
        ref={search}
        type="search"
        className="h-7 w-full rounded border border-border bg-bg px-2 text-ui text-text placeholder:text-faint focus-visible:border-accent-ink"
        placeholder={projectsOnly ? 'Choose a project' : 'Find a session'}
        aria-label={projectsOnly ? 'Choose a project' : 'Find a session'}
        value={query}
        onChange={(event) => { setQuery(event.target.value); setActive(0); }}
        role="combobox"
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={active < count ? `${listId}-${active}` : undefined}
        aria-autocomplete="list"
        data-target-search
      />
      <ul ref={list} id={listId} role="listbox" aria-label={projectsOnly ? 'Projects' : 'Sessions and projects'} className="max-h-60 overflow-y-auto">
        {count === 0 && <li role="presentation" className="px-2 py-3 text-center text-muted">Nothing matches.</li>}
        {shown.map((option, index) => (
          <li key={option.value} id={`${listId}-${index}`} role="option" aria-selected={option.value === value}
            data-index={index} data-target-option={option.value}
            className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 ${index === active ? 'bg-text/10' : ''}`}
            onMouseMove={() => setActive(index)} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(option)}>
            {projectsOnly ? <span className="min-w-0 flex-1 truncate" title={option.detail}>{option.label}</span> : <Option option={option} />}
            {option.value === value && <span aria-hidden className="text-accent-ink">✓</span>}
          </li>
        ))}
        {offerNew && (
          <li id={`${listId}-${shown.length}`} role="option" aria-selected={chosen?.group === 'new'} data-index={shown.length} data-new-for-page
            className={`sticky bottom-0 cursor-pointer border-t border-border bg-card px-2 py-2 font-semibold text-accent-ink ${active === shown.length ? 'outline-1 -outline-offset-1 outline-accent-ink' : ''}`}
            onMouseMove={() => setActive(shown.length)} onMouseDown={(event) => event.preventDefault()} onClick={start}>
            + New session for this page
            {chosen?.group === 'new' && <span aria-hidden className="float-right">✓</span>}
          </li>
        )}
      </ul>
    </div>
  );
}

function Option({ option, closed = false }: { option: TargetOption; closed?: boolean }) {
  const project = option.group === 'new';
  const state = option.tag ?? option.status;
  const detail = closed ? [state, option.agent] : [option.detail, state?.toLowerCase()];
  const tone = option.status === 'needs-you' || option.status === 'error' ? 'bg-warn' : option.tag || option.status === 'working' ? 'bg-accent' : 'bg-faint';
  return (
    <>
      {!project && <span aria-hidden className={`size-2 shrink-0 rounded-full ${tone}`} />}
      <span className="grid min-w-0 flex-1 leading-4" title={targetSummary(option)}>
        <span className={`truncate font-semibold ${project && !closed ? 'text-accent-ink' : ''}`}>
          {project && !closed ? option.tag ? '+ New session for this page' : `+ ${targetSummary(option)}` : targetSummary(option)}
        </span>
        <span className="truncate text-meta text-muted">{project ? option.detail : detail.filter(Boolean).join(' · ')}</span>
      </span>
    </>
  );
}
