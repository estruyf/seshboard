import { Monitor } from 'lucide-react';
import { useMemo, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { isRemotePinKey, RAIL_PIN_LIMIT, railPinned, remotePinKey, type AvatarState, type NamedCompanion } from '@seshboard/protocol/client';
import { pinCompanion, pinRemoteCompanion, unpinCompanion, unpinRemoteCompanion, useCompanions } from '../../state/companionsStore.ts';
import { useCompanionView } from '../../state/companionViewStore.ts';
import { enterCompanionView, leaveCompanionView } from '../../state/companionViewActions.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { remoteCompanionState, type RailRemoteCompanion } from '../../state/remoteCompanions.ts';
import { openRow, useShownRowId } from '../../state/useRemoteRows.ts';
import { toast } from '../../state/toastStore.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { parseRemoteRowId } from '../../state/remoteSelection.ts';
import { remoteSessionDraftKey } from '../../state/remoteDrafts.ts';
import { useComputerTint } from '../computers/ComputerChip.tsx';
import { companionColorVars } from './companionAsk.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { Menu } from '../Menu.tsx';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { useCompanionIndicator, useCompanionMoment, useCompanionMotionMode, useStatusOf } from './useCompanionFace.ts';
import { CompanionIndicatorView } from './CompanionIndicatorView.tsx';
import { indicatorLabel, indicatorTip } from './companionIndicator.ts';

/** What a pinned companion's button needs from the rail: its place in the rail's roving focus and its drag. */
export interface RailSlotProps {
  /** Its place on the rail (`@id`), for ⌥↑ and ⌥↓. */
  slot: `@${string}`;
  roving: { tabIndex: number; onFocus(): void; 'data-nav-button': boolean };
  drag: { draggable: boolean; onDragStart(event: DragEvent<HTMLElement>): void; onDragEnd(): void; onDragOver(event: DragEvent<HTMLElement>): void; onDragLeave(event: DragEvent<HTMLElement>): void; onDrop(event: DragEvent<HTMLElement>): void };
  mark: 'before' | 'after' | null;
  dragging: boolean;
}

/**
 * A companion pinned to the rail: its 32px face with its live state, moving as in the sidebar, and the "?" badge (the initial and its status dot
 * for Plain initial). A click enters its view (`companionView.ts`); the tooltip and the label say its name and state;
 * drag it anywhere on the rail, as an item; the context menu unpins it. In another companion's view it keeps its face
 * but doesn't loop (`quiet`).
 */
export function RailCompanion({ companion, face, slot, quiet = false }: { companion: NamedCompanion; face: AvatarState; slot: RailSlotProps; quiet?: boolean }) {
  const inView = useCompanionView((s) => s.id === companion.id);
  const chatOpen = useSessions((s) => s.view === 'session' && companion.sessionId !== null && s.selectedId === companion.sessionId);
  const selected = inView || chatOpen;
  const starting = useCompanions((s) => s.starting.has(companion.id));
  const moment = useCompanionMoment(companion);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  // Its state at a glance: a ring while it works, the attention ring while it needs you, the unread dot (#424).
  const indicator = useCompanionIndicator(companion, useStatusOf());
  const onContextMenu = (event: MouseEvent<HTMLButtonElement>) => {
    // Its own menu, not the rail's Customize menu.
    event.preventDefault();
    event.stopPropagation();
    setMenu({ x: event.clientX, y: event.clientY });
  };
  return (
    <>
      <button
        type="button"
        {...slot.drag}
        {...slot.roving}
        aria-label={indicatorLabel(companion.name, indicator)}
        aria-current={selected ? 'page' : undefined}
        aria-busy={starting || undefined}
        data-tooltip={indicatorTip(companion.name, indicator)}
        data-tooltip-placement="right"
        data-nav-companion={companion.name}
        data-nav-companion-slot={slot.slot}
        data-companion-face={face}
        data-selected={selected || undefined}
        data-companion-view-on={inView || undefined}
        onClick={() => void enterCompanionView(companion.id, { focus: true })}
        onContextMenu={onContextMenu}
        onKeyDown={(event) => menuKey(event, setMenu)}
        className={`relative flex size-9 shrink-0 items-center justify-center rounded-[9px] ${selected ? 'bg-selected' : 'hover:bg-border/50'} ${slot.dragging ? 'shadow-lg ring-1 ring-border' : ''}`}
      >
        {slot.mark && <span aria-hidden className={`pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-accent-ink ${slot.mark === 'before' ? '-top-[3px]' : '-bottom-[3px]'}`} data-nav-drop={slot.mark} />}
        {/* In its view the bar at the rail's edge is in its colour (`--companion-light`/`-dark`, as its answers' boxes). */}
        {selected && <span aria-hidden className={`absolute inset-y-2 -left-2 w-[3px] rounded-r ${inView ? '' : 'bg-text'}`} style={inView ? companionColorVars(companion.color) : undefined} data-companion-bar={inView || undefined} data-nav-current />}
        <CompanionIndicatorView indicator={indicator} ring="chrome">
          <CompanionAvatar companion={companion} state={face} size={32} labelled={false} loop={!quiet} moments={!quiet} moment={moment} className="[&_.ring-sidebar]:ring-chrome" />
        </CompanionIndicatorView>
      </button>
      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          width={200}
          label={companion.name}
          onClose={() => setMenu(null)}
          entries={[
            { label: `Open ${companion.name}`, onSelect: () => void enterCompanionView(companion.id), data: { 'data-nav-companion-open': true } },
            { label: 'Unpin from rail', onSelect: () => unpinCompanion(companion.id), data: { 'data-nav-companion-unpin': true } },
          ]}
        />
      )}
    </>
  );
}

/** Shift+F10 and the context-menu key open a rail face's menu beside it. */
function menuKey(event: KeyboardEvent<HTMLButtonElement>, open: (at: { x: number; y: number }) => void): void {
  if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    open({ x: rect.right + 8, y: rect.top });
  }
}

/**
 * Opens a pinned remote companion as its sidebar row does: its chat on that computer, by its remote row. There is no
 * companion view for another computer's companion (it needs that computer's jobs and sessions), so a companion view
 * here closes first. Offline or without a chat yet, it says so.
 */
export function openRailRemoteCompanion(remote: Pick<RailRemoteCompanion, 'offline' | 'computerName' | 'pin' | 'entry'>): void {
  if (remote.offline) {
    toast(`${remote.computerName} is offline`);
    return;
  }
  const rowId = remote.entry?.rowId;
  if (!rowId) {
    toast(`${remote.pin.name} has no chat on ${remote.computerName} yet`);
    return;
  }
  if (useCompanionView.getState().id !== null) leaveCompanionView({ restore: false });
  openRow(rowId);
  // Its chat's box takes the cursor once it shows, unless a dialog or a permission card holds it.
  const ref = parseRemoteRowId(rowId);
  if (ref) useDrafts.getState().requestFocus(remoteSessionDraftKey(ref.computerId, ref.sessionId), { soft: true });
}

/**
 * Another computer's companion pinned to the rail: its face and state from that computer's list, with a small monitor
 * at its bottom left in the computer's colour (the "on involv-elio" chip's glyph). The tooltip says where it runs
 * ("Innie · on involv-elio · idle"). While the computer is offline the face stays in its place, dimmed and still, and
 * the tooltip says the computer is offline; a click says so too. Drag and the menu work as a local one's.
 */
export function RailRemoteCompanion({ remote, slot }: { remote: RailRemoteCompanion; slot: RailSlotProps }) {
  const shown = useShownRowId();
  const selected = !remote.offline && remote.entry?.rowId != null && shown === remote.entry.rowId;
  const mode = useCompanionMotionMode();
  const tint = useComputerTint(remote.pin.computerId);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const live = useMemo(() => (remote.entry ? remoteCompanionState({ ...remote.entry, offline: remote.offline }, mode) : null), [remote, mode]);
  const look = remote.entry?.look ?? { name: remote.pin.name, appearance: remote.pin.appearance, body: remote.pin.body, color: remote.pin.color };
  const name = remote.entry?.name ?? remote.pin.name;
  const where = `on ${remote.computerName}`;
  const words = remote.offline ? [`${remote.computerName} is offline`] : (live?.indicator.words ?? ['idle']);
  const tip = remote.offline ? `${remote.computerName} is offline` : [name, where, ...words].join(' · ');
  const label = [name, where, ...words].join(', ');
  const indicator = live && !remote.offline ? live.indicator : { ring: 'none' as const, motion: 'still' as const, count: null, running: 0, unread: false, words };
  const onContextMenu = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ x: event.clientX, y: event.clientY });
  };
  return (
    <>
      <button
        type="button"
        {...slot.drag}
        {...slot.roving}
        aria-label={label}
        aria-current={selected ? 'page' : undefined}
        data-tooltip={tip}
        data-tooltip-placement="right"
        data-nav-companion={name}
        data-nav-companion-slot={slot.slot}
        data-nav-companion-remote={remote.pin.computerId}
        data-nav-companion-offline={remote.offline || undefined}
        data-companion-face={live?.face ?? 'idle'}
        data-selected={selected || undefined}
        onClick={() => openRailRemoteCompanion(remote)}
        onContextMenu={onContextMenu}
        onKeyDown={(event) => menuKey(event, setMenu)}
        style={tint}
        className={`relative flex size-9 shrink-0 items-center justify-center rounded-[9px] ${selected ? 'bg-selected' : 'hover:bg-border/50'} ${slot.dragging ? 'shadow-lg ring-1 ring-border' : ''}`}
      >
        {slot.mark && <span aria-hidden className={`pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-accent-ink ${slot.mark === 'before' ? '-top-[3px]' : '-bottom-[3px]'}`} data-nav-drop={slot.mark} />}
        {selected && <span aria-hidden className="absolute inset-y-2 -left-2 w-[3px] rounded-r bg-text" data-nav-current />}
        <span className={`relative inline-flex ${remote.offline ? 'opacity-45 grayscale' : ''}`}>
          <CompanionIndicatorView indicator={indicator} ring="chrome">
            <CompanionAvatar companion={look} state={remote.offline ? 'idle' : (live?.face ?? 'idle')} size={32} labelled={false} loop={!remote.offline} className="[&_.ring-sidebar]:ring-chrome" />
          </CompanionIndicatorView>
          {/* Another computer's: the chip's monitor, small, at the bottom left (the count takes the bottom right). */}
          <span aria-hidden className={`pointer-events-none absolute -bottom-1 -left-1 flex size-[15px] items-center justify-center rounded-full ring-2 ring-chrome ${remote.offline ? 'bg-faint text-chrome' : 'bg-remote text-chrome'}`} data-nav-companion-computer-badge>
            <Monitor size={9} strokeWidth={2.5} />
          </span>
        </span>
      </button>
      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          width={220}
          label={name}
          onClose={() => setMenu(null)}
          entries={[
            ...(remote.offline ? [] : [{ label: `Open ${name}`, detail: `Its chat on ${remote.computerName}`, onSelect: () => openRailRemoteCompanion(remote), data: { 'data-nav-companion-open': true } }]),
            { label: 'Unpin from rail', onSelect: () => unpinRemoteCompanion(remote.key), data: { 'data-nav-companion-unpin': true } },
          ]}
        />
      )}
    </>
  );
}

/**
 * A fourth pin (#424): the rail has room for three, this computer's companions and others' together, so it asks which
 * pinned companion makes room. One button per pinned companion, and Cancel. Traps the focus and closes on Escape
 * (`Dialog`).
 */
export function RailRoomDialog() {
  const makingRoom = useCompanions((s) => s.makingRoom);
  const companions = useCompanions((s) => s.companions);
  const remotePins = usePreferences((s) => s.prefs.navRailRemoteCompanions);
  if (!makingRoom) return null;
  const incoming = typeof makingRoom === 'string' ? companions.find((c) => c.id === makingRoom) : makingRoom;
  if (!incoming) return null;
  const pinned = [
    ...railPinned(companions).map((c) => ({ key: c.id, name: c.name })),
    ...remotePins.map((p) => ({ key: remotePinKey(p), name: `${p.name} (on ${p.computerName})` })),
  ].slice(0, RAIL_PIN_LIMIT);
  const close = () => useCompanions.getState().setMakingRoom(null);
  return (
    <Dialog
      title="The rail is full"
      width="sm"
      onClose={close}
      data-rail-room-dialog
      footer={
        <Button variant="secondary" onClick={close} data-rail-room-cancel>
          Cancel
        </Button>
      }
    >
      <p className="text-ui text-text">The rail has room for three. Which one should make room for {incoming.name}?</p>
      <div className="mt-3 flex flex-col gap-1.5">
        {pinned.map((c) => (
          <Button
            key={c.key}
            variant="secondary"
            onClick={() => {
              close();
              if (typeof makingRoom === 'string') pinCompanion(makingRoom, c.key);
              else pinRemoteCompanion(makingRoom, c.key);
            }}
            className="justify-start"
            data-rail-room-replace={c.name}
            data-rail-room-remote={isRemotePinKey(c.key) || undefined}
          >
            {c.name}
          </Button>
        ))}
      </div>
    </Dialog>
  );
}
