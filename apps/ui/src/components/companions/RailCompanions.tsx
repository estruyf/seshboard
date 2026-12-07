import { useState, type DragEvent, type MouseEvent } from 'react';
import { RAIL_PIN_LIMIT, type AvatarState, type NamedCompanion } from '@seshboard/protocol/client';
import { pinCompanion, unpinCompanion, useCompanions } from '../../state/companionsStore.ts';
import { useCompanionView } from '../../state/companionViewStore.ts';
import { enterCompanionView } from '../../state/companionViewActions.ts';
import { companionColorVars } from './companionAsk.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { Menu } from '../Menu.tsx';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { useCompanionIndicator, useCompanionMoment, useStatusOf } from './useCompanionFace.ts';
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
        onClick={() => void enterCompanionView(companion.id)}
        onContextMenu={onContextMenu}
        onKeyDown={(event) => {
          if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
            event.preventDefault();
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            setMenu({ x: rect.right + 8, y: rect.top });
          }
        }}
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

/**
 * A fourth pin (#424): the rail has room for three, so it asks which pinned companion makes room. One button per pinned
 * companion, and Cancel. Traps the focus and closes on Escape (`Dialog`).
 */
export function RailRoomDialog() {
  const makingRoom = useCompanions((s) => s.makingRoom);
  const companions = useCompanions((s) => s.companions);
  const incoming = companions.find((c) => c.id === makingRoom);
  if (!incoming) return null;
  const pinned = companions.filter((c) => c.pinnedToRail).sort((a, b) => (a.railOrder ?? 0) - (b.railOrder ?? 0)).slice(0, RAIL_PIN_LIMIT);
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
            key={c.id}
            variant="secondary"
            onClick={() => {
              close();
              pinCompanion(incoming.id, c.id);
            }}
            className="justify-start"
            data-rail-room-replace={c.name}
          >
            {c.name}
          </Button>
        ))}
      </div>
    </Dialog>
  );
}
