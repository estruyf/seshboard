import { ChevronRight, Monitor, Plus, Server } from 'lucide-react';
import type { KeyboardEvent, MouseEvent } from 'react';
import type { SidebarListRow } from '../../state/sidebarRows.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useComputerTint } from '../computers/ComputerChip.tsx';
import { newSessionOn } from '../computers/remoteActions.ts';
import { Button } from '../ui/Button.tsx';

/**
 * A computer's header while the sidebar groups by computer: a chevron, a monitor (this computer) or a server (a paired
 * one, in its colour), its name, a dot that says whether it is online, and how many sessions it holds. Under the pointer
 * the count gives way to New session on that computer (none while it is offline). It is a treeitem: ← folds it, → unfolds
 * it, a click or the chevron folds it, ⌥-click folds every computer.
 */
export function ComputerGroupRow({ row, tabbable, onToggle }: { row: Extract<SidebarListRow, { kind: 'computer' }>; tabbable: boolean; onToggle(key: string, all: boolean): void }) {
  const tint = useComputerTint(row.computerId);
  const canStart = !row.offline;
  const newLabel = `New session on ${row.name}`;
  const newHere = () => {
    if (row.computerId) return newSessionOn(row.computerId);
    useSessions.getState().openNewSession();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onToggle(row.key, false);
    }
  };
  const Icon = row.computerId ? Server : Monitor;
  return (
    <div className={`flex h-full items-end ${row.first ? '' : 'pt-1'}`} style={tint}>
      <div
        role="treeitem"
        aria-level={1}
        aria-expanded={row.open}
        aria-label={`${row.name}${row.offline ? ', offline' : ''}, ${row.count} ${row.count === 1 ? 'session' : 'sessions'}${row.open ? '' : ', folded'}`}
        tabIndex={tabbable ? 0 : -1}
        onClick={(event: MouseEvent) => onToggle(row.key, event.altKey)}
        onKeyDown={onKeyDown}
        className="group/project flex h-8 w-full cursor-default items-center gap-2 rounded-lg pr-1.5 pl-2.5 select-none hover:bg-text/5 focus-visible:bg-text/5"
        data-sidebar-project={row.key}
        data-sidebar-computer={row.computerId ?? 'local'}
        data-sidebar-project-folded={row.open ? undefined : true}
      >
        <ChevronRight size={13} className={`shrink-0 text-faint transition-transform ${row.open ? 'rotate-90' : ''}`} aria-hidden />
        <Icon size={15} className={`shrink-0 ${row.computerId && !row.offline ? 'text-remote' : 'text-muted'}`} aria-hidden />
        <span className={`min-w-0 flex-1 truncate text-body font-semibold ${row.offline ? 'text-faint' : 'text-text'}`}>{row.name}</span>
        <span
          className={`size-1.5 shrink-0 rounded-full ${row.offline ? 'bg-faint' : 'bg-ok'}`}
          aria-hidden
          data-tooltip={row.offline ? 'Offline' : 'Online'}
          data-sidebar-computer-state={row.offline ? 'offline' : 'online'}
        />
        <span className={`shrink-0 pr-1 text-ui text-faint tabular-nums ${canStart ? 'group-hover/project:hidden group-focus-within/project:hidden' : ''}`} data-sidebar-project-count>
          {row.count}
        </span>
        {canStart && (
          <span className="hidden shrink-0 items-center group-hover/project:flex group-focus-within/project:flex">
            <Button
              variant="quiet"
              size="sm"
              iconOnly
              tabIndex={-1}
              icon={<Plus size={14} aria-hidden />}
              aria-label={newLabel}
              data-tooltip={newLabel}
              data-sidebar-project-new
              onClick={(event) => {
                event.stopPropagation();
                newHere();
              }}
            />
          </span>
        )}
      </div>
    </div>
  );
}
