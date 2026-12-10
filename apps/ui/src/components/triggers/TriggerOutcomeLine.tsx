import { useEffect, useState } from 'react';
import type { TriggerEvent, TriggerOutcome } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useTriggers } from '../../state/triggersStore.ts';
import { outcomeLine } from '../../state/triggersList.ts';
import { useCostFormat } from '../usage/useCost.ts';

/**
 * What a trigger's starts of the last 30 days cost and what came of them, under its card's details. Asked again only
 * when its events move on or it starts something, not on every check. Nothing before the engine answers; the cost is
 * left out while Show estimated cost is off. It wraps in a narrow pane, so the last counts stay in view.
 */
export function TriggerOutcomeLine({ triggerId, events }: { triggerId: string; events: readonly TriggerEvent[] }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const format = useCostFormat();
  const [outcome, setOutcome] = useState<TriggerOutcome | null>(null);
  const links = useTriggers((s) => {
    let n = 0;
    for (const link of s.bySession.values()) if (link.triggerId === triggerId) n++;
    return n;
  });
  const changes = `${links}|${events.map((e) => `${e.id}:${e.status}:${e.sessionId ?? ''}:${e.runId ?? ''}:${e.doneAt ?? ''}`).join(',')}`;
  useEffect(() => {
    if (!client) return;
    let alive = true;
    void client.call('triggers.outcome', { id: triggerId }).then(
      (result) => alive && setOutcome(result.outcome),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [client, triggerId, changes]);
  if (!outcome) return null;
  const cost = format ? format(outcome.usd) : null;
  const tooltip = `The sessions and pipeline runs it started in the last ${outcome.days} days, each counted once.${format ? ` The cost is what their tokens would cost at API prices.${outcome.partial ? ' A model without a known price is left out.' : ''} Your plan is not billed per token.` : ''}`;
  return (
    <p className="text-meta text-muted tabular-nums" data-tooltip={tooltip} data-trigger-outcome>
      {outcomeLine(outcome, cost)}
    </p>
  );
}
