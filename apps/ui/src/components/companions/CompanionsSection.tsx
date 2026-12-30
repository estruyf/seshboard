import { panelStateLine } from '@seshboard/protocol/client';
import { MoreHorizontal, Plus } from 'lucide-react';
import { useMemo, useState, type ComponentProps, type KeyboardEvent, type MouseEvent } from 'react';
import type { Computer } from '@seshboard/protocol/client';
import { companionProjectsLine, inCompanionOrder, railPinCount, railPinKeys, railPinned, type NamedCompanion } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useCanvasPanels } from '../../state/canvasPanelStore.ts';
import { companionAvatarState, companionRowState, companionsFoldSummary, type CompanionsFoldSummary } from '../../state/companions.ts';
import { useSidebarSections } from '../../state/sidebarSectionsStore.ts';
import { formatKeys, matches, shortcutById } from '../../lib/shortcuts.ts';
import { moveCompanionTo, resetCompanionOrder, useCompanionOrder } from '../../state/companionOrder.ts';
import { moveTarget } from '../../state/queue.ts';
import { SectionHeader } from '../ui/SectionHeader.tsx';
import { useComputers } from '../../state/computersStore.ts';
import { pinOf, remoteCompanionEntries, remoteCompanionState, type RemoteCompanionEntry } from '../../state/remoteCompanions.ts';
import { useMinimal, usePreferences } from '../../state/preferencesStore.ts';
import { useShownRowId } from '../../state/useRemoteRows.ts';
import { openRailRemoteCompanion } from './RailCompanions.tsx';
import { ComputerChip } from '../computers/ComputerChip.tsx';
import { openCompanionQuestion } from '../../state/companionNavigation.ts';
import { editCompanion, openCompanion, pinCompanion, pinRemoteCompanion, unpinCompanion, unpinRemoteCompanion, useCompanions } from '../../state/companionsStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import type { RowStatus } from '../../state/sidebarRows.ts';
import { useAsksOf, useCompanionIndicator, useCompanionMotionMode, useStatusOf } from './useCompanionFace.ts';
import { CompanionIndicatorView } from './CompanionIndicatorView.tsx';
import { useSessions } from '../../state/sessionsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { Menu, useMenu, type MenuEntry } from '../Menu.tsx';
import { useQueueDrag } from '../queue/useQueueDrag.ts';
import { useOpenIn } from '../OpenInButton.tsx';
import { Button } from '../ui/Button.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';

/**
 * Companions at the top of the sidebar (#424): one row per companion, with its projects and how it and the sessions it
 * started are doing. A click opens its session; its menu edits it, opens its notes or deletes it. Shown once there is
 * a companion; New companion is in the palette and the + on the section's heading. Its heading folds it like the list's
 * sections (saved with theirs); folded, the heading counts the companions and marks those that need you, work or have a
 * new reply. Drag a row, or ⌥↑ ⌥↓ on it, to put them in your own order, other computers' among them
 * (`state/companionOrder.ts`): then they stay put whatever they are doing.
 */
export function CompanionsSection() {
  const companions = useCompanions((s) => s.companions);
  // Its own chat is not in the list: its status comes from its host and cards (`useStatusOf`).
  const statusOf = useStatusOf();
  const asksOf = useAsksOf();
  // Other computers' companions, under this computer's: those of the computers the sidebar follows (#424).
  const computers = useComputers((s) => s.status?.computers ?? NO_COMPUTERS);
  const lists = useComputers((s) => s.lists);
  const hidden = useComputers((s) => s.hidden);
  const remote = useMemo(() => remoteCompanionEntries(computers, lists, hidden), [computers, lists, hidden]);
  const open = useSidebarSections((s) => s.open.companions);
  const minimal = useMinimal();
  // What the folded header says, so a companion that needs you stays in sight.
  const summary = useMemo(
    () =>
      companionsFoldSummary([
        ...companions.map((c) => ({ own: c.sessionId ? statusOf(c.sessionId) : undefined, hasSession: c.sessionId !== null, started: c.started.map((s) => statusOf(s.sessionId)), asks: asksOf(c) })),
        ...remote.map((entry) => ({ own: entry.own, hasSession: entry.rowId !== null, started: entry.started, asks: entry.asks, offline: entry.offline })),
      ]),
    [companions, remote, statusOf, asksOf],
  );
  const order = useCompanionOrder();
  const rows = useMemo(
    () => inCompanionOrder<SectionRow>([...companions.map((c) => ({ key: c.id, name: c.name, companion: c })), ...remote.map((entry) => ({ key: entry.key, name: entry.name, entry }))], order, (row) => row.key),
    [companions, remote, order],
  );
  const keys = rows.map((row) => row.key);
  const [announcement, setAnnouncement] = useState('');
  const move = (key: string, to: number) => {
    moveCompanionTo(keys, key, to);
    setAnnouncement(`${rows.find((row) => row.key === key)?.name} moved to position ${to + 1} of ${keys.length}`);
  };
  const drag = useQueueDrag({ ids: () => keys, move, mime: 'application/x-seshboard-companion' });
  if (!companions.length && !remote.length) return null;
  const toggle = (all: boolean) => {
    const sections = useSidebarSections.getState();
    if (all) sections.toggleAll('companions');
    else sections.toggle('companions');
  };
  // ← → close and open it, as on the list's section headers.
  const onKeyDown = (event: KeyboardEvent) => {
    if (!(event.target as HTMLElement).closest('[data-companions-toggle]') || !matches(event.nativeEvent, 'sidebar.section-toggle')) return;
    event.preventDefault();
    useSidebarSections.getState().setOpen('companions', event.key === 'ArrowRight');
  };
  /** ⌥↑ ⌥↓ on a row: it moves, and keeps the focus where it lands. */
  const onRowKeyDown = (event: KeyboardEvent, key: string) => {
    if (!matches(event.nativeEvent, 'companions.move')) return;
    event.preventDefault();
    const to = moveTarget(keys, key, event.key === 'ArrowUp' ? -1 : 1);
    if (to === null) return;
    move(key, to);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-sidebar-companions] [data-companion-key="${CSS.escape(key)}"]`)?.focus());
  };
  /** Move up, Move down and the way back to the default, in every row's menu. */
  const orderEntries = (key: string): MenuEntry[] => {
    const step = (label: string, by: -1 | 1, hint: string, data: string): MenuEntry => {
      const to = moveTarget(keys, key, by);
      return { label, hint: formatKeys(hint), disabled: to === null, onSelect: () => to !== null && move(key, to), data: { 'data-companion-move': data } };
    };
    return [
      ...(keys.length > 1 ? [step('Move up', -1, MOVE_UP, 'up'), step('Move down', 1, MOVE_DOWN, 'down')] : []),
      ...(order ? [{ label: 'Use the default order', onSelect: resetCompanionOrder, data: { 'data-companion-order-reset': true } }] : []),
    ];
  };
  const place = (key: string): RowPlace => ({ key, drag: keys.length > 1 ? drag.props(key) : null, dragging: drag.dragging === key, mark: drag.markFor(key), onKeyDown: (event) => onRowKeyDown(event, key), menu: () => orderEntries(key) });
  return (
    <section aria-label="Companions" className="shrink-0 px-2 pb-1.5" data-sidebar-companions data-open={open}>
      <div className="group/companions-head flex h-7 items-center pr-1 pl-3">
        <SectionHeader
          count={minimal ? null : summary.count}
          toggle={{ expanded: open, leading: true, onToggle: (event) => toggle(event.altKey), data: { 'data-companions-toggle': true, 'data-open': open } }}
          onKeyDown={onKeyDown}
          action={
            <>
              {!open && <FoldSummary summary={summary} minimal={minimal} />}
              {/* Shown while the pointer is on the heading or focus is inside it, as a project row's buttons are. A screen
                  without hover (touch) always shows it. */}
              <span className={`${open || !hasMarks(summary) ? 'ml-auto' : ''} opacity-0 group-hover/companions-head:opacity-100 group-focus-within/companions-head:opacity-100 [@media(hover:none)]:opacity-100`} data-companion-new-reveal>
                <Button variant="quiet" size="sm" iconOnly icon={<Plus size={14} aria-hidden />} aria-label="New companion…" data-tooltip="New companion…" onClick={() => useCompanions.getState().edit('new')} data-companion-new />
              </span>
            </>
          }
          className="h-[22px] min-w-0 flex-1"
        >
          Companions
          {minimal && <span className="font-normal tracking-normal text-faint tabular-nums">{summary.count}</span>}
        </SectionHeader>
      </div>
      {open && (
        <ul className="flex flex-col">
          {rows.map((row) =>
            row.companion ? <CompanionRow key={row.key} companion={row.companion} statusOf={statusOf} place={place(row.key)} /> : <RemoteCompanionRow key={row.key} entry={row.entry} place={place(row.key)} />,
          )}
        </ul>
      )}
      <p role="status" aria-live="polite" className="sr-only" data-companions-announcement>
        {announcement}
      </p>
    </section>
  );
}

/** A companion here, or one on another computer, by its key in the order. */
type SectionRow = { key: string; name: string } & ({ companion: NamedCompanion; entry?: undefined } | { companion?: undefined; entry: RemoteCompanionEntry });

const [MOVE_UP, MOVE_DOWN] = shortcutById('companions.move').keys as [string, string];

/** What a row needs to take part in the order: its drag, the line where another would land, its keys and its menu's items. */
interface RowPlace {
  key: string;
  /** Null for the only companion: there is nowhere to drag it. */
  drag: Pick<ComponentProps<'li'>, 'draggable' | 'onDragStart' | 'onDragEnd' | 'onDragOver' | 'onDragLeave' | 'onDrop'> | null;
  dragging: boolean;
  mark: 'before' | 'after' | null;
  onKeyDown(event: KeyboardEvent): void;
  menu(): MenuEntry[];
}

/** The line where the dragged companion would land, as in the queue and the projects. */
const DropLine = ({ mark }: { mark: 'before' | 'after' | null }) => mark && <span aria-hidden className={`pointer-events-none absolute inset-x-2 z-10 h-0.5 rounded-full bg-accent-ink ${mark === 'before' ? '-top-px' : '-bottom-px'}`} data-companion-drop={mark} />;

const hasMarks = (summary: CompanionsFoldSummary) => summary.needsYou + summary.working + summary.unread > 0;

/**
 * The folded header's marks: a pulsing pink dot for the companions that need you, a yellow one for those working, the
 * blue unread dot for a new reply. Each is a dot and a number, so it fits a narrow sidebar; the tooltip says the words.
 */
function FoldSummary({ summary, minimal }: { summary: CompanionsFoldSummary; minimal: boolean }) {
  if (!hasMarks(summary)) return null;
  const marks = [
    summary.needsYou > 0 && { key: 'needs-you', n: summary.needsYou, words: `${summary.needsYou} ${summary.needsYou === 1 ? 'needs' : 'need'} you`, dot: 'bg-warn', text: 'text-warn', ping: true },
    summary.working > 0 && { key: 'working', n: summary.working, words: `${summary.working} working`, dot: 'bg-accent-ink', text: 'text-accent-ink', ping: false },
    summary.unread > 0 && { key: 'unread', n: summary.unread, words: `${summary.unread} new ${summary.unread === 1 ? 'reply' : 'replies'}`, dot: 'bg-unread', text: 'text-unread', ping: false },
  ].filter((m) => m !== false);
  return (
    <span className="ml-auto flex shrink-0 items-center gap-2 font-medium tracking-normal normal-case tabular-nums" role="img" aria-label={marks.map((m) => m.words).join(', ')} data-tooltip={marks.map((m) => m.words).join(' · ')} data-companions-summary>
      {marks.map((m) => (
        <span key={m.key} className={`flex items-center gap-1 ${minimal ? 'text-faint' : m.text}`} data-companions-mark={m.key}>
          <span className="relative flex size-2 shrink-0" aria-hidden>
            {m.ping && <span className="absolute inline-flex size-full animate-ping rounded-full bg-warn opacity-60 motion-reduce:animate-none" />}
            <span className={`relative size-2 rounded-full ${m.dot}`} />
          </span>
          {m.n}
        </span>
      ))}
    </span>
  );
}

const NO_COMPUTERS: Computer[] = [];

/** Every pin on the rail as one list of keys (this computer's and others'), joined so the selector stays stable. */
function useRailPinKeys(): string[] {
  const local = useCompanions((s) => railPinned(s.companions).map((c) => c.id).join('\n'));
  const remote = usePreferences((s) => s.prefs.navRailRemoteCompanions);
  return useMemo(() => railPinKeys(local ? local.split('\n') : [], remote), [local, remote]);
}

/**
 * A companion on another computer: its face, state and running count from that computer's list, marked with the
 * computer ("on involv-elio"). A click opens its chat there. While the computer is offline it stays, dimmed, with the
 * last state it had. Its menu pins it to the rail; edit, pause and the rest are on that computer.
 */
function RemoteCompanionRow({ entry, place }: { entry: RemoteCompanionEntry; place: RowPlace }) {
  const selected = useShownRowId() === entry.rowId && entry.rowId !== null;
  const mode = useCompanionMotionMode();
  const { indicator, face, state } = useMemo(() => remoteCompanionState(entry, mode), [entry, mode]);
  const pins = useRailPinKeys();
  const pinned = pins.includes(entry.key);
  const menu = useMenu();
  const line = entry.offline ? `${entry.computerName} is offline` : panelStateLine(face, indicator.running, entry.paused);
  const open = () => {
    openRailRemoteCompanion({ entry, pin: pinOf(entry), computerName: entry.computerName, offline: entry.offline });
  };
  const openMenu = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    menu.openAt(event.clientX, event.clientY);
  };
  return (
    <li className={`group/companion relative ${place.dragging ? 'rounded-lg opacity-60 shadow-lg' : entry.offline ? 'opacity-60' : ''}`} {...place.drag}>
      <DropLine mark={place.mark} />
      <button
        type="button"
        onClick={open}
        onContextMenu={openMenu}
        onKeyDown={place.onKeyDown}
        aria-disabled={!entry.rowId || undefined}
        aria-current={selected || undefined}
        aria-label={`${entry.name}, on ${entry.computerName}, ${line}${state.unread ? ', unread' : ''}`}
        className={`flex w-full min-w-0 items-center gap-2 rounded-lg py-1 pr-8 pl-2.5 text-left aria-disabled:cursor-default ${selected ? 'bg-selected' : 'hover:bg-border/45'}`}
        data-companion-remote-row={entry.name}
        data-companion-key={place.key}
        data-companion-computer={entry.computerId}
        data-companion-state={entry.offline ? 'offline' : (state.status ?? 'none')}
        data-companion-face={face}
        data-companion-unread={state.unread || undefined}
      >
        <CompanionIndicatorView indicator={indicator} unreadDot={false}>
          <CompanionAvatar companion={entry.look} state={face} size={32} labelled={false} loop={!entry.offline} />
        </CompanionIndicatorView>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-body font-semibold text-text">{entry.name}</span>
            {state.unread && !entry.offline && <span className="size-2 shrink-0 rounded-full bg-unread" data-tooltip="New reply" aria-hidden />}
          </span>
          <span className="flex min-w-0 items-center gap-1 text-meta text-muted">
            <ComputerChip name={entry.computerName} computerId={entry.computerId} offline={entry.offline} size="row" className="min-w-0 shrink!">on {entry.computerName}</ComputerChip>
            <span className="truncate">{line}</span>
          </span>
        </span>
      </button>
      <span className="absolute top-5 right-1 -translate-y-1/2 opacity-0 group-hover/companion:opacity-100 group-focus-within/companion:opacity-100">
        <Button
          variant="quiet"
          size="sm"
          iconOnly
          icon={<MoreHorizontal size={14} aria-hidden />}
          aria-label={`More for ${entry.name}`}
          data-tooltip={`More for ${entry.name}`}
          data-companion-remote-menu
          onClick={(event) => menu.openBelow(event.currentTarget)}
        />
      </span>
      {menu.at && (
        <Menu
          x={menu.at.x}
          y={menu.at.y}
          label={entry.name}
          onClose={menu.close}
          entries={[
            ...(entry.rowId && !entry.offline ? [{ label: `Open ${entry.name}`, detail: `Its chat on ${entry.computerName}`, onSelect: open, data: { 'data-companion-remote-open': true } }] : []),
            // As this computer's: three at most on the rail, these and the others together.
            pinned
              ? { label: 'Unpin from rail', onSelect: () => unpinRemoteCompanion(entry.key), data: { 'data-companion-rail-pin': 'unpin' } }
              : { label: 'Pin to rail', end: <span className="text-meta text-faint tabular-nums">{railPinCount(pins)}</span>, onSelect: () => pinRemoteCompanion(pinOf(entry)), data: { 'data-companion-rail-pin': 'pin' } },
            ...place.menu(),
          ]}
        />
      )}
    </li>
  );
}

/** The sessions waiting on you named under a companion's row; more say how many and open the companion. */
const NEEDS_SHOWN = 2;

function CompanionRow({ companion, statusOf, place }: { companion: NamedCompanion; statusOf: (sessionId: string) => RowStatus | undefined; place: RowPlace }) {
  const selected = useSessions((s) => companion.sessionId !== null && s.selectedId === companion.sessionId);
  const starting = useCompanions((s) => s.starting.has(companion.id));
  const projects = useProjects((s) => s.projects);
  const pinned = useRailPinKeys();
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const openIn = useOpenIn();
  const menu = useMenu();
  const [confirm, setConfirm] = useState(false);
  const asks = useAsksOf()(companion);
  const state = companionRowState(
    companion.sessionId ? statusOf(companion.sessionId) : undefined,
    companion.sessionId !== null,
    [...companion.started].sort((a, b) => a.startedAt - b.startedAt).map((s) => ({ sessionId: s.sessionId, title: s.title, status: statusOf(s.sessionId) })),
    asks,
  );
  // A renamed session goes by its name now; only the waiting ones' titles are read, so other sessions don't redraw it.
  const needTitles = useSessions((s) => state.needs.map((n) => s.sessions.get(n.sessionId)?.title ?? n.title).join('\n')).split('\n');
  const where = companionProjectsLine(companion.projects, (root) => projects.get(root)?.name ?? root.split(/[\\/]/).filter(Boolean).pop() ?? root);
  const face = companionAvatarState(companion, statusOf, starting, asks);
  const indicator = useCompanionIndicator(companion, statusOf);
  const line = panelStateLine(face, indicator.running, companion.paused) + (state.unread ? ' · New reply' : '');
  const openMenu = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    menu.openAt(event.clientX, event.clientY);
  };
  return (
    <li className={`group/companion relative ${place.dragging ? 'rounded-lg opacity-60 shadow-lg' : ''}`} {...place.drag}>
      <DropLine mark={place.mark} />
      <button
        type="button"
        onClick={() => void openCompanion(companion.id, true)}
        onContextMenu={openMenu}
        onKeyDown={place.onKeyDown}
        aria-busy={starting || undefined}
        aria-current={selected || undefined}
        aria-label={`${companion.name}, ${where}, ${line}${state.unread ? ', unread' : ''}`}
        className={`flex w-full min-w-0 items-center gap-2 rounded-lg py-1 pr-8 pl-2.5 text-left ${selected ? 'bg-selected' : 'hover:bg-border/45'}`}
        data-companion-row={companion.name}
        data-companion-key={place.key}
        data-companion-state={state.status ?? 'none'}
        data-companion-face={face}
        data-companion-unread={state.unread || undefined}
      >
        {/* Its face, moving with its state as the Animations setting says; its name and state are in the text beside it. */}
        {/* Its ring (working, needs you) and the count of sessions it runs; the unread dot is beside its name here. */}
        <CompanionIndicatorView indicator={indicator} unreadDot={false}>
          <CompanionAvatar companion={companion} state={face} size={32} labelled={false} loop />
        </CompanionIndicatorView>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-body font-semibold text-text">{companion.name}</span>
            {/* A reply you haven't read: the blue dot of an unread session. */}
            {state.unread && <span className="size-2 shrink-0 rounded-full bg-unread" data-tooltip="New reply" aria-hidden data-companion-unread-dot />}
          </span>
          <span className="truncate text-meta text-muted">
            {where} · {line}
          </span>
        </span>
      </button>
      {/* A session it started that waits on you (a permission, a question): named here, one click away. */}
      {state.needs.length > 0 && (
        <ul className="flex flex-col pb-0.5 pl-[3.25rem]">
          {state.needs.slice(0, NEEDS_SHOWN).map((n, i) => (
            <li key={n.sessionId}>
              {/* Its thread in the chat, at the question, to answer there. */}
              <button type="button" onClick={() => void openCompanionQuestion(companion.id, n.sessionId)} className="flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left hover:bg-border/45" data-companion-needs={n.sessionId}>
                <span className="relative flex size-2 shrink-0" aria-hidden>
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-warn opacity-60" />
                  <span className="relative size-2 rounded-full bg-warn" />
                </span>
                <span className="min-w-0 truncate text-meta text-warn">{needTitles[i] ?? n.title} needs you</span>
              </button>
            </li>
          ))}
          {state.needs.length > NEEDS_SHOWN && (
            <li>
              <button type="button" onClick={() => void openCompanion(companion.id)} className="w-full rounded-md px-1.5 py-0.5 text-left text-meta text-muted hover:bg-border/45" data-companion-needs-more>
                {state.needs.length - NEEDS_SHOWN} more need you
              </button>
            </li>
          )}
        </ul>
      )}
      <span className="absolute top-5 right-1 -translate-y-1/2 opacity-0 group-hover/companion:opacity-100 group-focus-within/companion:opacity-100">
        <Button
          variant="quiet"
          size="sm"
          iconOnly
          icon={<MoreHorizontal size={14} aria-hidden />}
          aria-label={`More for ${companion.name}`}
          data-tooltip={`More for ${companion.name}`}
          data-companion-menu
          onClick={(event) => menu.openBelow(event.currentTarget)}
        />
      </span>
      {menu.at && (
        <Menu
          x={menu.at.x}
          y={menu.at.y}
          label={companion.name}
          onClose={menu.close}
          entries={[
            { label: `Message ${companion.name}`, onSelect: () => void openCompanion(companion.id, true), data: { 'data-companion-message': true } },
            { label: 'Edit…', onSelect: () => editCompanion(companion.id), data: { 'data-companion-edit': true } },
            {
              label: companion.paused ? 'Resume' : 'Pause',
              detail: companion.paused ? undefined : 'It starts no sessions until you resume it',
              onSelect: () => void client?.call('companions.setPaused', { id: companion.id, paused: !companion.paused }).catch((e: Error) => toast(`Could not ${companion.paused ? 'resume' : 'pause'} ${companion.name}: ${e.message}`)),
              data: { 'data-companion-pause': companion.paused ? 'resume' : 'pause' },
            },
            // Pinned, its face stays on the rail; three at most ("2 of 3": how full the rail is).
            companion.pinnedToRail
              ? { label: 'Unpin from rail', onSelect: () => unpinCompanion(companion.id), data: { 'data-companion-rail-pin': 'unpin' } }
              : {
                  label: 'Pin to rail',
                  end: <span className="text-meta text-faint tabular-nums">{railPinCount(pinned)}</span>,
                  onSelect: () => pinCompanion(companion.id),
                  data: { 'data-companion-rail-pin': 'pin' },
                },
            ...place.menu(),
            // Its folder: the index (notes.md) and the topic files (notes/).
            { label: 'Open notes', onSelect: () => void openIn(companion.folder).catch((e: Error) => toast(`Could not open the notes: ${e.message}`)), data: { 'data-companion-notes': true } },
            'separator',
            { label: 'Use as an app on your phone…', onSelect: () => useCompanions.getState().setPhoneApp(companion.id), data: { 'data-companion-phone-app': true } },
            { label: 'Delete…', danger: true, onSelect: () => setConfirm(true), data: { 'data-companion-delete': true } },
          ]}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title={`Delete ${companion.name}?`}
          body={`${companion.name} stops starting sessions. Its conversation, its notes and the sessions it started stay where they are.`}
          confirmLabel="Delete"
          danger
          data={{ 'data-companion-delete-confirm': true }}
          onClose={() => setConfirm(false)}
          onConfirm={async () => {
            if (!client) throw new Error('Not connected to the engine');
            await client.call('companions.remove', { id: companion.id });
            // Its canvas ran beside its chat: with the companion gone, nothing shows it any more.
            if (companion.sessionId) useCanvasPanels.getState().closeAll(companion.sessionId);
          }}
        />
      )}
    </li>
  );
}
