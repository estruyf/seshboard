import { useState } from 'react';
import { personaIntroduction, type Persona } from '@seshboard/protocol/client';
import { usePersonas, type PersonaPick } from '../../state/personasStore.ts';
import { Markdown } from '../transcript/Markdown.tsx';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { PersonaGallery } from './PersonaGallery.tsx';

/** Choose a persona: the gallery, with the whole text of the one you point at beside it, so you know what you pick. */
export function PersonaPicker({ pick }: { pick: PersonaPick }) {
  const personas = usePersonas((s) => s.personas);
  const [selectedId, setSelectedId] = useState<string | null>(pick.current);
  const selected = personas.find((p) => p.id === selectedId) ?? null;
  const close = () => usePersonas.getState().pick(null);
  const use = (persona: Persona | null) => {
    if (!persona) return;
    pick.onPick(persona.id);
    close();
  };
  return (
    <Dialog
      width="lg"
      title="Choose a persona"
      subtitle="How a companion writes and what it looks for. Never what it may do."
      onClose={close}
      onSubmit={() => use(selected)}
      flush
      data-persona-picker
      footerStart={
        <Button onClick={() => usePersonas.getState().edit({ persona: null, companion: pick.companion, onSaved: (p) => setSelectedId(p.id) })} data-persona-picker-new>
          New persona…
        </Button>
      }
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" kbd="⌘↵" disabled={!selected} onClick={() => use(selected)} data-persona-use>
            {selected ? `Use ${selected.name}` : 'Use persona'}
          </Button>
        </>
      }
    >
      <div className="@container flex min-h-0 flex-1 flex-col">
        <div className="grid h-[60vh] min-h-0 grid-cols-[minmax(0,1fr)_19rem] @max-[680px]:grid-cols-1 @max-[680px]:grid-rows-2">
          <div className="min-h-0 overflow-y-auto px-5 py-4">
            <PersonaGallery personas={personas} label={() => 'Pick'} selected={selectedId} onOpen={(p) => setSelectedId(p.id)} onUse={use} />
          </div>
          <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto bg-text/4 px-4 py-4" aria-live="polite" data-persona-preview={selected?.id ?? ''}>
            {selected ? (
              <>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <h3 className="text-title font-semibold text-text">{selected.name}</h3>
                    <p className="text-meta text-muted">{selected.builtIn ? 'Built in' : 'Yours'}</p>
                  </div>
                  <Button size="sm" onClick={() => usePersonas.getState().edit({ persona: selected, companion: pick.companion, onSaved: (p) => setSelectedId(p.id) })} data-persona-picker-edit>
                    {selected.builtIn ? 'Adapt…' : 'Edit…'}
                  </Button>
                </div>
                <PersonaIntroduction companion={pick.companion} tagline={selected.tagline} />
                <Markdown text={selected.text} />
              </>
            ) : (
              <p className="text-ui text-muted">Pick one to read it here first.</p>
            )}
          </aside>
        </div>
      </div>
    </Dialog>
  );
}

/** How the companion may introduce itself with this persona: an example from its name and the tagline. */
export function PersonaIntroduction({ companion, tagline }: { companion: string; tagline: string }) {
  return (
    <p className="rounded-lg bg-text/6 px-3 py-2 text-ui text-text" data-persona-introduction>
      {personaIntroduction(companion, tagline)}
    </p>
  );
}
