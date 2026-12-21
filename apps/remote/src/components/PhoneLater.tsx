import { useId, useState } from 'react';
import { Clock } from 'lucide-react';
import { laterChoices, laterTime } from '@seshboard/protocol/remote-client';
import { Sheet } from './Sheet.tsx';
import { Button } from './ui.tsx';

/** A time as a `datetime-local` field takes it, in this phone's time zone. */
const localInput = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

const row = 'flex min-h-12 w-full items-center justify-between gap-3 rounded-lg px-2 text-left text-body active:bg-selected pointer-fine:min-h-9 pointer-fine:hover:bg-border/45';

/** When something you put off comes back: an hour, this evening, tomorrow morning, a time you pick, or once you open it. */
export function LaterSheet({ title, onPick, onClose }: { title: string; onPick(until: number | null): void; onClose(): void }) {
  const [now] = useState(() => Date.now());
  const [picked, setPicked] = useState<string | null>(null);
  const id = useId();
  const time = picked === null ? NaN : new Date(picked).getTime();
  const pick = (until: number | null) => {
    onClose();
    onPick(until);
  };
  return (
    <Sheet title="Later" subtitle={title} onClose={onClose} hook="companion-later">
      <div className="flex flex-col">
        {laterChoices(now).map((choice) => (
          <button key={choice.id} type="button" className={row} onClick={() => pick(choice.until)} data-remote-later-choice={choice.id}>
            {choice.label}
            <span className="text-meta text-faint tabular-nums">{laterTime(choice.until, choice.until)}</span>
          </button>
        ))}
        <button type="button" className={row} onClick={() => pick(null)} data-remote-later-choice="aside">
          Set aside
          <span className="text-meta text-faint">Until you open it</span>
        </button>
        {picked === null ? (
          <button type="button" className={row} onClick={() => setPicked(localInput(now + 2 * 60 * 60_000))} data-remote-later-choice="time">
            Pick a time…
          </button>
        ) : (
          <form
            className="flex items-center gap-2 px-2 pt-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (time > Date.now()) pick(time);
            }}
          >
            <label htmlFor={id} className="sr-only">
              Date and time
            </label>
            <input id={id} type="datetime-local" value={picked} min={localInput(now)} onChange={(event) => setPicked(event.target.value)} className="min-h-11 min-w-0 flex-1 rounded-lg border border-edge bg-card px-3 text-body text-text outline-none focus:border-accent-ink pointer-fine:min-h-8" data-remote-later-time />
            <Button type="submit" variant="primary" disabled={!(time > now)} data-remote-later-time-set>
              Set
            </Button>
          </form>
        )}
      </div>
    </Sheet>
  );
}

/** Later on a card: with its times, or at once on a computer whose Later has none (`timed` off). */
export function LaterButton({ title, timed, disabled = false, onPick, hook }: { title: string; timed: boolean; disabled?: boolean; onPick(until: number | null): void; hook?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="md" variant="quiet" className="px-3!" disabled={disabled} aria-haspopup={timed ? 'dialog' : undefined} onClick={() => (timed ? setOpen(true) : onPick(null))} data-remote-later={hook ?? ''}>
        <Clock className="size-4" aria-hidden />
        Later
      </Button>
      {open && <LaterSheet title={title} onPick={onPick} onClose={() => setOpen(false)} />}
    </>
  );
}
