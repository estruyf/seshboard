import { Copy, Flag, History, Pause, Pencil, Play, RefreshCw, Trash2, Waypoints } from 'lucide-react';
import type { Trigger } from '@seshboard/protocol/client';
import { PRIORITIES, priorityOf } from '../../state/triggers.ts';
import { changePriority, pauseTriggers, resumeTriggers } from '../../state/triggersActions.ts';
import { checkTriggerNow, deleteTrigger, openTriggerEditor, useTriggers } from '../../state/triggersStore.ts';
import { toast } from '../../state/toastStore.ts';
import { openHistory } from '../../state/triggersHistoryStore.ts';
import { openDuplicate, openSync, openSyncCopies } from '../../state/triggersCopyStore.ts';
import { copiesOf, originOf } from '../../state/triggersDuplicate.ts';
import type { MenuEntry } from '../Menu.tsx';

/** What failed, in a toast: the menu has closed by then. */
const quietly = (what: string, work: Promise<unknown>) => void work.catch((e: Error) => toast(`Couldn't ${what}: ${e.message}`));

/**
 * A trigger's ⋯ menu: Edit…, Check now, Pause or Resume, Priority ›, Duplicate to…, Sync from… (a copy whose original is
 * still there), Sync copies (an original with copies behind), History…, Delete (with Undo).
 */
export function triggerEntries(trigger: Trigger): MenuEntry[] {
  const all = useTriggers.getState().triggers;
  const origin = originOf(trigger, all);
  const { behind } = copiesOf(trigger, all);
  return [
    { label: 'Edit…', icon: <Pencil size={14} />, data: { 'data-trigger-menu-edit': true }, onSelect: () => openTriggerEditor({ root: trigger.projectRoot, trigger }) },
    {
      label: 'Check now',
      icon: <RefreshCw size={14} />,
      disabledReason: trigger.paused ? 'Resume it first' : useTriggers.getState().checking.has(trigger.id) ? 'Checking…' : undefined,
      data: { 'data-trigger-menu-check': true },
      onSelect: () => void checkTriggerNow(trigger),
    },
    trigger.paused
      ? { label: 'Resume', icon: <Play size={14} />, data: { 'data-trigger-menu-pause': 'resume' }, onSelect: () => quietly('resume it', resumeTriggers([trigger], { announce: true })) }
      : { label: 'Pause', icon: <Pause size={14} />, data: { 'data-trigger-menu-pause': 'pause' }, onSelect: () => quietly('pause it', pauseTriggers([trigger], { announce: true })) },
    {
      label: 'Priority',
      icon: <Flag size={14} />,
      data: { 'data-trigger-menu-priority': true },
      submenu: PRIORITIES.map((p) => ({
        label: p.label,
        checked: priorityOf(trigger) === p.value,
        data: { 'data-trigger-menu-priority-choice': p.value },
        onSelect: () => quietly('change its priority', changePriority(trigger, p.value)),
      })),
    },
    'separator',
    { label: 'Duplicate to…', icon: <Copy size={14} />, data: { 'data-trigger-menu-duplicate': true }, onSelect: () => openDuplicate(trigger) },
    // A copy whose original was deleted has nothing to sync from.
    ...(origin.state === 'live' ? [{ label: 'Sync from…', icon: <Waypoints size={14} />, data: { 'data-trigger-menu-sync': true }, onSelect: () => openSync(trigger) }] : []),
    ...(behind.length > 0 ? [{ label: behind.length === 1 ? 'Sync copies (1 is behind)' : `Sync copies (${behind.length} are behind)`, icon: <Waypoints size={14} />, data: { 'data-trigger-menu-sync-copies': true }, onSelect: () => openSyncCopies(trigger) }] : []),
    { label: 'History…', icon: <History size={14} />, data: { 'data-trigger-menu-history': true }, onSelect: () => openHistory(trigger) },
    'separator',
    { label: 'Delete', icon: <Trash2 size={14} />, danger: true, data: { 'data-trigger-menu-delete': true }, onSelect: () => quietly('delete it', deleteTrigger(trigger)) },
  ];
}
