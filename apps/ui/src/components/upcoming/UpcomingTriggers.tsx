import { Play, Zap } from 'lucide-react';
import { useMemo } from 'react';
import type { Trigger, TriggerEvent } from '@seshboard/protocol/client';
import { eventDetail, eventTitle, speakEvent } from '../../state/triggers.ts';
import { needsYouReason, projectSwitch, untilClock } from '../../state/triggerSwitches.ts';
import { turnTriggersOn } from '../../state/triggersActions.ts';
import { startTriggerEvent, useTriggers } from '../../state/triggersStore.ts';
import { openTriggers } from '../../state/triggersViewStore.ts';
import { useTriggersListContext } from '../../state/useTriggersListContext.ts';
import { TriggerRow } from '../triggers/TriggerRow.tsx';
import { Button } from '../ui/Button.tsx';
import { SectionHeader } from '../ui/SectionHeader.tsx';

const CARD = 'grid content-start gap-1 rounded-xl border border-border bg-card p-3';

/**
 * Upcoming's Triggers: only what is about to happen or needs you. A line while triggers are off (all of them, or a
 * project's) with Turn on, the triggers that need you as rows, and the events that wait for a slot with Start now.
 * The full list, with Pause and Resume, is in the Triggers view.
 */
export function TriggersCard({ triggers, events, now, nameOf, always = false }: { triggers: Trigger[]; events: TriggerEvent[]; now: number; nameOf(root: string): string; always?: boolean }) {
  const ctx = useTriggersListContext(now);
  const global = useTriggers((s) => s.settings.switch);
  const needing = useMemo(() => triggers.filter((t) => needsYouReason(t, now) !== null), [triggers, now]);
  const byTrigger = useMemo(() => {
    const map = new Map<string, TriggerEvent[]>();
    for (const event of events) map.set(event.triggerId, [...(map.get(event.triggerId) ?? []), event]);
    return map;
  }, [events]);
  const none: TriggerEvent[] = useMemo(() => [], []);
  const shownIds = new Set(triggers.map((t) => t.id));
  const waiting = events.filter((e) => e.status === 'waiting' && shownIds.has(e.triggerId)).sort((a, b) => a.createdAt - b.createdAt);
  const names = new Map(triggers.map((t) => [t.id, t]));
  // Projects of the shown triggers whose switch is off (all of them when the global one is).
  const offProjects = useMemo(() => [...new Set(triggers.map((t) => t.projectRoot))].filter((root) => !projectSwitch(ctx.switches, root).on), [triggers, ctx.switches]);
  const quiet = global.on && offProjects.length === 0 && needing.length === 0 && waiting.length === 0;
  if (quiet && !always) return null;
  return (
    <section aria-labelledby="upcoming-triggers" className={CARD} data-upcoming-triggers>
      <div className="flex min-w-0 items-center gap-3 px-1 pb-1">
        <SectionHeader as="h2" headingId="upcoming-triggers" count={needing.length + waiting.length || null} className="min-w-0 flex-1">
          <Zap size={13} className="shrink-0" aria-hidden />
          Triggers
        </SectionHeader>
        <button type="button" className="shrink-0 text-ui text-link hover:underline" onClick={() => openTriggers()} data-upcoming-triggers-all>
          See all in Triggers
        </button>
      </div>
      {!global.on && (
        <div className="flex min-w-0 items-center gap-2.5 rounded-lg px-1 py-2" data-upcoming-triggers-off="all">
          <span className="grid min-w-0 flex-1 gap-px">
            <span className="truncate text-body text-text">{global.offUntil === null ? 'Triggers are off' : `Triggers are off until ${untilClock(global.offUntil, now)}`}</span>
            <span className="truncate text-meta text-faint">Nothing is checked or started.</span>
          </span>
          <Button size="md" onClick={() => void turnTriggersOn({ kind: 'all' })} data-upcoming-triggers-turn-on>
            Turn on
          </Button>
        </div>
      )}
      {global.on &&
        offProjects.map((root) => {
          const sw = projectSwitch(ctx.switches, root);
          return (
            <div key={root} className="flex min-w-0 items-center gap-2.5 rounded-lg px-1 py-2" data-upcoming-triggers-off={root}>
              <span className="grid min-w-0 flex-1 gap-px">
                <span className="truncate text-body text-text">{sw.offUntil === null ? `${nameOf(root)} triggers are off` : `${nameOf(root)} triggers are off until ${untilClock(sw.offUntil, now)}`}</span>
                <span className="truncate text-meta text-faint">Nothing there is checked or started.</span>
              </span>
              <Button size="md" onClick={() => void turnTriggersOn({ kind: 'project', root })} data-upcoming-triggers-turn-on>
                Turn on
              </Button>
            </div>
          );
        })}
      {needing.length > 0 && (
        <div className="grid gap-0.5" data-upcoming-triggers-needs-you>
          {needing.map((trigger) => (
            <TriggerRow key={trigger.id} trigger={trigger} events={byTrigger.get(trigger.id) ?? none} now={now} ctx={ctx} compact showProject />
          ))}
        </div>
      )}
      {quiet && <p className="px-1 pb-1 text-ui text-muted">Nothing is waiting or needs you.</p>}
      {waiting.length > 0 && (
        <>
          <h3 className="mt-2 px-1 text-meta font-semibold tracking-wide text-muted uppercase">Waiting for a slot</h3>
          <ul className="grid gap-0.5">
            {waiting.map((event, i) => (
              <li key={event.id} className="flex min-w-0 items-center gap-2.5 rounded-lg px-1 py-2" aria-label={speakEvent(event, null, { position: i + 1, of: waiting.length })} data-upcoming-trigger-event={event.id}>
                <span className="w-5 shrink-0 text-right text-meta text-faint tabular-nums" aria-hidden>
                  {i + 1}
                </span>
                <span className="grid min-w-0 flex-1 gap-px">
                  <span className="truncate text-body text-text">{eventTitle(event)}</span>
                  <span className="truncate text-meta text-faint">
                    {eventDetail(event, now)} · {names.get(event.triggerId)?.name ?? ''}
                  </span>
                </span>
                <Button size="md" icon={<Play size={11} fill="currentColor" aria-hidden />} onClick={() => void startTriggerEvent(event)} data-trigger-event-start>
                  Start now
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
