import type { ReactNode } from 'react';
import type { Persona } from '@seshboard/protocol/client';
import { Pill } from '../ui/Pill.tsx';
import { personaGroups } from './personaModel.ts';

/**
 * The personas as cards, yours first, then the built-in ones by kind (#560): the same in Settings and where you pick
 * one. `selected` marks the card picked; `under` is a line at a card's foot and `actions` its buttons.
 */
export function PersonaGallery({ personas, label, selected, onOpen, onUse, under, actions }: {
  personas: readonly Persona[];
  /** What a click on a card does, for screen readers: "Pick", "Edit". */
  label(persona: Persona): string;
  selected?: string | null;
  onOpen(persona: Persona): void;
  /** A double click: pick it and be done. */
  onUse?(persona: Persona): void;
  under?(persona: Persona): ReactNode;
  actions?(persona: Persona): ReactNode;
}) {
  return (
    <div className="@container flex flex-col gap-5" data-persona-gallery>
      {personaGroups(personas).map((group) => (
        <section key={group.id} className="flex flex-col gap-2" aria-label={group.title} data-persona-group={group.id}>
          <p className="text-meta text-muted">
            <span className="text-ui font-semibold text-text">{group.title}</span> · {group.line}
          </p>
          <ul className="grid grid-cols-3 gap-2 @max-[620px]:grid-cols-2 @max-[400px]:grid-cols-1">
            {group.personas.map((p) => (
              <li key={p.id} className="flex min-w-0">
                <PersonaCard persona={p} label={label(p)} selected={selected === undefined ? undefined : selected === p.id} onOpen={() => onOpen(p)} onUse={onUse && (() => onUse(p))} under={under?.(p)} actions={actions?.(p)} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** One persona: its name, tagline and traits. The whole card is the button; its own buttons sit at its foot. */
function PersonaCard({ persona, label, selected, onOpen, onUse, under, actions }: { persona: Persona; label: string; selected?: boolean | undefined; onOpen(): void; onUse?: (() => void) | undefined; under?: ReactNode; actions?: ReactNode }) {
  return (
    <div className={`relative flex min-w-0 flex-1 flex-col gap-1.5 rounded-lg px-3 py-2.5 ${selected ? 'bg-selected ring-2 ring-accent-ink' : 'bg-text/6 hover:bg-border/60'}`} data-persona-card={persona.id} data-persona-built-in={persona.builtIn || undefined}>
      <button type="button" aria-label={`${label}: ${persona.name}. ${persona.tagline}`} aria-pressed={selected} onClick={onOpen} onDoubleClick={onUse} className="absolute inset-0 rounded-lg" data-persona-open={persona.id} />
      <span className="truncate text-ui font-semibold text-text">{persona.name}</span>
      {persona.tagline && <span className="text-meta text-muted">{persona.tagline}</span>}
      <PersonaTraits traits={persona.traits} />
      {(under || actions) && (
        <span className="mt-auto flex min-h-6 items-center gap-1 pt-1">
          <span className="min-w-0 flex-1 truncate text-meta text-faint">{under}</span>
          {/* Over the card's own button. */}
          {actions && <span className="relative flex shrink-0 items-center gap-1">{actions}</span>}
        </span>
      )}
    </div>
  );
}

export function PersonaTraits({ traits }: { traits: readonly string[] }) {
  if (!traits.length) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {traits.map((t) => (
        <Pill key={t} tone="muted">
          {t}
        </Pill>
      ))}
    </span>
  );
}
