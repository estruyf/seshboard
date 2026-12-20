import { useMemo, useState } from 'react';
import { panelStateLine, REMOTE_FEATURE_COMPANIONS, type Computer, type Contract, type RemoteCompanion, type RpcClient } from '@seshboard/protocol/client';
import { useDarkMode } from '../../lib/useMedia.ts';
import { useComputers } from '../../state/computersStore.ts';
import { remoteCompanionEntries, remoteCompanionState } from '../../state/remoteCompanions.ts';
import { onlyThereLine } from '../../state/remoteRows.ts';
import { toast } from '../../state/toastStore.ts';
import { CompanionAvatar } from '../companions/CompanionAvatar.tsx';
import { CompanionAvatarView } from '../companions/CompanionAvatarView.tsx';
import { CompanionHeading } from '../companions/CompanionHeader.tsx';
import { useCompanionMotionMode } from '../companions/useCompanionFace.ts';
import type { MenuEntry } from '../Menu.tsx';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { callComputer } from './callComputer.ts';
import { ComputerChip } from './ComputerChip.tsx';

/** Use the same snapshot and state as the pinned face, even after a disconnect. */
export function useRemoteCompanionHeader(client: RpcClient<Contract>, computer: Computer, companion: RemoteCompanion | null) {
  const lists = useComputers((s) => s.lists);
  const mode = useCompanionMotionMode();
  const dark = useDarkMode();
  const entry = useMemo(() => companion && remoteCompanionEntries([computer], lists).find((c) => c.id === companion.id), [computer, lists, companion]);
  const [rename, setRename] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const entries: MenuEntry[] = [];
  if (!entry) return { entries, heading: () => null, dialog: null };
  const { id, name, look, offline, paused } = entry;
  const { face, indicator } = remoteCompanionState(entry, mode);
  const disabled = offline ? `${computer.name} is offline` : !computer.features.includes(REMOTE_FEATURE_COMPANIONS) ? `Update Seshboard on ${computer.name}` : undefined;
  const run = async (action: () => Promise<unknown>) => {
    if (busy || disabled) return;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const read = () => {
    setNotes('');
    void run(async () => {
      const result = await callComputer(client, computer.id, 'companion.notes', { id });
      setNotes((open) => open === null ? null : result.text);
    });
  };
  const save = () => {
    if (!rename?.trim()) return;
    void run(async () => {
      await callComputer(client, computer.id, 'companion.rename', { id, name: rename.trim() });
      setRename(null);
    });
  };
  entries.push(
    { label: 'Rename…', disabled: !!disabled || busy, onSelect: () => setRename(name) },
    { label: paused ? 'Resume' : 'Pause', disabled: !!disabled || busy, onSelect: () => void run(() => callComputer(client, computer.id, 'companion.pause', { id, paused: !paused })) },
    { label: 'Notes', disabled: !!disabled || busy, onSelect: read },
    { note: onlyThereLine('Settings', computer.name) },
  );
  return {
    entries,
    heading: (view: { board: boolean; onBoard(value: boolean): void } | null, tiled: boolean, /** Simple chat: its projects behind its state, as in a chat here. */ simple = false) => (
      <CompanionHeading name={name} tiled={tiled} view={view} notes={read} disabled={disabled}
        avatar={offline ? <CompanionAvatarView companion={look} state={face} size={64} dark={dark} labelled={false} className="opacity-50" /> : <CompanionAvatar companion={look} state={face} size={64} loop moments labelled={false} />}
        state={offline ? `${computer.name} is offline` : `${panelStateLine(face, indicator.running, paused)}${simple && companion?.projects ? ` · ${companion.projects}` : ''}`}
        reach={<><ComputerChip name={computer.name} size="header" offline={offline} data-remote-chip>on {computer.name}</ComputerChip>{!simple && <span className="truncate">{companion?.projects}</span>}</>} />
    ),
    dialog: rename !== null ? (
      <Dialog title={`Rename ${name}`} width="sm" onClose={() => setRename(null)} onSubmit={save}
        footer={<Button variant="primary" disabled={!!disabled || busy || !rename.trim()} onClick={save}>{busy ? 'Renaming…' : 'Rename'}</Button>}>
        <input className={`${FIELD} h-7 w-full px-2.5 text-ui`} autoFocus aria-label="Name" value={rename} onChange={(e) => setRename(e.target.value)} />
      </Dialog>
    ) : notes !== null && (
      <Dialog title={`${name} · Notes`} onClose={() => setNotes(null)}>
        <div className="text-body whitespace-pre-wrap">{busy ? 'Loading notes…' : notes || 'No notes yet.'}</div>
      </Dialog>
    ),
  };
}
