import { Flag, Pause, Pencil, Play, RefreshCw, Trash2 } from 'lucide-react';
import type { Trigger } from '@seshboard/protocol/client';
import { PRIORITIES, priorityOf } from '../../state/triggers.ts';
import { pauseTriggers, resumeTriggers } from '../../state/triggersActions.ts';
import { checkTriggerNow, deleteTrigger, openTriggerEditor, setTriggerPriority, useTriggers } from '../../state/triggersStore.ts';
import { toast } from '../../state/toastStore.ts';
import type { MenuEntry } from '../Menu.tsx';

/** What failed, in a toast: the menu has closed by then. */
const quietly = (what: string, work: Promise<unknown>) => void work.catch((e: Error) => toast(`Couldn't ${what}: ${e.message}`));

/** A trigger's ⋯ menu: Edit…, Check now, Pause or Resume, Priority ›, Delete (with Undo). */
export function triggerEntries(trigger: Trigger): MenuEntry[] {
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
      ? { label: 'Resume', icon: <Play size={14} />, data: { 'data-trigger-menu-pause': 'resume' }, onSelect: () => quietly('resume it', resumeTriggers([trigger])) }
      : { label: 'Pause', icon: <Pause size={14} />, data: { 'data-trigger-menu-pause': 'pause' }, onSelect: () => quietly('pause it', pauseTriggers([trigger])) },
    {
      label: 'Priority',
      icon: <Flag size={14} />,
      data: { 'data-trigger-menu-priority': true },
      submenu: PRIORITIES.map((p) => ({
        label: p.label,
        checked: priorityOf(trigger) === p.value,
        data: { 'data-trigger-menu-priority-choice': p.value },
        onSelect: () => quietly('change its priority', setTriggerPriority(trigger, p.value)),
      })),
    },
    'separator',
    { label: 'Delete', icon: <Trash2 size={14} />, danger: true, data: { 'data-trigger-menu-delete': true }, onSelect: () => quietly('delete it', deleteTrigger(trigger)) },
  ];
}
