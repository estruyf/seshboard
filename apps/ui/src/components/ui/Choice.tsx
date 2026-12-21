import { Check } from 'lucide-react';
import type { ReactNode } from 'react';

/** A picture card in a `RadioGroup` (theme, sidebar style). `attr` is the data- hook the smoke test clicks. */
export function Choice<T extends string>({ value, current, label, attr, onSelect, children }: { value: T; current: T; label: string; attr: string; onSelect(value: T): void; children: ReactNode }) {
  const selected = value === current;
  return (
    <button type="button" role="radio" aria-checked={selected} tabIndex={selected ? 0 : -1} {...{ [attr]: value }} onClick={() => onSelect(value)} className="group flex flex-col gap-2 text-left">
      <span className={`relative block h-24 overflow-hidden rounded-lg border ${selected ? 'border-accent-ink ring-2 ring-accent/60' : 'border-border group-hover:border-faint'}`}>{children}</span>
      <span className={`text-ui ${selected ? 'font-semibold text-text' : 'text-muted'}`}>{label}</span>
    </button>
  );
}

/** A small picture in a `RadioGroup` (a companion's body), for a choice of many. Its name is its tooltip. */
export function ChoiceTile<T extends string>({ value, current, label, attr, onSelect, children }: { value: T; current: T; label: string; attr: string; onSelect(value: T): void; children: ReactNode }) {
  const selected = value === current;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      data-tooltip={label}
      tabIndex={selected ? 0 : -1}
      {...{ [attr]: value }}
      onClick={() => onSelect(value)}
      className={`flex size-11 items-center justify-center rounded-lg border ${selected ? 'border-accent-ink bg-selected ring-2 ring-accent/60' : 'border-transparent hover:bg-border/45'}`}
    >
      {children}
    </button>
  );
}

/** An option with a line of its own in a `RadioGroup` (a companion's chat style): a card, with a check on the picked one. */
export function ChoiceCard<T extends string>({ value, current, label, line, attr, onSelect }: { value: T; current: T; label: string; line: string; attr: string; onSelect(value: T): void }) {
  const selected = value === current;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      tabIndex={selected ? 0 : -1}
      {...{ [attr]: value }}
      onClick={() => onSelect(value)}
      className={`relative flex min-w-0 flex-col gap-0.5 rounded-lg border py-2.5 pr-8 pl-3 text-left ${selected ? 'border-accent-ink bg-accent/10' : 'border-edge hover:bg-border/45'}`}
    >
      <span className="text-ui font-medium text-text">{label}</span>
      <span className="text-meta text-muted">{line}</span>
      {selected && <Check size={14} strokeWidth={2.5} aria-hidden className="absolute top-2.5 right-2.5 text-accent-ink" />}
    </button>
  );
}
