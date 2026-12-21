import { useId, useRef, useState, type RefObject } from 'react';
import { Clock } from 'lucide-react';
import { laterChoices, laterTime } from '@seshboard/protocol/client';
import { toLocalInput } from '../../state/reminders.ts';
import { Button } from '../ui/Button.tsx';
import { Popover } from '../ui/Popover.tsx';

/** When something you put off comes back: an hour, this evening, tomorrow morning, a time you pick, or once you open it. */
export function LaterMenu({ at, anchor, onPick, onClose }: { at: { x: number; y: number }; anchor?: RefObject<HTMLElement | null>; onPick(until: number | null): void; onClose(): void }) {
  const [now] = useState(() => Date.now());
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState(() => toLocalInput(now + 2 * 60 * 60_000));
  const id = useId();
  const time = new Date(picked).getTime();
  const pick = (until: number | null) => {
    onClose();
    onPick(until);
  };
  return (
    <Popover x={at.x} y={at.y} width={230} anchor={anchor} onClose={onClose} role="dialog" aria-label="Later" className="px-1" data-later-menu>
      <div className="grid grid-cols-[minmax(0,1fr)]">
        {laterChoices(now).map((choice, i) => (
          <Button key={choice.id} autoFocus={i === 0} variant="quiet" className="w-full justify-between" onClick={() => pick(choice.until)} data-later-choice={choice.id}>
            <span className="flex-1 text-left">{choice.label}</span>
            <span className="shrink-0 text-meta text-faint tabular-nums">{laterTime(choice.until, choice.until)}</span>
          </Button>
        ))}
        <Button variant="quiet" className="w-full" onClick={() => pick(null)} data-tooltip="It waits under Later until you open it" data-later-choice="aside">
          <span className="flex-1 text-left">Set aside</span>
        </Button>
        {picking ? (
          <form
            className="flex items-center gap-1 p-1"
            onSubmit={(event) => {
              event.preventDefault();
              if (time > Date.now()) pick(time);
            }}
          >
            <label htmlFor={id} className="sr-only">
              Date and time
            </label>
            <input id={id} type="datetime-local" autoFocus value={picked} min={toLocalInput(now)} onChange={(event) => setPicked(event.target.value)} className="field h-7 min-w-0 flex-1 px-2 text-ui outline-none" data-later-time />
            <Button type="submit" size="sm" variant="primary" disabled={!(time > now)} data-later-time-set>
              Set
            </Button>
          </form>
        ) : (
          <Button variant="quiet" className="w-full" onClick={() => setPicking(true)} data-later-choice="time">
            <span className="flex-1 text-left">Pick a time…</span>
          </Button>
        )}
      </div>
    </Popover>
  );
}

/** Later, with its times. `open` and `onOpen`: H opens it too, from the card or the row. */
export function LaterButton({ open, onOpen, onPick, label = 'Later', disabled = false, tooltip = 'Later (H)' }: { open: boolean; onOpen(open: boolean): void; onPick(until: number | null): void; label?: string; disabled?: boolean; tooltip?: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const rect = open ? button.current?.getBoundingClientRect() : undefined;
  return (
    <>
      <Button ref={button} size="sm" variant="quiet" icon={<Clock size={13} aria-hidden />} disabled={disabled} aria-haspopup="dialog" aria-expanded={open} onClick={() => onOpen(!open)} data-tooltip={tooltip} data-later-button>
        {label}
      </Button>
      {open && rect && <LaterMenu at={{ x: rect.left, y: rect.bottom + 4 }} anchor={button} onPick={onPick} onClose={() => onOpen(false)} />}
    </>
  );
}
