import { Bell, ChevronRight, Link2, Monitor, MoreHorizontal, User, Users } from 'lucide-react';
import { useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import type { Computer, ComputerNotify } from '@seshboard/protocol/client';
import { contextMenuPoint, isContextMenuKey } from '../../lib/contextMenu.ts';
import { thisComputerName } from '../../lib/platform.ts';
import { useComputers } from '../../state/computersStore.ts';
import { linksWith } from '../../state/orchestrator.ts';
import { useOrchestrators } from '../../state/orchestratorStore.ts';
import { scopeOf, showsOnly, shownList, THIS_COMPUTER, toggleOnly, toggleSource, type ComputerScope } from '../../state/remoteRows.ts';
import { useComputerFilter } from '../../state/useComputerFilter.ts';
import { useSources } from '../../state/useRemoteRows.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Popover } from '../ui/Popover.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { computerFilterSummary, computerStateLine } from './computerFilter.ts';
import { computerTint } from './computerColor.ts';
import { waitingCount } from './computerSessions.ts';

const NONE: Computer[] = [];

/** The status dot of a computer: `ok` connected (`caution` when it sent what this version can't read), `faint` pulsing while connecting, `faint` otherwise. */
const DOT: Record<Computer['state'], string> = { connected: 'bg-ok', connecting: 'bg-faint animate-pulse', offline: 'bg-faint', unpaired: 'bg-faint' };
const STATE: Record<Computer['state'], string> = { connected: 'Connected', connecting: 'Connecting', offline: 'Offline', unpaired: 'Pair it again' };
const SCOPE_LABEL: Record<ComputerScope, string> = { mine: 'Mine', all: 'All' };
/** The notifications choice, as Settings › Remote names it. */
const NOTIFY_LABEL: Record<ComputerNotify, string> = { all: 'All', 'started-here': 'Only mine', 'needs-you': 'Needs you', off: 'Off' };
const ScopeIcon = ({ scope, size }: { scope: ComputerScope; size: number }) => (scope === 'mine' ? <User size={size} aria-hidden className="shrink-0" /> : <Users size={size} aria-hidden className="shrink-0" />);
/** What Mine keeps, in a sentence: the same rule as the menu's line under its Mine / All. */
const mineLine = () => `Only sessions started from ${thisComputerName().replace(/^This /, 'this ')}, or that you sent a message to from here`;

/** A row's two lines, This Mac's and a paired computer's. */
const ROW = 'flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 hover:bg-border/45';

/**
 * The Computers list in the nav rail's Computers popover (docs/remote-access.md, Other computers): a summary of what
 * the sidebar's computer filter hides, with Show all while it hides anything, then one row per computer, This Mac
 * first. A row's box says whether its sessions are listed; a paired computer's row has its Mine / All and a ⋯ for its
 * menu (what Mine hides, its page, notifications, Show only), which a right-click or Shift+F10 open too. ↑ and ↓ move
 * between the rows. The list scrolls past about eight computers. Only shows with a paired computer. `joined`:
 * Connected to this Mac is right above it, so the two read as one block without a line between.
 */
export function ComputersStrip({ localWaiting, joined = false }: { localWaiting: number; joined?: boolean }) {
  const computers = useComputers((s) => s.status?.computers ?? NONE);
  const lists = useComputers((s) => s.lists);
  const hidden = useComputers((s) => s.hidden);
  const scopes = useComputers((s) => s.scopes);
  const links = useOrchestrators((s) => s.links);
  const sources = useSources();
  const filter = useComputerFilter();
  const [menu, setMenu] = useState<{ computerId: string; x: number; y: number; above: boolean; anchor: HTMLElement | null } | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  if (!computers.length) return null;

  const setShown = (source: string) => useComputers.getState().setHidden(toggleSource(hidden, source));
  /** `toggle`: the ⋯ closes the menu it opened; a right-click or the keys always open it where they are. */
  const openMenu = (computerId: string, at: { x: number; y: number; above: boolean }, anchor: HTMLElement | null, toggle = false) =>
    setMenu((current) => (toggle && current?.computerId === computerId && current.anchor === anchor ? null : { computerId, ...at, anchor }));
  /** From the ⋯ or the keys: above the row, as the popover sits at the bottom of the rail. */
  const menuAt = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    return { x: rect.left, y: rect.top - 6, above: true };
  };
  const pointerAt = (event: ReactMouseEvent<HTMLElement>) => contextMenuPoint({ x: event.clientX, y: event.clientY }, event.currentTarget.getBoundingClientRect(), window.innerHeight);
  // ↑ and ↓ move between the rows' boxes; inside Mine / All they pick, as a segmented control's arrows do.
  const onListKey = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const boxes = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-computer-filter]') ?? [])];
    const at = boxes.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    const next = boxes[at + (event.key === 'ArrowDown' ? 1 : -1)];
    event.preventDefault();
    next?.focus();
  };

  const here = thisComputerName();
  const hereShown = !hidden.has(THIS_COMPUTER);
  const summary = computerFilterSummary(filter.state);

  const remoteRow = (computer: Computer) => {
    const source = computer.id;
    const list = lists.get(source);
    const scope = scopeOf(scopes, source);
    const waiting = waitingCount(list && shownList(list, computer, scope));
    const linked = linksWith(links, source).length;
    const shown = !hidden.has(source);
    const offline = computer.state !== 'connected';
    const dot = computer.state === 'connected' && computer.problem ? 'bg-caution' : DOT[computer.state];
    const stateLine = computer.problem && computer.state === 'connected' ? computer.problem : computerStateLine(computer);
    const mineHides = scope === 'mine' ? (filter.counts.get(source) ?? 0) : 0;
    return (
      <li
        key={source}
        style={computerTint(computer.color)}
        className={ROW}
        data-computer-chip-of={source}
        data-computer-scope={scope}
        onContextMenu={(event) => {
          event.preventDefault();
          openMenu(source, pointerAt(event), event.currentTarget);
        }}
      >
        <Checkbox
          checked={shown}
          onChange={() => setShown(source)}
          tooltip={`${computer.name} · ${stateLine}. ${shown ? 'Its sessions are listed.' : 'Its sessions are hidden.'}`}
          className="min-w-0 flex-1 items-center! rounded-sm"
          dataAttrs={{ 'data-computer-filter': source, 'data-hidden': !shown || undefined }}
        >
          <span className="sr-only">Show sessions from </span>
          <span className={`grid min-w-0 ${shown ? '' : 'opacity-55'}`}>
            <span className="flex min-w-0 items-center gap-1.5 text-ui">
              <Monitor size={13} aria-hidden className={`shrink-0 ${offline ? 'text-faint' : 'text-remote'}`} />
              <span className={`min-w-0 truncate ${offline ? 'text-muted' : 'text-text'}`} data-strip-name>
                {computer.name}
              </span>
              {waiting > 0 && (
                <span className="shrink-0 text-meta font-semibold text-warn tabular-nums">
                  {waiting}
                  <span className="sr-only"> need you</span>
                </span>
              )}
              {linked > 0 && (
                <span className="flex shrink-0 items-center gap-0.5 text-meta text-muted tabular-nums" data-computer-links={linked}>
                  <Link2 size={11} aria-hidden />
                  {linked}
                  <span className="sr-only"> linked</span>
                </span>
              )}
            </span>
            <span className="flex min-w-0 items-center gap-1.5 pl-px text-meta text-muted" data-computer-state-line>
              <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${dot}`} />
              <span className={`min-w-0 truncate ${computer.problem && !offline ? 'text-caution' : ''}`}>
                <span className="sr-only">, </span>
                {stateLine}
                {mineHides > 0 && shown && <span>{` · ${mineHides} hidden`}</span>}
              </span>
            </span>
          </span>
        </Checkbox>
        {computer.state !== 'unpaired' && (
          <SegmentedControl
            mode="radio"
            size="sm"
            label={`Sessions from ${computer.name}`}
            value={scope}
            onChange={(next) => useComputers.getState().setScope(source, next)}
            className="shrink-0"
            segments={(['all', 'mine'] as const).map((value) => ({
              value,
              label: SCOPE_LABEL[value],
              tooltip: value === 'all' ? `Everyone’s sessions on ${computer.name}` : mineLine(),
              data: { 'data-computer-row-scope': value },
            }))}
          />
        )}
        <Button
          variant="quiet"
          size="sm"
          iconOnly
          icon={<MoreHorizontal size={13} aria-hidden />}
          aria-label={`Options for ${computer.name}`}
          aria-haspopup="dialog"
          aria-expanded={menu?.computerId === source}
          onClick={(event) => openMenu(source, menuAt(event.currentTarget), event.currentTarget, true)}
          onKeyDown={(event) => {
            if (!isContextMenuKey(event)) return;
            event.preventDefault();
            openMenu(source, menuAt(event.currentTarget), event.currentTarget);
          }}
          className="shrink-0"
          data-computer-menu-button
        />
      </li>
    );
  };

  return (
    <div className={`relative shrink-0 px-1.5 pb-1 ${joined ? 'pt-0.5' : 'pt-1.5'}`} data-computers-strip data-computers-filtered={filter.state.active || undefined}>
      <div className="flex min-h-6 items-center gap-2 px-1.5 pb-1">
        <p className={`min-w-0 flex-1 text-meta ${filter.state.active ? 'text-muted' : 'text-faint'}`} aria-live="polite" data-computers-summary>
          {summary}
        </p>
        {filter.state.active && (
          <Button variant="secondary" size="sm" onClick={() => useComputers.getState().showAll(computers.map((c) => c.id))} data-tooltip="List every computer’s sessions, each on All" className="shrink-0" data-computers-show-all>
            Show all
          </Button>
        )}
      </div>
      <ul ref={listRef} aria-label="Show sessions from" onKeyDown={onListKey} className="grid max-h-[min(22rem,50vh)] gap-px overflow-y-auto" data-computers-list-rows>
        <li className={ROW} data-computer-chip-of={THIS_COMPUTER}>
          <Checkbox
            checked={hereShown}
            onChange={() => setShown(THIS_COMPUTER)}
            tooltip={`${here}. ${hereShown ? 'Its sessions are listed.' : 'Its sessions are hidden.'}`}
            className="min-w-0 flex-1 items-center! rounded-sm"
            dataAttrs={{ 'data-computer-filter': THIS_COMPUTER, 'data-hidden': !hereShown || undefined }}
          >
            <span className="sr-only">Show sessions from </span>
            <span className={`grid min-w-0 ${hereShown ? '' : 'opacity-55'}`}>
              <span className="flex min-w-0 items-center gap-1.5 text-ui text-text">
                <Monitor size={13} aria-hidden className="shrink-0 text-muted" />
                <span className="min-w-0 truncate">{here}</span>
                {localWaiting > 0 && (
                  <span className="shrink-0 text-meta font-semibold text-warn tabular-nums">
                    {localWaiting}
                    <span className="sr-only"> need you</span>
                  </span>
                )}
              </span>
              <span className="flex items-center gap-1.5 pl-px text-meta text-muted">
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-ok" />
                <span className="sr-only">, </span>
                this computer
              </span>
            </span>
          </Checkbox>
        </li>
        {computers.map(remoteRow)}
      </ul>
      {menu &&
        (() => {
          const computer = computers.find((c) => c.id === menu.computerId);
          if (!computer) return null;
          return (
            <ScopeMenu
              computer={computer}
              scope={scopeOf(scopes, computer.id)}
              hiddenCount={filter.counts.get(computer.id) ?? 0}
              x={menu.x}
              y={menu.y}
              above={menu.above}
              anchor={{ current: menu.anchor }}
              onClose={() => setMenu(null)}
              onOnly={() => {
                setMenu(null);
                if (!showsOnly(sources, hidden, computer.id)) useComputers.getState().setHidden(toggleOnly(sources, hidden, computer.id));
              }}
            />
          );
        })()}
    </div>
  );
}

/**
 * A paired computer's chip menu: its name and state, Sessions in the sidebar (Mine or All, kept per computer), what Mine
 * means and how many it hides, then its notifications (they open Settings › Remote at it) and Show only its sessions.
 */
function ScopeMenu({
  computer,
  scope,
  hiddenCount,
  x,
  y,
  above,
  anchor,
  onClose,
  onOnly,
}: {
  computer: Computer;
  scope: ComputerScope;
  hiddenCount: number;
  x: number;
  y: number;
  above: boolean;
  anchor: { current: HTMLElement | null };
  onClose(): void;
  onOnly(): void;
}) {
  const here = thisComputerName().replace(/^This /, 'this ');
  const hiddenLine = hiddenCount === 0 ? '' : hiddenCount === 1 ? ' 1 other is hidden.' : ` ${hiddenCount} others are hidden.`;
  return (
    <Popover x={x} y={y} above={above} width={272} onClose={onClose} anchor={anchor} role="dialog" aria-label={`Sessions from ${computer.name}`} data-computer-scope-menu={computer.id}>
      <div className="grid gap-0.5 px-2 py-1">
      <div className="flex min-w-0 items-center gap-2 px-1 pb-2 pt-0.5">
        <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${DOT[computer.state]}`} />
        <span className="min-w-0 truncate text-ui font-semibold text-text">{computer.name}</span>
        <span className="shrink-0 text-meta text-faint">{STATE[computer.state]}</span>
      </div>
      <p className="px-1 pb-1 text-meta text-faint">Sessions in the sidebar</p>
      <SegmentedControl
        mode="radio"
        label="Sessions in the sidebar"
        fill
        value={scope}
        onChange={(next) => useComputers.getState().setScope(computer.id, next)}
        segments={(['mine', 'all'] as const).map((value) => ({ value, label: SCOPE_LABEL[value], icon: <ScopeIcon scope={value} size={12} />, data: { 'data-computer-scope-option': value } }))}
      />
      <p className="px-1 pt-2 pb-1 text-meta text-muted" data-computer-scope-line>
        Mine: started from {here}, or that you sent a message to from here.{hiddenLine}
      </p>
      <div aria-hidden className="mx-0.5 my-1.5 h-px bg-border" />
      {/* Its page: state, what each side lets agents do, linked sessions and recent ones (#419). */}
      <button
        type="button"
        onClick={() => {
          onClose();
          useComputers.getState().openPage(computer.id);
        }}
        className="flex items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-ui text-text hover:bg-border/45"
        data-computer-open-page
      >
        <Monitor size={12} aria-hidden className="shrink-0 text-muted" />
        <span className="flex-1">Open page</span>
      </button>
      <button
        type="button"
        onClick={() => {
          onClose();
          useComputers.getState().openNotifications(computer.id);
        }}
        className="flex items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-ui text-text hover:bg-border/45"
        data-computer-scope-notify
      >
        <Bell size={12} aria-hidden className="shrink-0 text-muted" />
        <span className="flex-1">Notifications</span>
        <span className="flex items-center gap-0.5 text-muted">
          {NOTIFY_LABEL[computer.notify]}
          <ChevronRight size={12} aria-hidden />
        </span>
      </button>
      <button type="button" onClick={onOnly} className="rounded-md px-1.5 py-1.5 text-left text-ui text-muted hover:bg-border/45 hover:text-text" data-computer-scope-only>
        Show only {computer.name}’s sessions
      </button>
      </div>
    </Popover>
  );
}
