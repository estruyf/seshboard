import { usePersonas } from '../../state/personasStore.ts';
import { PersonaEditor } from './PersonaEditor.tsx';
import { PersonaPicker } from './PersonaPicker.tsx';

/** The persona picker and the editor, over whatever asked for them; the editor over the picker. */
export function PersonaDialogs() {
  const picking = usePersonas((s) => s.picking);
  const editing = usePersonas((s) => s.editing);
  return (
    <>
      {picking && <PersonaPicker pick={picking} />}
      {editing && <PersonaEditor edit={editing} />}
    </>
  );
}
