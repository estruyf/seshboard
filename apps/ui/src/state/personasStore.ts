import { useEffect } from 'react';
import { create } from 'zustand';
import type { Persona, PersonaDraft } from '@seshboard/protocol/client';
import { useEngineConnection } from '../engine/useEngine.ts';
import { engineConnection } from '../engine/connection.ts';
import type { PersonaEditorStart } from '../components/personas/personaModel.ts';
import { toast } from './toastStore.ts';

// Personas (#560): the voices companions link to. The engine keeps them; every window shows the same.

/** The gallery open to pick from: what is linked now, and where the pick goes. */
export interface PersonaPick {
  current: string | null;
  /** The companion it is for, as it is named now. */
  companion: string;
  onPick(id: string): void;
}

export type PersonaEdit = PersonaEditorStart & {
  /** The companion it was opened from, for the introduction; else the preview names one. */
  companion?: string;
  onSaved?(persona: Persona): void;
};

interface PersonasState {
  personas: Persona[];
  loaded: boolean;
  set(personas: Persona[]): void;
  picking: PersonaPick | null;
  pick(picking: PersonaPick | null): void;
  editing: PersonaEdit | null;
  edit(editing: PersonaEdit | null): void;
  /** Which list Settings › Companions shows. Back to Companions when the page closes. */
  tab: 'companions' | 'personas';
  setTab(tab: 'companions' | 'personas'): void;
}

export const usePersonas = create<PersonasState>()((set) => ({
  personas: [],
  loaded: false,
  set: (personas) => set({ personas, loaded: true }),
  picking: null,
  pick: (picking) => set({ picking }),
  editing: null,
  edit: (editing) => set({ editing }),
  tab: 'companions',
  setTab: (tab) => set({ tab }),
}));

/** Loads the personas once per connection and follows changes from every window. */
export function usePersonasSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  useEffect(() => {
    if (!client) return;
    const off = client.on('personas.changed', ({ personas }) => usePersonas.getState().set(personas));
    void client.call('personas.list', {}).then(({ personas }) => usePersonas.getState().set(personas), () => {});
    return off;
  }, [client]);
}

const client = () => {
  const connection = engineConnection.getSnapshot();
  if (connection.status !== 'connected') throw new Error('Not connected to the engine');
  return connection.client;
};

/** Saves one of yours, new without an `id`; `relink` moves the companions of the built-in it adapts to it. */
export const savePersona = async (persona: PersonaDraft, relink = false): Promise<Persona> => (await client().call('personas.save', { persona, relink })).persona;

/** Deletes one of yours. Undo puts it back; the companions that used it keep its text, so it only offers that when none did. */
export async function deletePersona(persona: Persona, undo: boolean): Promise<void> {
  await client().call('personas.delete', { id: persona.id });
  const { id, name, tagline, traits, kind, text, basedOn } = persona;
  toast(`Deleted ${name}`, undo ? { undo: () => void savePersona({ id, name, tagline, traits, kind, text, basedOn }).catch((e: Error) => toast(`Couldn't undo: ${e.message}`)), data: { 'data-persona-deleted-toast': true } } : undefined);
}
