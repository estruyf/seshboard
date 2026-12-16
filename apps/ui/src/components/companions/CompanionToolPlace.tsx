import type { NamedCompanion } from '@seshboard/protocol/client';
import { Folder, NotebookPen, Search } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { useCompanionTools } from '../../state/companionToolsStore.ts';
import { companionToolChoice, companionToolPlaces, type CompanionTool, type ToolPlace } from '../../state/companionTools.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Highlight } from '../ui/Highlight.tsx';
import { Select } from '../ui/Select.tsx';
import { filterOptions } from '../ui/selectFilter.ts';

/*
 * Terminal and Files in a companion's chat (#424): they open in one of the folders it reaches, never its notes folder
 * as a project. With one project they open there; otherwise the panel asks first (`ToolPlacePicker`), and its header
 * keeps a switcher (`ToolPlaceSwitch`). The pick is kept per companion and tool.
 */

/** Where `tool` opens in `companion`'s chat: its folder (null while it asks, or for any other session), its choices and the pick. */
export interface ToolPlaceState {
  /** The folder the tool opens in; null while it asks (or has none). */
  root: string | null;
  places: ToolPlace[];
  /** It asks first: several folders and none picked yet (or it reaches none, and says so). */
  asks: boolean;
  pick(root: string): void;
}

export function useCompanionToolPlace(companion: NamedCompanion | null, tool: CompanionTool): ToolPlaceState | null {
  const listed = useProjects((s) => s.listed);
  const remembered = useCompanionTools((s) => (companion ? s.picks[companion.id]?.[tool] : undefined));
  const places = useMemo(
    () =>
      companion
        ? companionToolPlaces(
            companion,
            listed.filter((p) => p.exists),
            tool,
          )
        : [],
    [companion, listed, tool],
  );
  if (!companion) return null;
  const choice = companionToolChoice(companion, places, remembered);
  return {
    root: choice.kind === 'place' ? choice.root : null,
    places,
    asks: choice.kind !== 'place',
    pick: (root) => useCompanionTools.getState().pick(companion.id, tool, root),
  };
}

function PlaceIcon({ place, size = 14 }: { place: ToolPlace; size?: number }) {
  const project = useProjects((s) => s.projects.get(place.root));
  if (place.kind === 'notes') return <NotebookPen size={size} className="shrink-0 text-muted" aria-hidden />;
  if (place.kind === 'folder') return <Folder size={size} className="shrink-0 text-muted" aria-hidden />;
  return <ProjectIcon project={project} root={place.root} name={place.name} size={size} />;
}

const NOUN: Record<CompanionTool, string> = { terminal: 'terminal', files: 'files' };

/** The panel header's switcher: the folder the tool shows, and the others it can show. */
export function ToolPlaceSwitch({ tool, place, className = '' }: { tool: CompanionTool; place: ToolPlaceState; className?: string }) {
  // One folder and no Notes: nothing to switch to.
  if (place.places.length < 2) return null;
  return (
    <Select<string>
      label={tool === 'terminal' ? 'Project for new terminals' : 'Project'}
      value={place.root ?? ''}
      placeholder="Pick a project"
      onChange={place.pick}
      options={place.places.map((p) => ({ value: p.root, label: p.name, icon: <PlaceIcon place={p} /> }))}
      menuWidth={240}
      search={place.places.length > 6 ? 'Find a project' : undefined}
      className={`h-7 max-w-44 min-w-0 shrink rounded-md px-2 text-ui text-muted hover:bg-border/45 hover:text-text ${className}`}
      dataAttrs={{ 'data-companion-tool-place': tool }}
    />
  );
}

/** What the panel shows before the first pick: the folders, searchable; a pick opens the tool there. */
export function ToolPlacePicker({ tool, place }: { tool: CompanionTool; place: ToolPlaceState }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const options = useMemo(() => place.places.map((p) => ({ place: p, label: p.name, hint: p.root })), [place.places]);
  const shown = useMemo(() => filterOptions(options, query), [options, query]);
  const current = Math.min(active, Math.max(0, shown.length - 1));
  if (place.places.length === 0)
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-ui text-muted" data-companion-tool-picker={tool} data-companion-tool-picker-empty="">
        It reaches no project. Add one to its reach in Settings › Companions.
      </div>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 py-6" data-companion-tool-picker={tool}>
      <div className="flex w-full max-w-80 flex-col gap-2">
        <p className="text-ui text-muted">{tool === 'terminal' ? 'Pick a project to open a terminal in.' : 'Pick a project to show its files.'}</p>
        <label className={`${FIELD} flex h-8 items-center gap-2 px-2.5 text-ui`}>
          <Search size={13} className="shrink-0 text-faint" aria-hidden />
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={shown[current] ? `${listId}-${shown[current].index}` : undefined}
            aria-label="Find a project"
            placeholder="Find a project"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setActive(Math.max(0, Math.min(shown.length - 1, current + (e.key === 'ArrowDown' ? 1 : -1))));
              } else if (e.key === 'Enter' && shown[current]) {
                e.preventDefault();
                place.pick(shown[current].option.place.root);
              }
            }}
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint"
            data-companion-tool-picker-search
          />
        </label>
        <div role="listbox" id={listId} aria-label={`Projects for the ${NOUN[tool]}`} className="flex flex-col">
          {shown.length === 0 && <p className="px-2.5 py-1.5 text-ui text-muted">No project matches.</p>}
          {shown.map(({ option, index, indices }, i) => (
            <div
              key={option.place.root}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={i === current}
              onPointerMove={() => setActive(i)}
              onClick={() => place.pick(option.place.root)}
              className={`flex h-8 cursor-default items-center gap-2 rounded-md px-2.5 text-ui ${i === current ? 'bg-selected text-text' : 'text-muted hover:bg-border/45 hover:text-text'}`}
              data-tooltip={option.place.kind === 'notes' ? undefined : option.place.root}
              data-companion-tool-picker-option={option.place.root}
            >
              <PlaceIcon place={option.place} />
              <Highlight text={option.label} indices={indices} className="min-w-0 truncate" />
              {option.place.kind === 'notes' && <span className="ml-auto shrink-0 text-meta text-faint">Its own folder</span>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
