import { useState } from 'react';
import { MoreHorizontal, Plus } from 'lucide-react';
import type { Persona } from '@seshboard/protocol/client';
import { useCompanions } from '../../state/companionsStore.ts';
import { deletePersona, savePersona, usePersonas } from '../../state/personasStore.ts';
import { toast } from '../../state/toastStore.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { Menu, useMenu } from '../Menu.tsx';
import { Button } from '../ui/Button.tsx';
import { copyName, nameList, usedBy } from './personaModel.ts';
import { PersonaGallery } from './PersonaGallery.tsx';

/** New persona, on the page's header while it shows the personas. */
export function NewPersonaButton() {
  return (
    <Button size="sm" icon={<Plus size={13} aria-hidden />} onClick={() => usePersonas.getState().edit({ persona: null })} data-personas-new>
      New persona
    </Button>
  );
}

/** Settings › Companions › Personas (#560): every persona, with who uses it. A click edits yours or adapts a built-in. */
export function PersonasSettings() {
  const personas = usePersonas((s) => s.personas);
  const companions = useCompanions((s) => s.companions);
  const [deleting, setDeleting] = useState<Persona | null>(null);
  const remove = (persona: Persona) => {
    if (usedBy(companions, persona.id).length) setDeleting(persona);
    else void deletePersona(persona, true).catch((e: Error) => toast(`Couldn't delete ${persona.name}: ${e.message}`));
  };
  const users = deleting ? usedBy(companions, deleting.id) : [];
  return (
    <div className="flex flex-col gap-4" data-personas-settings>
      <p className="text-ui text-muted">How a companion writes and what it looks for, to share between companions. A persona never changes a companion’s rules, tools or reach. Pick one in a companion’s settings.</p>
      <PersonaGallery
        personas={personas}
        label={(p) => (p.builtIn ? 'Adapt' : 'Edit')}
        onOpen={(persona) => usePersonas.getState().edit({ persona })}
        under={(p) => {
          const names = usedBy(companions, p.id);
          return names.length ? `Used by ${nameList(names)}` : p.builtIn ? 'Built in' : null;
        }}
        actions={(p) => <PersonaMenu persona={p} onDelete={() => remove(p)} />}
      />
      {deleting && (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          body={`${nameList(users)} ${users.length === 1 ? 'uses' : 'use'} it. ${users.length === 1 ? 'It goes' : 'They go'} back to ${users.length === 1 ? 'its' : 'their'} own text, or ${users.length === 1 ? 'keeps' : 'keep'} this one as ${users.length === 1 ? 'its' : 'their'} own.`}
          confirmLabel="Delete"
          danger
          data={{ 'data-persona-delete-dialog': true }}
          onConfirm={() => deletePersona(deleting, false)}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

/** A persona's ⋯: edit or adapt, a duplicate, and Delete for yours. */
function PersonaMenu({ persona, onDelete }: { persona: Persona; onDelete(): void }) {
  const menu = useMenu();
  const { name, tagline, traits, kind, text, basedOn, builtIn, id } = persona;
  const duplicate = () =>
    void savePersona({ name: copyName(name), tagline, traits, kind, text, basedOn: builtIn ? id : basedOn }).then(
      (made) => toast(`Added ${made.name}`),
      (e: Error) => toast(`Couldn't duplicate ${name}: ${e.message}`),
    );
  return (
    <>
      <Button variant="quiet" size="sm" iconOnly icon={<MoreHorizontal size={14} aria-hidden />} aria-label={`More for ${name}`} aria-haspopup="menu" onClick={(e) => menu.openBelow(e.currentTarget)} data-persona-menu={id} />
      {menu.at && (
        <Menu
          x={menu.at.x}
          y={menu.at.y}
          label={name}
          onClose={menu.close}
          entries={[
            { label: builtIn ? 'Adapt…' : 'Edit…', onSelect: () => usePersonas.getState().edit({ persona }), data: { 'data-persona-menu-edit': true } },
            { label: 'Duplicate', onSelect: duplicate, data: { 'data-persona-menu-duplicate': true } },
            ...(builtIn ? [] : (['separator', { label: 'Delete', danger: true, onSelect: onDelete, data: { 'data-persona-menu-delete': true } }] as const)),
          ]}
        />
      )}
    </>
  );
}
