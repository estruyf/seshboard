import { Plus, ShieldCheck, Zap } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { comparePriority } from '../../state/triggersList.ts';
import { projectSwitch, untilClock } from '../../state/triggerSwitches.ts';
import { turnTriggersOff, turnTriggersOn } from '../../state/triggersActions.ts';
import { loadRepoInfo, openTriggerEditor, useTriggers } from '../../state/triggersStore.ts';
import { useTriggersListContext } from '../../state/useTriggersListContext.ts';
import { Button } from '../ui/Button.tsx';
import { OffSwitch } from './OffSwitch.tsx';
import { TriggerCard } from './TriggerCard.tsx';
import { TriggerRow } from './TriggerRow.tsx';

/** The time it is, again every 30 seconds: "checked 2m ago" moves on. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * A project's Triggers tab: the project's own triggers switch at the top (off for a while), its triggers as rows (the
 * same row as the Triggers view; a click opens the card with its events), and New trigger. Under the list, the line that
 * says what triggers never do. Without triggers, "No triggers yet".
 */
export function TriggersTab({ root }: { root: string }) {
  const now = useNow();
  const all = useTriggers((s) => s.triggers);
  const events = useTriggers((s) => s.events);
  const ctx = useTriggersListContext(now);
  // High first, as the engine goes through them when something is short.
  const triggers = useMemo(() => all.filter((t) => t.projectRoot === root).sort(comparePriority(ctx)), [all, root, ctx]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const byTrigger = useMemo(() => {
    const map = new Map<string, typeof events>();
    for (const event of events) map.set(event.triggerId, [...(map.get(event.triggerId) ?? []), event]);
    return map;
  }, [events]);
  const none = useMemo(() => [], []);
  const sw = projectSwitch(ctx.switches, root);
  const create = () => openTriggerEditor({ root, trigger: null });
  // Who gh is signed in as, for the cards' `@login`.
  useEffect(() => {
    if (triggers.some((t) => t.source.kind !== 'ci')) void loadRepoInfo(root).catch(() => {});
  }, [root, triggers]);

  return (
    <div className="grid gap-4" data-triggers-tab={root}>
      <div className="flex flex-wrap items-start gap-4">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 className="text-title font-semibold">Triggers</h2>
          <p className="text-ui text-muted">Start a session when something happens. Seshboard checks GitHub through gh, on this computer only.</p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <OffSwitch label="this project's triggers" framed on={sw.on} onTurnOn={() => void turnTriggersOn({ kind: 'project', root })} onTurnOff={(choice) => void turnTriggersOff({ kind: 'project', root }, choice)} hook="triggers-project-tab" />
          <Button variant="primary" size="lg" icon={<Plus size={14} aria-hidden />} onClick={create} className="shrink-0" data-trigger-new>
            New trigger
          </Button>
        </div>
      </div>
      {!sw.on && (
        <p className="text-ui text-caution" data-triggers-project-off>
          {sw.offUntil === null ? 'Triggers of this project are off.' : `Triggers of this project are off until ${untilClock(sw.offUntil, now)}.`} Nothing here is checked or started.
        </p>
      )}
      {triggers.length === 0 ? (
        <div className="grid justify-items-center gap-1.5 rounded-xl border border-dashed border-edge px-6 py-10 text-center" data-triggers-empty>
          <Zap size={24} className="text-trigger" aria-hidden />
          <h3 className="mt-1 text-title font-semibold">No triggers yet</h3>
          <p className="max-w-md text-ui text-muted">Start a session when CI fails on a branch, or when an issue gets a label or is assigned to you.</p>
          <Button icon={<Plus size={13} aria-hidden />} onClick={create} className="mt-2">
            New trigger
          </Button>
        </div>
      ) : (
        <div className="@container grid gap-0.5 rounded-xl border border-border bg-card p-1" data-triggers-rows>
          {triggers.map((trigger) => (
            <div key={trigger.id}>
              <TriggerRow
                trigger={trigger}
                events={byTrigger.get(trigger.id) ?? none}
                now={now}
                ctx={ctx}
                expanded={open.has(trigger.id)}
                onToggle={() =>
                  setOpen((s) => {
                    const next = new Set(s);
                    if (next.has(trigger.id)) next.delete(trigger.id);
                    else next.add(trigger.id);
                    return next;
                  })
                }
              />
              {open.has(trigger.id) && (
                <div className="px-3 pt-1 pb-3">
                  <TriggerCard trigger={trigger} events={byTrigger.get(trigger.id) ?? none} now={now} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <p className="flex items-start gap-2 text-ui text-muted" data-triggers-shield>
        <ShieldCheck size={14} className="mt-0.5 shrink-0" aria-hidden />
        Triggered sessions never bypass permissions. Seshboard only writes state labels to GitHub, and only when they're on.
      </p>
    </div>
  );
}
