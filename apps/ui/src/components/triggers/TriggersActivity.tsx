import { AlertTriangle, Clock, Pause, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Trigger, TriggerEvent } from '@seshboard/protocol/client';
import { useSessions } from '../../state/sessionsStore.ts';
import { clock, eventDetail, eventTitle, pausedLine, speakEvent, type EventSessionState } from '../../state/triggers.ts';
import { activityFeed } from '../../state/triggersActivity.ts';
import { openTriggerEditor, useTriggers } from '../../state/triggersStore.ts';
import { useTriggerSessions } from './useTriggerSessions.ts';

/** How many lines the feed shows at first, and how many more each "Show more" adds. */
const PAGE = 20;
const BOLT: Record<EventSessionState, string> = { working: 'text-accent-ink', 'needs-you': 'text-warn', finished: 'text-ok' };

function statusIcon(event: TriggerEvent, state: EventSessionState | null) {
  if (event.status === 'started') return <Zap size={14} className={state ? BOLT[state] : 'text-faint'} aria-hidden />;
  if (event.status === 'waiting' || event.status === 'queued') return <Clock size={14} className="text-muted" aria-hidden />;
  if (event.status === 'skipped') return <AlertTriangle size={14} className="text-caution" aria-hidden />;
  if (event.status === 'failed') return <AlertTriangle size={14} className="text-error" aria-hidden />;
  return <Zap size={14} className="text-faint" aria-hidden />;
}

/**
 * Recent activity under the Triggers view's list: what every trigger started, held back, skipped or failed, and which
 * are paused, newest first, in the words of each trigger's card. A click opens the session or run an event started,
 * else the trigger's card in the list (its editor when a filter hides it).
 */
export function TriggersActivity({ now, onOpenTrigger }: { now: number; onOpenTrigger(id: string): void }) {
  const triggers = useTriggers((s) => s.triggers);
  const events = useTriggers((s) => s.events);
  const { stateOf } = useTriggerSessions();
  const [count, setCount] = useState(PAGE);
  const feed = useMemo(() => activityFeed(triggers, events), [triggers, events]);
  if (triggers.length === 0) return null;

  const openTrigger = (trigger: Trigger) => {
    const row = document.querySelector(`[data-triggers-view] [data-trigger-row="${CSS.escape(trigger.id)}"]`);
    if (!row) return openTriggerEditor({ root: trigger.projectRoot, trigger });
    onOpenTrigger(trigger.id);
    row.scrollIntoView({ block: 'nearest' });
  };

  return (
    <section className="rounded-xl border border-border bg-card" aria-labelledby="triggers-activity-title" data-triggers-activity>
      <h2 id="triggers-activity-title" className="px-4 pt-3 pb-1 text-ui font-semibold text-text">
        Recent activity
      </h2>
      {feed.length === 0 ? (
        <p className="px-4 pb-3 text-ui text-muted" data-triggers-activity-empty>
          Nothing yet. What triggers start, hold back or skip shows here.
        </p>
      ) : (
        <ul className="grid gap-0.5 px-1 pb-1.5">
          {feed.slice(0, count).map((item) => {
            const { trigger } = item;
            if (item.kind === 'paused') {
              const why = pausedLine(trigger) ?? 'Paused.';
              return (
                <li key={`paused-${trigger.id}`}>
                  <button type="button" className="flex w-full min-w-0 items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-border/45" aria-label={`${trigger.name}, ${why}`} onClick={() => openTrigger(trigger)} data-triggers-activity-row data-triggers-activity-paused={trigger.id}>
                    <span className="flex w-4 shrink-0 justify-center">
                      <Pause size={14} className="text-caution" aria-hidden />
                    </span>
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="truncate text-body text-text">{trigger.name}</span>
                      <span className="truncate text-meta text-muted">{why}</span>
                    </span>
                    <span className="shrink-0 text-meta text-muted">{clock(item.at, now)}</span>
                  </button>
                </li>
              );
            }
            const { event } = item;
            const state = event.status === 'started' ? stateOf(event) : null;
            // A pipeline run opens its run row.
            const target = event.status === 'started' ? (event.runId ?? event.sessionId) : null;
            return (
              <li key={event.id}>
                <button
                  type="button"
                  className="flex w-full min-w-0 items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-border/45"
                  aria-label={`${trigger.name}: ${speakEvent(event, state)}`}
                  onClick={() => (target ? useSessions.getState().select(target) : openTrigger(trigger))}
                  data-triggers-activity-row
                  data-trigger-event={event.id}
                  data-trigger-event-status={event.status}
                >
                  <span className="flex w-4 shrink-0 justify-center">{statusIcon(event, state)}</span>
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate text-body text-text">{eventTitle(event)}</span>
                    <span className="truncate text-meta text-muted">
                      <span className="text-text/80" data-triggers-activity-trigger>
                        {trigger.name}
                      </span>
                      {` · ${eventDetail(event, now)}`}
                    </span>
                  </span>
                  <span className="shrink-0 text-meta text-muted">{clock(item.at, now)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {feed.length > count && (
        <button type="button" className="mb-3 ml-4 w-fit text-meta text-muted hover:text-text" onClick={() => setCount(count + PAGE)} data-triggers-activity-more>
          Show more ({feed.length - count} left)
        </button>
      )}
    </section>
  );
}
