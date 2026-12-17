import { ChevronRight, MoreHorizontal } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Trigger, TriggerEvent } from '@seshboard/protocol/client';
import { lastStartedWord, rowStats, startsLine, statusParts, watchLine, type ListContext, type RowStats } from '../../state/triggersList.ts';
import { needsYouReason, runState } from '../../state/triggerSwitches.ts';
import { priorityOf } from '../../state/triggers.ts';
import { pauseTriggers, resumeTriggers } from '../../state/triggersActions.ts';
import { openUpcoming } from '../../state/upcomingStore.ts';
import { Menu } from '../Menu.tsx';
import { MissingProfile } from '../sync/MissingProfile.tsx';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { PriorityChip } from './PriorityChip.tsx';
import { SourceIcon } from './TriggerEditor.tsx';
import { triggerEntries } from './triggerMenu.tsx';
import { useCopyParts } from './useCopyParts.ts';
import { useTriggerSessions } from './useTriggerSessions.ts';

/** The columns of the wide layout (the nearest `@container`, the view or the tab's list, is at least this wide): trigger, starts with, priority, status. */
export const ROW_COLUMNS = 'grid-cols-[minmax(0,2.2fr)_minmax(0,1.5fr)_4.5rem_minmax(0,1.8fr)]';
export const ROW_WIDE = '@min-[900px]:grid @min-[900px]:grid-cols-[minmax(0,2.2fr)_minmax(0,1.5fr)_4.5rem_minmax(0,1.8fr)] @min-[900px]:items-center @min-[900px]:gap-3';

/** The numbers the row shows for a trigger, from its events and this window's sessions. */
export function useRowStats(trigger: Trigger, events: readonly TriggerEvent[], now: number): RowStats {
  const { busy } = useTriggerSessions();
  return useMemo(() => rowStats(trigger, events, busy, now), [trigger, events, busy, now]);
}

/**
 * One trigger as a row: its own switch, what it watches, what it starts with, its status (why it doesn't run, or when it
 * was checked and how busy it is), when it last started and how many events it found in 7 days, and a ⋯ menu. The one
 * row for the Triggers view, a project's Triggers tab and Upcoming's card (`compact`: no numbers, no columns).
 * A click on the row opens or closes what is under it (`onToggle`); `selected` adds a checkbox for bulk actions.
 * A higher switch that is off draws the row dimmed, its own switch as set, and the status says why.
 */
export function TriggerRow({
  trigger,
  events,
  now,
  ctx,
  expanded = false,
  onToggle,
  selected,
  onSelect,
  compact = false,
  showProject = false,
}: {
  trigger: Trigger;
  events: readonly TriggerEvent[];
  now: number;
  ctx: ListContext;
  expanded?: boolean;
  onToggle?(): void;
  /** Whether it is ticked; `undefined`: no checkbox. */
  selected?: boolean;
  onSelect?(on: boolean): void;
  compact?: boolean;
  /** The project's name after the trigger's (Upcoming lists several projects). */
  showProject?: boolean;
}) {
  const stats = useRowStats(trigger, events, now);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const state = runState(trigger, ctx.switches);
  const held = state === 'off-all' || state === 'off-project';
  const needs = needsYouReason(trigger, now) !== null;
  const status = statusParts(trigger, stats, ctx.switches, now);
  const dim = held || trigger.paused ? 'opacity-55' : '';
  const starts = startsLine(trigger, ctx);
  const priority = priorityOf(trigger);
  const copies = useCopyParts(trigger);

  return (
    <div
      className={`flex min-w-0 items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-border/45 ${needs ? 'bg-caution/10' : ''} ${expanded ? 'bg-border/30' : ''}`}
      data-trigger-row={trigger.id}
      data-trigger-state={state}
      data-trigger-priority={priority}
      data-trigger-needs-you={needs || undefined}
      data-expanded={expanded || undefined}
    >
      {selected !== undefined && <Checkbox checked={selected} onChange={(on) => onSelect?.(on)} label={`Select ${trigger.name}`} dataAttrs={{ 'data-trigger-select': true }} />}
      {/* The trigger's own switch, as you set it: dimmed (not changed) while a switch above is off. */}
      <span className={held ? 'opacity-55' : ''}>
        <Switch
          checked={!trigger.paused}
          label={trigger.paused ? `Resume ${trigger.name}` : `Pause ${trigger.name}`}
          onChange={(on) => void (on ? resumeTriggers([trigger], { announce: true }) : pauseTriggers([trigger], { announce: true }))}
          dataAttrs={{ 'data-trigger-switch': true, 'data-trigger-switch-on': !trigger.paused }}
        />
      </span>
      <span className={dim}>
        <SourceIcon kind={trigger.source.kind} size={compact ? 24 : 28} />
      </span>
      <div className={`min-w-0 flex-1 ${compact ? '' : ROW_WIDE}`}>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={onToggle ? expanded : undefined}
          disabled={!onToggle}
          className="group flex min-w-0 items-center gap-1.5 text-left disabled:cursor-default"
          data-trigger-row-toggle
        >
          {onToggle && <ChevronRight size={12} className={`shrink-0 text-faint transition-transform ${expanded ? 'rotate-90' : ''}`} aria-hidden />}
          <span className={`grid min-w-0 gap-px ${dim}`}>
            <span className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 truncate text-ui font-medium text-text" data-trigger-row-name>
                {trigger.name}
                {showProject && <span className="font-normal text-muted"> · {ctx.projectName(trigger.projectRoot)}</span>}
              </span>
              {/* Where there are no columns (narrow, or Upcoming's card), only a priority that isn't Normal says so, after the name, which gives way to it. */}
              {priority !== 'normal' && <PriorityChip priority={priority} className={compact ? '' : '@min-[900px]:hidden'} data-trigger-row-priority-inline />}
            </span>
            <span className="truncate text-meta text-muted" data-trigger-row-watch>
              {watchLine(trigger, ctx.login(trigger.projectRoot))}
            </span>
          </span>
        </button>
        {!compact && (
          <span className={`block truncate text-meta text-muted @min-[900px]:text-ui ${dim}`} data-trigger-row-starts>
            {starts}
          </span>
        )}
        {!compact && (
          <span className={`hidden @min-[900px]:block ${dim}`} data-trigger-row-priority={priority}>
            <PriorityChip priority={priority} />
          </span>
        )}
        <span className={`block truncate text-meta ${needs ? 'text-caution' : 'text-muted'}`} data-trigger-row-status>
          <MissingProfile profileId={trigger.draft.profileId} />
          {status.map((part, i) => (
            <span key={part.text}>
              {i > 0 && ' · '}
              {part.link ? (
                <button type="button" className="text-link hover:underline" onClick={() => openUpcoming({ kind: part.link === 'queue' ? 'queue' : 'triggers' })} data-trigger-row-link={part.link}>
                  {part.text}
                </button>
              ) : (
                <span className={part.tone === 'warn' ? 'text-caution' : ''}>{part.text}</span>
              )}
            </span>
          ))}
          {copies.map((part) => (
            <span key={part.hook}>
              {' · '}
              <span className={part.tone === 'warn' ? 'text-caution' : ''} data-trigger-copy={part.hook}>
                {part.text}
              </span>
            </span>
          ))}
        </span>
      </div>
      {!compact && (
        <>
          <span className={`hidden w-20 shrink-0 text-meta text-muted tabular-nums @min-[900px]:block ${dim}`} data-trigger-row-last-started aria-label={`Last started ${lastStartedWord(stats.lastStartedAt, now)}`}>
            {lastStartedWord(stats.lastStartedAt, now)}
          </span>
          <span className={`hidden w-10 shrink-0 text-meta text-muted tabular-nums @min-[900px]:block ${dim}`} data-trigger-row-events aria-label={`${stats.events7d} events in 7 days`}>
            {stats.events7d}
          </span>
        </>
      )}
      <Button
        variant="quiet"
        size="sm"
        iconOnly
        icon={<MoreHorizontal size={15} aria-hidden />}
        aria-label={`More for ${trigger.name}`}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setMenu({ x: rect.right - 220, y: rect.bottom + 4 });
        }}
        data-trigger-more
      />
      {menu && <Menu x={menu.x} y={menu.y} entries={triggerEntries(trigger)} label={`${trigger.name} menu`} onClose={() => setMenu(null)} />}
    </div>
  );
}
