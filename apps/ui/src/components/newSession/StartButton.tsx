import { ListEnd, Play, Repeat, Zap } from 'lucide-react';
import { formatKeys, keysFor } from '../../lib/shortcuts.ts';
import type { MenuEntry } from '../Menu.tsx';
import { SplitButton } from '../ui/SplitButton.tsx';
import type { StartAction, StartButtonState } from './startMenu.ts';

type DataHooks = Record<`data-${string}`, string | boolean>;

const ITEM_DATA: Record<StartAction, DataHooks> = {
  start: { 'data-start-session': true },
  'start-one': { 'data-start-one-session': true },
  'start-anyway': { 'data-start-anyway': true },
  queue: { 'data-queue-add': true },
  schedule: { 'data-schedule-add': true },
  trigger: { 'data-trigger-add': true },
  pipeline: { 'data-run-pipeline-start': true },
  'start-worktree': { 'data-start-worktree': true },
  'save-schedule': { 'data-schedule-edit-save': true },
  'save-run': { 'data-schedule-edit-save-run': true },
};

/**
 * Start with its menu, in New session and the palette's prompt step: the main part starts (⌘↵), or runs the pipeline
 * picked in Run as; the ▾ offers Start session (Start one session with a pipeline picked), Add to queue (⌘⇧↵),
 * Schedule…, Start when… and Start in a new worktree. The keys work without the menu; the message box (or the prompt
 * step) handles them.
 */
export function StartButton({
  state,
  onAction,
  data,
  itemData,
}: {
  state: StartButtonState;
  onAction(action: StartAction): void;
  data?: DataHooks;
  itemData?: Partial<Record<StartAction, DataHooks>>;
}) {
  const entryOf = (item: StartButtonState['items'][number]): MenuEntry => ({
    label: item.label,
    icon: item.action === 'queue' ? <ListEnd size={14} /> : item.action === 'schedule' ? <Repeat size={14} /> : item.action === 'save-run' ? <Play size={14} /> : item.action === 'trigger' ? <Zap size={14} /> : undefined,
    hint: item.shortcut ? formatKeys(keysFor(item.shortcut)) : undefined,
    disabled: item.disabled,
    onSelect: () => onAction(item.action),
    data: { ...ITEM_DATA[item.action], ...itemData?.[item.action] },
  });
  const entries: MenuEntry[] = state.items.map(entryOf);
  // Starting is blocked but queueing isn't (the focus limit): the menu says why.
  if (state.disabled && !state.menuDisabled && state.reason) entries.push({ note: state.reason });
  // Items another provider can't do yet: one line says so ("Not with GitHub Copilot yet").
  const itemReason = state.items.find((item) => item.reason)?.reason;
  if (itemReason) entries.push({ note: itemReason });
  return (
    <SplitButton
      onClick={() => onAction(state.main)}
      shortcut={state.sending ? undefined : (state.shortcut ?? undefined)}
      icon={state.main === 'queue' ? <ListEnd size={14} aria-hidden /> : state.main === 'schedule' ? <Repeat size={14} aria-hidden /> : undefined}
      disabled={state.disabled}
      reason={state.reason}
      entries={entries}
      menuDisabled={state.menuDisabled}
      menuLabel={state.main === 'save-schedule' ? 'More ways to save' : 'More ways to start'}
      data={{ ...data, 'data-start-main': state.main }}
      menuData={{ 'data-start-menu': true }}
    >
      {state.label}
    </SplitButton>
  );
}
