import { ChevronDown, Search, X } from 'lucide-react';
import { useState } from 'react';
import type { Trigger } from '@seshboard/protocol/client';
import { FACETS, FACET_NAME, GROUPS, SORTS, STATUS_NAME, facetOptions, isFiltered, type Facet, type ListContext, type StatusFilter } from '../../state/triggersList.ts';
import { useTriggersView } from '../../state/triggersViewStore.ts';
import { Menu, type MenuEntry } from '../Menu.tsx';
import { Button } from '../ui/Button.tsx';
import { FIELD } from '../ui/fieldStyles.ts';

/** A chip that opens a menu of values; set, it says which and has a × to clear it. */
function Chip({ name, summary, entries, hook, onClear }: { name: string; summary: string | null; entries: MenuEntry[]; hook: string; onClear?(): void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const set = summary !== null;
  return (
    <span className={`inline-flex h-7 max-w-64 items-center rounded-full border text-ui ${set ? 'border-accent-ink/40 bg-accent/10 text-text' : 'border-edge text-muted hover:bg-border/45 hover:text-text'}`} data-triggers-chip={hook} data-set={set || undefined}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={!!menu}
        className="flex h-full min-w-0 items-center gap-1 rounded-full pr-2 pl-3"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setMenu({ x: rect.left, y: rect.bottom + 4 });
        }}
      >
        <span className="min-w-0 truncate">{set ? `${name}: ${summary}` : name}</span>
        {!set && <ChevronDown size={12} className="shrink-0" aria-hidden />}
      </button>
      {set && onClear && (
        <button type="button" aria-label={`Clear ${name}`} className="mr-1 flex size-5 items-center justify-center rounded-full hover:bg-border/60" onClick={onClear} data-triggers-chip-clear={hook}>
          <X size={11} aria-hidden />
        </button>
      )}
      {menu && <Menu x={menu.x} y={menu.y} width={240} label={name} entries={entries} onClose={() => setMenu(null)} />}
    </span>
  );
}

/** A button with a menu of one choice among several ("Group by: Project"). */
function ChoiceButton({ label, value, options, onPick, hook }: { label: string; value: string; options: ReadonlyArray<{ value: string; label: string }>; onPick(value: string): void; hook: string }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const current = options.find((o) => o.value === value)?.label ?? '';
  return (
    <>
      <Button
        icon={undefined}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setMenu({ x: rect.right - 200, y: rect.bottom + 4 });
        }}
        data-triggers-choice={hook}
        data-value={value}
      >
        {label}: {current}
        <ChevronDown size={13} aria-hidden />
      </Button>
      {menu && <Menu x={menu.x} y={menu.y} width={200} label={label} entries={options.map((o) => ({ label: o.label, checked: o.value === value, data: { [`data-triggers-${hook}`]: o.value }, onSelect: () => onPick(o.value) }))} onClose={() => setMenu(null)} />}
    </>
  );
}

/**
 * Under the header: search, the filter chips (Status, then Priority, Source, Account, Provider, Model, Starts and Repository
 * while there is more than one of them), Group by and Sort. All of it is remembered (`useTriggersView`).
 */
export function TriggersToolbar({ triggers, ctx }: { triggers: readonly Trigger[]; ctx: ListContext }) {
  const view = useTriggersView();
  const { filter } = view;
  const status = (value: StatusFilter): MenuEntry => ({ label: STATUS_NAME[value], checked: filter.status === value, data: { 'data-triggers-status': value }, onSelect: () => view.setStatus(value) });
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 px-6 py-3 @max-[860px]:px-4" data-triggers-toolbar>
      <label className={`${FIELD} no-drag flex h-7 w-56 min-w-0 items-center gap-1.5 px-2.5 text-ui text-muted`}>
        <Search size={13} className="shrink-0" aria-hidden />
        <input
          type="search"
          value={filter.search}
          onChange={(e) => view.setSearch(e.target.value)}
          placeholder="Find a trigger"
          aria-label="Find a trigger"
          className="min-w-0 flex-1 bg-transparent text-text outline-none placeholder:text-faint"
          data-triggers-search
        />
      </label>
      <Chip name="Status" summary={filter.status === 'all' ? null : STATUS_NAME[filter.status]} hook="status" entries={(['all', 'needs-you', 'paused', 'off'] as const).map(status)} onClear={() => view.setStatus('all')} />
      {FACETS.map((facet: Facet) => {
        const options = facetOptions(triggers, facet, ctx);
        const picked = filter.facets[facet] ?? [];
        // A facet with one value tells nothing, unless it is picked (so it can be cleared).
        if (options.length < 2 && picked.length === 0 && facet !== 'priority' && facet !== 'source' && facet !== 'account' && facet !== 'model' && facet !== 'starts') return null;
        const labels = picked.map((key) => options.find((o) => o.key === key)?.label ?? key);
        return (
          <Chip
            key={facet}
            name={FACET_NAME[facet]}
            summary={picked.length ? labels.join(', ') : null}
            hook={facet}
            onClear={() => view.clearFacet(facet)}
            entries={
              options.length
                ? options.map((o) => ({ label: o.label, hint: String(o.count), checkbox: true, checked: picked.includes(o.key), keepOpen: true, data: { 'data-triggers-facet': `${facet}:${o.key}` }, onSelect: () => view.toggleFacet(facet, o.key) }))
                : [{ note: 'Nothing to pick yet.', tone: 'faint' as const }]
            }
          />
        );
      })}
      {isFiltered(filter) && (
        <button type="button" className="text-ui text-muted hover:text-text hover:underline" onClick={() => view.clearFilters()} data-triggers-clear-filters>
          Clear filters
        </button>
      )}
      <span className="flex-1" />
      <ChoiceButton label="Group by" value={view.groupBy} options={GROUPS} onPick={(v) => view.setGroupBy(v as typeof view.groupBy)} hook="group" />
      <ChoiceButton label="Sort" value={view.sortBy} options={SORTS} onPick={(v) => view.setSortBy(v as typeof view.sortBy)} hook="sort" />
    </div>
  );
}
