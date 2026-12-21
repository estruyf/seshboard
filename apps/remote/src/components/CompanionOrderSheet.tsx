import { useRef, useState, type PointerEvent } from 'react';
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import { moveCompanion } from '@seshboard/protocol/remote-client';
import { dropPlace, orderCompanions } from '../lib/companionOrder.ts';
import { arrangeCompanions, resetCompanionOrder, useCompanionOrder } from '../lib/companionOrderChoice.ts';
import type { ListedCompanion } from '../lib/companions.ts';
import { useReducedMotion } from '../lib/media.ts';
import { CompanionFace } from './CompanionParts.tsx';
import { Sheet } from './Sheet.tsx';
import { Button, ComputerTag } from './ui.tsx';

/**
 * Change order: the companions of every computer, each with a handle to drag it and Move up and Move down. A move
 * applies at once, to the drawer, the sidebar and Home. Dragging only starts on the handle, which takes no scroll or
 * swipe, so the rest of a row still scrolls the list.
 */
export function CompanionOrderSheet({ companions, labelOf, onClose }: { companions: readonly ListedCompanion[]; labelOf: (computer: string) => string | undefined; onClose: () => void }) {
  const order = useCompanionOrder();
  // While the default still stands, the rows stay as they were when the sheet opened: one that starts working must not
  // move from under your finger.
  const [opened, setOpened] = useState(() => orderCompanions(companions, order).map((c) => c.key));
  const rows = orderCompanions(companions, order ?? opened);
  const keys = rows.map((c) => c.key);
  const [drag, setDrag] = useState<{ key: string; pointer: number; from: number; startY: number; dy: number; height: number } | null>(null);
  const [said, setSaid] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const reduced = useReducedMotion();
  const to = drag ? dropPlace(drag.from, drag.dy, drag.height, rows.length) : null;

  const move = (companion: ListedCompanion, place: number) => {
    const next = moveCompanion(keys, companion.key, place);
    const at = next.indexOf(companion.key);
    if (at === keys.indexOf(companion.key)) return;
    arrangeCompanions(next);
    setSaid(`${companion.name}, ${at + 1} of ${next.length}`);
  };

  const handle = (companion: ListedCompanion, index: number) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const row = list.current?.children[index];
      if (drag || event.button !== 0 || !row) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setDrag({ key: companion.key, pointer: event.pointerId, from: index, startY: event.clientY, dy: 0, height: row.getBoundingClientRect().height });
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const { clientY, pointerId } = event;
      setDrag((d) => (d && d.pointer === pointerId ? { ...d, dy: clientY - d.startY } : d));
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      if (!drag || drag.pointer !== event.pointerId) return;
      move(companion, dropPlace(keys.indexOf(companion.key), event.clientY - drag.startY, drag.height, rows.length));
      setDrag(null);
    },
    onPointerCancel: () => setDrag(null),
  });

  /** How far a row is from its place: the dragged one under the finger, those it passed a row up or down. */
  const offset = (key: string, index: number): number => {
    if (!drag || to === null) return 0;
    if (key === drag.key) return Math.max(-drag.from * drag.height, Math.min(drag.dy, (rows.length - 1 - drag.from) * drag.height));
    if (index > drag.from && index <= to) return -drag.height;
    if (index < drag.from && index >= to) return drag.height;
    return 0;
  };

  return (
    <Sheet
      title="Order of companions"
      subtitle={order ? 'Your own order, on this device.' : 'What needs you comes first. Move one to set your own order.'}
      onClose={onClose}
      done
      hook="companion-order"
      footer={
        <Button
          className="w-full"
          disabled={!order}
          onClick={() => {
            setOpened(orderCompanions(companions, null).map((c) => c.key));
            resetCompanionOrder();
            setSaid('Default order');
          }}
          data-remote-companion-order-reset
        >
          Use the default order
        </Button>
      }
    >
      <ul ref={list} className="-mx-2 flex flex-col" data-remote-companion-order={order ? 'own' : 'default'}>
        {rows.map((c, i) => {
          const label = labelOf(c.computer);
          const dragged = drag?.key === c.key;
          const dy = offset(c.key, i);
          return (
            <li
              key={c.key}
              className={`flex h-14 shrink-0 items-center gap-2.5 rounded-lg pl-2 ${dragged ? 'relative z-10 bg-selected shadow-[var(--sb-overlay-shadow)]' : ''}`}
              style={{ transform: dy ? `translateY(${dy}px)` : undefined, transition: drag && !dragged && !reduced ? 'transform 150ms ease-out' : undefined }}
              data-remote-companion-order-row={c.name}
            >
              <span className={`flex min-w-0 flex-1 items-center gap-2.5 ${c.paused ? 'opacity-70' : ''}`}>
                <CompanionFace companion={c} row />
                <span className="flex min-w-0 flex-col items-start">
                  <span className="max-w-full truncate text-body font-semibold">{c.name}</span>
                  {label ? <ComputerTag name={label} /> : <span className="max-w-full truncate text-meta text-muted">{c.projects}</span>}
                </span>
              </span>
              <span className="flex shrink-0 items-center">
                {/* `aria-disabled`, not `disabled`: the button you press keeps the focus at the end of the list. */}
                <Button variant="quiet" size="md" className={`w-11 px-0! pointer-fine:w-7 ${i === 0 ? 'opacity-40' : ''}`} aria-label={`Move ${c.name} up`} aria-disabled={i === 0 || undefined} onClick={() => move(c, i - 1)} data-remote-companion-order-up>
                  <ArrowUp className="size-4" aria-hidden />
                </Button>
                <Button variant="quiet" size="md" className={`w-11 px-0! pointer-fine:w-7 ${i === rows.length - 1 ? 'opacity-40' : ''}`} aria-label={`Move ${c.name} down`} aria-disabled={i === rows.length - 1 || undefined} onClick={() => move(c, i + 1)} data-remote-companion-order-down>
                  <ArrowDown className="size-4" aria-hidden />
                </Button>
                <span aria-hidden title="Drag to move" className={`flex size-11 touch-none items-center justify-center text-faint select-none [-webkit-touch-callout:none] ${dragged ? 'cursor-grabbing' : 'cursor-grab'}`} {...handle(c, i)} data-remote-companion-order-handle>
                  <GripVertical className="size-5" aria-hidden />
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      <span role="status" aria-live="polite" className="sr-only">
        {said}
      </span>
    </Sheet>
  );
}
