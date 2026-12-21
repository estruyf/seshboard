import { useState } from 'react';
import { MAX_COMPANION_PERSONA, unlinkPersona, type PersonaChoice } from '@seshboard/protocol/client';
import { usePersonas } from '../../state/personasStore.ts';
import { Button } from '../ui/Button.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { PersonaTraits } from './PersonaGallery.tsx';

/**
 * A companion's persona, in New companion and in its settings (#560): one it links to, shown as a card, its own text, or
 * none yet. `hook` starts the `data-` hooks of each place.
 */
export function PersonaField({ companion, choice, onChange, hook }: { companion: string; choice: PersonaChoice; onChange(next: PersonaChoice): void; hook: 'companion' | 'companion-settings' }) {
  const personas = usePersonas((s) => s.personas);
  const loaded = usePersonas((s) => s.loaded);
  const [writing, setWriting] = useState(false);
  const linked = choice.personaId === null ? null : (personas.find((p) => p.id === choice.personaId) ?? null);
  const own = !!choice.persona.trim();
  const choose = () => usePersonas.getState().pick({ current: choice.personaId, companion, onPick: (personaId) => onChange({ ...choice, personaId }) });
  const chooseButton = (
    <Button size="sm" onClick={choose} data-persona-choose>
      Choose a persona…
    </Button>
  );

  if (linked) {
    return (
      <div className="flex flex-col gap-1" data-persona-field="linked">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg bg-text/6 px-3 py-2.5" data-persona-linked={linked.id}>
          <div className="flex min-w-48 flex-1 flex-col gap-1.5">
            <span className="text-ui font-semibold text-text">{linked.name}</span>
            {linked.tagline && <span className="text-meta text-muted">{linked.tagline}</span>}
            <PersonaTraits traits={linked.traits} />
          </div>
          <span className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" onClick={choose} data-persona-choose>
              Change…
            </Button>
            <Button size="sm" onClick={() => usePersonas.getState().edit({ persona: linked, companion, onSaved: (p) => onChange({ ...choice, personaId: p.id }) })} data-persona-edit>
              {linked.builtIn ? 'Adapt…' : 'Edit…'}
            </Button>
            <Button size="sm" variant="quiet" onClick={() => onChange(unlinkPersona(choice, linked.text))} data-tooltip={own ? 'Back to its own text' : 'Keeps this text as its own, to change here'} data-persona-unlink>
              Unlink
            </Button>
          </span>
        </div>
        {own && <p className="text-meta text-muted">Its own text is kept. Unlink brings it back.</p>}
      </div>
    );
  }
  // Linked, and the list isn't here yet: say nothing about its own text rather than show the wrong thing.
  if (choice.personaId !== null && !loaded) return <p className="text-ui text-muted">Loading…</p>;
  if (own || writing) {
    return (
      <div className="flex flex-col gap-1.5" data-persona-field="own">
        <textarea
          aria-label="Persona"
          value={choice.persona}
          maxLength={MAX_COMPANION_PERSONA}
          autoFocus={writing && !own}
          onChange={(e) => {
            setWriting(true);
            onChange({ personaId: null, persona: e.target.value });
          }}
          rows={6}
          placeholder="A patient senior engineer who explains trade-offs and likes small steps."
          className={`${FIELD} w-full resize-y px-2.5 py-1.5 text-ui`}
          {...{ [`data-${hook}-persona`]: true }}
        />
        <span className="flex flex-wrap items-center gap-1.5">
          {chooseButton}
          {own && (
            <Button size="sm" onClick={() => usePersonas.getState().edit({ persona: null, text: choice.persona, companion, onSaved: (p) => onChange({ personaId: p.id, persona: '' }) })} data-tooltip="Other companions can use it too" data-persona-save-as>
              Save as persona…
            </Button>
          )}
        </span>
      </div>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-1.5" data-persona-field="none">
      {chooseButton}
      <Button size="sm" variant="quiet" onClick={() => setWriting(true)} data-persona-write>
        Write its own
      </Button>
    </span>
  );
}
