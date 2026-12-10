import { MoreHorizontal, Plus } from 'lucide-react';
import { useMemo, useState, type MouseEvent } from 'react';
import type { Computer } from '@seshboard/protocol/client';
import { companionProjectsLine, railPinCount, railPinKeys, railPinned, type NamedCompanion } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { companionAvatarState, companionRowState } from '../../state/companions.ts';
import { useComputers } from '../../state/computersStore.ts';
import { pinOf, remoteCompanionEntries, remoteCompanionState, type RemoteCompanionEntry } from '../../state/remoteCompanions.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { openRow, useShownRowId } from '../../state/useRemoteRows.ts';
import { ComputerChip } from '../computers/ComputerChip.tsx';
import { enterCompanionView } from '../../state/companionViewActions.ts';
import { editCompanion, openCompanion, pinCompanion, pinRemoteCompanion, unpinCompanion, unpinRemoteCompanion, useCompanions } from '../../state/companionsStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import type { RowStatus } from '../../state/sidebarRows.ts';
import { useCompanionIndicator, useCompanionMotionMode, useStatusOf } from './useCompanionFace.ts';
import { CompanionIndicatorView } from './CompanionIndicatorView.tsx';
import { useSessions } from '../../state/sessionsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { Menu, useMenu } from '../Menu.tsx';
import { useOpenIn } from '../OpenInButton.tsx';
import { Button } from '../ui/Button.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';

/**
 * Companions at the top of the sidebar (#424): one row per companion, with its projects and how it and the sessions it
 * started are doing. A click opens its session; its menu edits it, opens its notes or deletes it. Shown once there is
 * a companion; New companion is in the palette and the + on the section's heading.
 */
export function CompanionsSection() {
  const companions = useCompanions((s) => s.companions);
  // Its own chat is not in the list: its status comes from its host and cards (`useStatusOf`).
  const statusOf = useStatusOf();
  // Other computers' companions, under this computer's: those of the computers the sidebar follows (#424).
  const computers = useComputers((s) => s.status?.computers ?? NO_COMPUTERS);
  const lists = useComputers((s) => s.lists);
  const hidden = useComputers((s) => s.hidden);
  const remote = useMemo(() => remoteCompanionEntries(computers, lists, hidden), [computers, lists, hidden]);
  if (!companions.length && !remote.length) return null;
  return (
    <section aria-label="Companions" className="group/companions shrink-0 px-2 pb-1.5" data-sidebar-companions>
      <div className="flex h-7 items-center pr-1 pl-2">
        <h3 className="min-w-0 flex-1 truncate text-meta font-semibold tracking-wide text-faint uppercase">Companions</h3>
        {/* Shown while the pointer is on the section or focus is inside it, as a project row's buttons are. */}
        <span className="opacity-0 group-hover/companions:opacity-100 group-focus-within/companions:opacity-100">
          <Button variant="quiet" size="sm" iconOnly icon={<Plus size={14} aria-hidden />} aria-label="New companion…" data-tooltip="New companion…" onClick={() => useCompanions.getState().edit('new')} data-companion-new />
        </span>
      </div>
      <ul className="flex flex-col">
        {companions.map((c) => (
          <CompanionRow key={c.id} companion={c} statusOf={statusOf} />
        ))}
        {remote.map((entry) => (
          <RemoteCompanionRow key={entry.key} entry={entry} />
        ))}
      </ul>
    </section>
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
function RemoteCompanionRow({ entry }: { entry: RemoteCompanionEntry }) {
  const selected = useShownRowId() === entry.rowId && entry.rowId !== null;
  const mode = useCompanionMotionMode();
  const { indicator, face, state } = useMemo(() => remoteCompanionState(entry, mode), [entry, mode]);
  const pins = useRailPinKeys();
  const pinned = pins.includes(entry.key);
  const menu = useMenu();
  const line = entry.offline ? 'Offline' : entry.paused ? `Paused · ${state.line}` : state.line;
  const open = () => {
    if (entry.rowId) openRow(entry.rowId);
  };
  const openMenu = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    menu.openAt(event.clientX, event.clientY);
  };
  return (
    <li className={`group/companion relative ${entry.offline ? 'opacity-60' : ''}`}>
      <button
        type="button"
        onClick={open}
        onContextMenu={openMenu}
        aria-disabled={!entry.rowId || undefined}
        aria-current={selected || undefined}
        aria-label={`${entry.name}, on ${entry.computerName}, ${line}${state.unread ? ', unread' : ''}`}
        className={`flex w-full min-w-0 items-center gap-2 rounded-lg py-1 pr-8 pl-2.5 text-left aria-disabled:cursor-default ${selected ? 'bg-selected' : 'hover:bg-border/45'}`}
        data-companion-remote-row={entry.name}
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
            <ComputerChip name={entry.computerName} computerId={entry.computerId} offline={entry.offline} size="row">on {entry.computerName}</ComputerChip>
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
          ]}
        />
      )}
    </li>
  );
}

/** The sessions waiting on you named under a companion's row; more say how many and open the companion. */
const NEEDS_SHOWN = 2;

function CompanionRow({ companion, statusOf }: { companion: NamedCompanion; statusOf: (sessionId: string) => RowStatus | undefined }) {
  const selected = useSessions((s) => companion.sessionId !== null && s.selectedId === companion.sessionId);
  const starting = useCompanions((s) => s.starting.has(companion.id));
  const projects = useProjects((s) => s.projects);
  const pinned = useRailPinKeys();
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const openIn = useOpenIn();
  const menu = useMenu();
  const [confirm, setConfirm] = useState(false);
  const state = companionRowState(
    companion.sessionId ? statusOf(companion.sessionId) : undefined,
    companion.sessionId !== null,
    [...companion.started].sort((a, b) => a.startedAt - b.startedAt).map((s) => ({ sessionId: s.sessionId, title: s.title, status: statusOf(s.sessionId) })),
  );
  // A renamed session goes by its name now; only the waiting ones' titles are read, so other sessions don't redraw it.
  const needTitles = useSessions((s) => state.needs.map((n) => s.sessions.get(n.sessionId)?.title ?? n.title).join('\n')).split('\n');
  const where = companionProjectsLine(companion.projects, (root) => projects.get(root)?.name ?? root.split(/[\\/]/).filter(Boolean).pop() ?? root);
  const line = starting ? 'Starting…' : companion.paused ? `Paused · ${state.line}` : state.line;
  const face = companionAvatarState(companion, statusOf, starting);
  const indicator = useCompanionIndicator(companion, statusOf);
  const openMenu = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    menu.openAt(event.clientX, event.clientY);
  };
  return (
    <li className="group/companion relative">
      <button
        type="button"
        onClick={() => void openCompanion(companion.id, true)}
        onContextMenu={openMenu}
        aria-busy={starting || undefined}
        aria-current={selected || undefined}
        aria-label={`${companion.name}, ${where}, ${line}${state.unread ? ', unread' : ''}`}
        className={`flex w-full min-w-0 items-center gap-2 rounded-lg py-1 pr-8 pl-2.5 text-left ${selected ? 'bg-selected' : 'hover:bg-border/45'}`}
        data-companion-row={companion.name}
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
              <button type="button" onClick={() => useSessions.getState().select(n.sessionId)} className="flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left hover:bg-border/45" data-companion-needs={n.sessionId}>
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
            { label: `Open ${companion.name}`, detail: 'Its own view: its chat and its sessions', onSelect: () => void enterCompanionView(companion.id), data: { 'data-companion-open-view': true } },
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
            // Its folder: the index (notes.md) and the topic files (notes/).
            { label: 'Open notes', onSelect: () => void openIn(companion.folder).catch((e: Error) => toast(`Could not open the notes: ${e.message}`)), data: { 'data-companion-notes': true } },
            'separator',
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
          }}
        />
      )}
    </li>
  );
}
