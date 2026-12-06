import { useEffect, useState, type ReactNode } from 'react';
import { ChevronLeft, Pause, Play } from 'lucide-react';
import { OFF_CHOICES, REMOTE_FEATURE_AUTOMATION, type OffChoice, type RemoteAutomation } from '@seshboard/protocol/remote-client';
import { schedulesLine, triggerRows, triggersLine, type TriggerRow } from '../lib/automation.ts';
import type { Client } from './Connected.tsx';
import { MenuButton, type MenuItem } from './Menu.tsx';
import { useNow } from './SessionList.tsx';
import { toast } from './Toasts.tsx';
import { Button, ComputerTag, RoundButton } from './ui.tsx';

/** A paired computer as the Triggers page needs it. */
export interface AutomationComputer {
  id: string;
  name: string;
  client: Client;
  features: readonly string[];
}

/** The switch of the app's look: yellow while on, with its name for screen readers. */
function Switch({ on, label, onChange, hook }: { on: boolean; label: string; onChange: (on: boolean) => void; hook: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${on ? 'bg-accent' : 'bg-faint/40'}`}
      data-remote-automation-switch={hook}
    >
      <span className={`absolute top-1 left-1 size-5 rounded-full shadow-sm transition-transform ${on ? 'translate-x-5 bg-on-accent' : 'bg-white'}`} aria-hidden />
    </button>
  );
}

/** A switch with its line and its "off for a while" menu. Turning on sends no answers: the computer's settings decide. */
function SwitchRow({ title, line, on, hook, onTurnOn, onTurnOff }: { title: string; line: string; on: boolean; hook: string; onTurnOn: () => void; onTurnOff: (choice: OffChoice) => void }) {
  const items: MenuItem[] = [{ kind: 'header', title: `Turn off ${title.toLowerCase()}`, detail: 'Sessions that already run keep going.' }, ...OFF_CHOICES.map((c): MenuItem => ({ label: c.label, onSelect: () => onTurnOff(c.value), hook: `${hook}-${c.value}` }))];
  return (
    <div className="flex min-h-16 items-center gap-3 px-3 py-2" data-remote-automation-row={hook}>
      <span className="min-w-0 flex-1">
        <span className="block text-body">{title}</span>
        <span className="block text-meta text-muted" data-remote-automation-line={hook}>
          {line}
        </span>
      </span>
      {on && <MenuButton label={`Turn ${title.toLowerCase()} off for a while`} items={items} />}
      <Switch on={on} label={on ? `Turn off ${title.toLowerCase()}` : `Turn on ${title.toLowerCase()}`} onChange={(next) => (next ? onTurnOn() : onTurnOff('manual'))} hook={hook} />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1" aria-label={title}>
      <h2 className="px-1 text-meta font-semibold tracking-wide text-faint uppercase">{title}</h2>
      {children}
    </section>
  );
}

/**
 * One computer's triggers and schedules: the switch over all triggers and the one over all schedules (off for 1 hour,
 * until tomorrow morning, or until you turn them on), then every trigger with its own Pause and Resume and why it
 * doesn't run, in the computer's words. Turning on never shows a dialog: nothing is sent for what came in meanwhile or
 * what came due, so each trigger's own choice, else the computer's Triggers settings, decide (Ask starts) and each
 * schedule follows its own Missed setting.
 */
function ComputerAutomation({ computer, label }: { computer: AutomationComputer & { client: NonNullable<Client> }; label: boolean }) {
  const now = useNow();
  const [data, setData] = useState<RemoteAutomation | null>(null);
  const [failed, setFailed] = useState(false);
  const { client } = computer;
  useEffect(() => {
    let current = true;
    const take = (next: RemoteAutomation) => current && (setData(next), setFailed(false));
    void client.call('automation.get', {}).then(take, () => current && setFailed(true));
    const off = client.on('automation.changed', take);
    return () => {
      current = false;
      off();
    };
  }, [client]);

  /** What a call that failed says; the list is read again either way, so the page shows what is true. */
  const run = (work: Promise<unknown>, what: string) =>
    void work.then(
      () => client.call('automation.get', {}).then(setData, () => {}),
      () => toast(`Couldn't ${what}.`, { tone: 'error' }),
    );
  const setSwitch = (what: 'triggers' | 'schedules', on: boolean, choice?: OffChoice) => run(client.call('automation.setSwitch', { what, on, ...(choice ? { off: choice } : {}) }), `turn ${what} ${on ? 'on' : 'off'}`);
  const setPaused = (row: TriggerRow, paused: boolean) => run(client.call('automation.setTriggerPaused', { id: row.id, paused }), `${paused ? 'pause' : 'resume'} ${row.name}`);

  if (!data) {
    return (
      <p className="py-6 text-center text-body text-muted" data-remote-automation-loading>
        {failed ? "The triggers didn't come." : 'Loading…'}
      </p>
    );
  }
  const rows = triggerRows(data.triggers, now);
  return (
    <div className="flex flex-col gap-4" data-remote-automation-computer={computer.id}>
      {label && <ComputerTag name={computer.name} />}
      <Section title="Switches">
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <SwitchRow title="All triggers" line={triggersLine(data, now)} on={data.triggersSwitch.on} hook="triggers" onTurnOn={() => setSwitch('triggers', true)} onTurnOff={(choice) => setSwitch('triggers', false, choice)} />
          <div className="border-t border-border">
            <SwitchRow title="All schedules" line={schedulesLine(data, now)} on={data.schedulesSwitch.on} hook="schedules" onTurnOn={() => setSwitch('schedules', true)} onTurnOff={(choice) => setSwitch('schedules', false, choice)} />
          </div>
        </div>
      </Section>
      <Section title="Triggers">
        {rows.length > 0 ? (
          <ul className="overflow-hidden rounded-xl border border-border bg-card" data-remote-automation-triggers>
            {rows.map((row, index) => (
              <li key={row.id} className={`flex min-h-14 items-center gap-3 py-2 pr-2 pl-3 ${index ? 'border-t border-border' : ''} ${row.needsYou ? 'bg-caution/10' : ''}`} data-remote-automation-trigger={row.id} data-held={row.held || undefined} data-paused={row.paused || undefined}>
                <span className={`min-w-0 flex-1 ${row.held ? 'opacity-55' : ''}`}>
                  <span className="block truncate text-body">{row.name}</span>
                  <span className="block truncate text-meta text-muted">{row.project}</span>
                  {row.hours && (
                    <span className="block truncate text-meta text-muted" data-remote-automation-hours>
                      {row.hours}
                    </span>
                  )}
                </span>
                {/* An imported trigger says one thing: where to check it. Its pause note says the same in other words. */}
                {row.why && row.canResume && (
                  <span className={`max-w-[45%] text-right text-meta ${row.needsYou ? 'text-caution' : 'text-muted'}`} data-remote-automation-why>
                    {row.why}
                  </span>
                )}
                {row.paused && !row.canResume ? (
                  <span className="max-w-[40%] shrink-0 text-right text-meta text-muted" data-remote-automation-check={row.id}>
                    Imported. Check it on your computer
                  </span>
                ) : (
                  <Button variant="secondary" size="md" onClick={() => setPaused(row, !row.paused)} className="shrink-0" data-remote-automation-pause={row.id}>
                    {row.paused ? <Play className="size-4" aria-hidden /> : <Pause className="size-4" aria-hidden />}
                    {row.paused ? 'Resume' : 'Pause'}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-4 text-center text-body text-muted">No triggers yet. Set them up in a project on your computer.</p>
        )}
      </Section>
    </div>
  );
}

/**
 * The Triggers page: each connected computer's switches and triggers (a route of its own, as Settings and Done are, so
 * the back gesture returns). The phone has no Upcoming page, so this is where its Pause and Resume live.
 */
export function AutomationView({ computers, labels, onBack, banner }: { computers: readonly AutomationComputer[]; labels: boolean; onBack: () => void; banner: ReactNode }) {
  const able = computers.filter((c): c is AutomationComputer & { client: NonNullable<Client> } => !!c.client && c.features.includes(REMOTE_FEATURE_AUTOMATION));
  const older = computers.filter((c) => c.client && !c.features.includes(REMOTE_FEATURE_AUTOMATION));
  return (
    <div className="flex h-full flex-col bg-bg" data-remote-automation>
      <header className="safe-top flex items-center gap-1 px-2 pb-2">
        <RoundButton aria-label="Back" onClick={onBack} data-remote-automation-back>
          <ChevronLeft aria-hidden />
        </RoundButton>
        <h1 className="min-w-0 flex-1 truncate pl-1 text-title font-semibold">Triggers and schedules</h1>
      </header>
      {banner}
      <main className="safe-bottom min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 pt-2 pb-6">
          <p className="text-meta text-muted">Turn all triggers or all schedules off for a while, or pause one trigger. Turning them on again here doesn't ask what to do with what came in: your computer's Triggers settings decide, and each schedule follows its own Missed setting.</p>
          {able.map((c) => (
            <ComputerAutomation key={c.id} computer={c} label={labels} />
          ))}
          {able.length === 0 && <p className="py-8 text-center text-body text-muted">{older.length ? '' : 'No computer is connected.'}</p>}
          {older.map((c) => (
            <p key={c.id} className="text-meta text-muted" data-remote-automation-older={c.id}>
              Update Seshboard on {c.name || 'your computer'} to see its triggers here.
            </p>
          ))}
        </div>
      </main>
    </div>
  );
}
