import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { BUILTIN_PROFILE_ID, TRIGGER_LIMITS, type ActiveHours, type TriggerSettings, type TurnOnChoice } from '@seshboard/protocol/client';
import { modelLabel } from '../../lib/autoModel.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { useStartableProfiles } from '../../state/providersStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { backOnLine, capPatch, clampHighSlots, highSlotsMax } from '../../state/triggerSwitches.ts';
import { fitSelection } from '../../state/triggersDuplicate.ts';
import { loadFitProfiles, useTriggersCopy } from '../../state/triggersCopyStore.ts';
import { latestTriggerSettings, queueTriggerSettings, turnTriggersOff, turnTriggersOn, useTriggerSettingsLocal } from '../../state/triggersActions.ts';
import { useTriggers } from '../../state/triggersStore.ts';
import { WAITING_CHOICES, waitingChoice, waitingFields, type WaitingChoice } from '../../state/triggers.ts';
import { PROFILE_DOT } from '../profiles/ProfileBadge.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { Select } from '../ui/Select.tsx';
import { Stepper } from '../ui/Stepper.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { OffSwitch } from './OffSwitch.tsx';
import { TriggersProjectOrder } from './TriggersProjectOrder.tsx';

function Row({ label, detail, children, labelId }: { label: string; detail?: string; children: ReactNode; labelId?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-border py-3 first:border-t-0 first:pt-0 last:pb-0" data-setting-row>
      <span className="min-w-0 flex-1 basis-60">
        <span id={labelId} className="block text-ui text-text">
          {label}
        </span>
        {detail && <span className="block text-meta text-muted">{detail}</span>}
      </span>
      <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

function Card({ title, children, hook }: { title: string; children: ReactNode; hook: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid gap-2" data-triggers-settings-section={hook}>
      <h3 id={id} className="text-ui font-semibold text-text" data-settings-heading={title}>
        {title}
      </h3>
      <div className="rounded-xl border border-border bg-card px-4 py-3.5">{children}</div>
    </section>
  );
}


/** A limit that can be off (no limit) or a number: a switch, and the number while it is on. */
function OptionalLimit({ label, detail, value, min, max, fallback, unit, hook, onChange }: { label: string; detail: string; value: number | null; min: number; max: number; fallback: number; unit?: string; hook: string; onChange(value: number | null): void }) {
  return (
    <Row label={label} detail={detail}>
      {value !== null && (
        <>
          <Stepper value={value} min={min} max={max} onChange={onChange} label={label} less={`Lower ${label.toLowerCase()}`} more={`Higher ${label.toLowerCase()}`} hook={`${hook}-value`} />
          {unit && <span className="text-ui text-muted">{unit}</span>}
        </>
      )}
      <Switch checked={value !== null} label={`Limit: ${label}`} onChange={(on) => onChange(on ? fallback : null)} dataAttrs={{ [`data-${hook}`]: true }} />
    </Row>
  );
}

const WHEN_ON_AGAIN: Array<{ value: TurnOnChoice; label: string }> = [
  { value: 'start', label: 'Start oldest first' },
  { value: 'ask', label: 'Ask' },
  { value: 'skip', label: 'Skip' },
];

/** Monday first, as the week is read here; the stored days are 0 (Sunday) to 6. */
const DAYS: Array<{ value: string; label: string; short: string }> = [
  { value: '1', label: 'Monday', short: 'Mon' },
  { value: '2', label: 'Tuesday', short: 'Tue' },
  { value: '3', label: 'Wednesday', short: 'Wed' },
  { value: '4', label: 'Thursday', short: 'Thu' },
  { value: '5', label: 'Friday', short: 'Fri' },
  { value: '6', label: 'Saturday', short: 'Sat' },
  { value: '0', label: 'Sunday', short: 'Sun' },
];
const WORKDAYS = [1, 2, 3, 4, 5];
const DEFAULT_HOURS: ActiveHours = { days: WORKDAYS, from: '08:00', to: '19:00' };
const INTERVALS = [1, 2, 5, 10, 15, 30, 60];

const intervalLabel = (minutes: number) => (minutes === 1 ? '1 minute' : minutes % 60 === 0 && minutes >= 60 ? `${minutes / 60} ${minutes === 60 ? 'hour' : 'hours'}` : `${minutes} minutes`);

/**
 * Settings › Triggers: the switch for all triggers (off for a while, and what happens when it goes on again), the limits
 * over all triggers, and what a new trigger starts with. Notifications are in Settings › Notifications.
 */
export function TriggersSettings() {
  const stored = useTriggers((s) => s.settings);
  // A change shows at once and is kept here until its save has answered; the saves go out in order, and a field saved
  // whole (new triggers, active hours) is built from the latest value, so a quick second change keeps the first.
  // The queue is shared with the turn-on dialogs' "Don't ask again", so neither overwrites the other.
  const local = useTriggerSettingsLocal((s) => s.local);
  const save = queueTriggerSettings;
  const latest = latestTriggerSettings;
  const settings = { ...stored, ...local } as TriggerSettings;
  const profiles = useProfiles((s) => s.profiles);
  const defaultId = useProfiles((s) => s.defaultId);
  const models = useHosts((s) => s.models);
  const sw = settings.switch;
  const hours = settings.activeHours;
  const n = settings.newTriggers;
  const newProfile = n.profileId ?? defaultId;
  const startable = useStartableProfiles(newProfile);
  const claude = (profiles.find((p) => p.id === newProfile)?.provider ?? 'claude') === 'claude';
  const choice = waitingChoice(n.waiting, n.maxWaiting);
  const setNew = (patch: Partial<TriggerSettings['newTriggers']>) => save({ newTriggers: { ...latest().newTriggers, ...patch } });
  const intervals = INTERVALS.includes(n.intervalMinutes) ? INTERVALS : [...INTERVALS, n.intervalMinutes].sort((a, b) => a - b);
  const now = Date.now();
  const fitProfiles = useTriggersCopy((s) => s.fitProfiles);
  useEffect(() => {
    loadFitProfiles().catch(() => {});
  }, []);
  const fit = fitSelection(fitProfiles ?? [], settings.fitWithAi, {}, BUILTIN_PROFILE_ID);
  const setFit = (patch: Partial<TriggerSettings['fitWithAi']>) => save({ fitWithAi: { ...latest().fitWithAi, ...patch } });
  const fitModels = fit.profile ? [...new Set(['', ...fit.profile.models, ...(settings.fitWithAi.model ? [settings.fitWithAi.model] : [])])] : [''];

  return (
    <div className="grid gap-5" data-triggers-settings>
      <Card title="Switch" hook="switch">
        <Row label="All triggers" detail={sw.on ? 'Off stops every check and start. Sessions that already run keep going.' : `Off, ${backOnLine(sw.offUntil, now)}. Nothing is checked or started.`}>
          <OffSwitch label="all triggers" on={sw.on} onTurnOn={() => void turnTriggersOn({ kind: 'all' })} onTurnOff={(choice) => void turnTriggersOff({ kind: 'all' }, choice)} hook="triggers-settings" />
        </Row>
        <Row label="When turned on again" detail="What happens with what came in while triggers were off. Also when you resume one trigger, and when active hours begin." labelId="triggers-when-on">
          <SegmentedControl<TurnOnChoice>
            mode="radio"
            label="When turned on again"
            value={settings.whenOnAgain}
            onChange={(whenOnAgain) => save({ whenOnAgain })}
            segments={WHEN_ON_AGAIN.map((c) => ({ ...c, data: { 'data-when-on-again': c.value } }))}
          />
        </Row>
        <p className="pt-2 text-meta text-muted" data-when-on-again-note>A trigger with its own choice (After a pause, time off or quiet hours, in its Limits) follows that. When nobody can answer (a timed off ending, the phone, the menu bar, an agent), Ask starts what came in.</p>
      </Card>

      <Card title="Limits" hook="limits">
        <OptionalLimit
          label="Most at once across triggers and schedules"
          detail="Each trigger's own limit still holds. A schedule counts as High and waits in the queue when it's full. Run now still starts it."
          value={settings.maxAtOnce}
          min={1}
          max={50}
          fallback={6}
          hook="triggers-max-at-once"
          onChange={(maxAtOnce) => save(capPatch(maxAtOnce, latest().highSlots))}
        />
        <OptionalLimit label="Most starts per day" detail="All triggers together, by the local day." value={settings.maxStartsPerDay} min={1} max={1000} fallback={20} hook="triggers-max-per-day" onChange={(maxStartsPerDay) => save({ maxStartsPerDay })} />
        <Row label="Active hours" detail="Only check and start in this window. What came in outside it follows When turned on again. A trigger with its own hours, in its When may it run?, follows those.">
          {hours && (
            <>
              <SegmentedControl<string>
                mode="toggle"
                label="Days"
                size="sm"
                pressed={hours.days.map(String)}
                onToggle={(day) => {
                  const now = latest().activeHours ?? hours;
                  const days = now.days.includes(Number(day)) ? now.days.filter((d) => d !== Number(day)) : [...now.days, Number(day)];
                  if (days.length > 0) save({ activeHours: { ...now, days: days.sort((a, b) => a - b) } });
                }}
                segments={DAYS.map((d) => ({ value: d.value, label: d.short, ariaLabel: d.label, data: { 'data-active-day': d.value } }))}
              />
              <input type="time" aria-label="From" value={hours.from} onChange={(e) => e.target.value && save({ activeHours: { ...(latest().activeHours ?? hours), from: e.target.value } })} className={`${FIELD} h-7 px-2 text-ui`} data-active-from />
              <span className="text-ui text-muted">to</span>
              <input type="time" aria-label="To" value={hours.to} onChange={(e) => e.target.value && save({ activeHours: { ...(latest().activeHours ?? hours), to: e.target.value } })} className={`${FIELD} h-7 px-2 text-ui`} data-active-to />
            </>
          )}
          <Switch checked={hours !== null} label="Limit to active hours" onChange={(on) => save({ activeHours: on ? DEFAULT_HOURS : null })} dataAttrs={{ 'data-active-hours': true }} />
        </Row>
        <OptionalLimit
          label="Usage guard"
          detail="No new work above this share of the 5-hour or weekly limit of the trigger's account."
          value={settings.usageGuardPercent}
          min={1}
          max={100}
          fallback={80}
          unit="%"
          hook="triggers-usage-guard"
          onChange={(usageGuardPercent) => save({ usageGuardPercent })}
        />
      </Card>

      <Card title="Priority" hook="priority">
        <p className="pb-3 text-meta text-muted">Matters only when something is short: the limit over all triggers, starts per day, the usage guard. A trigger's own priority (High, Normal, Low) goes first, then the order of its project.</p>
        <div className="grid gap-2 py-1" data-setting-row data-triggers-project-order-section>
          <span className="block text-ui text-text">Projects in order</span>
          <span className="block text-meta text-muted">The first project goes first. Projects you haven't placed come last, by name.</span>
          <TriggersProjectOrder order={settings.projectOrder} onChange={(projectOrder) => save({ projectOrder })} />
        </div>
        <Row
          label="Keep slots for High"
          detail={
            settings.maxAtOnce === null
              ? 'Set Most at once first. There are no slots to keep without it.'
              : highSlotsMax(settings.maxAtOnce) === 0
                ? 'Normal and Low keep at least one slot, so none can be kept with a limit of 1.'
                : `Of the ${settings.maxAtOnce} at once, only High triggers can use these. Normal and Low keep at least one.`
          }
        >
          <Stepper
            value={clampHighSlots(settings.highSlots, settings.maxAtOnce)}
            min={0}
            max={highSlotsMax(settings.maxAtOnce)}
            onChange={(highSlots) => save({ highSlots })}
            label="Slots kept for High"
            less="Keep fewer slots"
            more="Keep more slots"
            disabled={settings.maxAtOnce === null || highSlotsMax(settings.maxAtOnce) === 0}
            hook="triggers-high-slots"
          />
        </Row>
      </Card>

      <Card title="New triggers" hook="new">
        <Row label="Waiting list" detail={choice === 'none' ? "What doesn't fit isn't remembered: it is found again at the next check." : choice === 'list' ? 'Items wait in order and start as slots free up.' : "Only what fits right now starts. The rest is marked as seen."}>
          <Select<WaitingChoice>
            label="Waiting list for new triggers"
            className={`${FIELD} h-7 px-2 text-ui`}
            value={choice}
            menuWidth={300}
            onChange={(next) => setNew(waitingFields(next, n.maxWaiting))}
            options={[...WAITING_CHOICES]}
            dataAttrs={{ 'data-new-waiting': true }}
          />
          {choice === 'list' && <Stepper value={n.maxWaiting} min={Math.max(1, TRIGGER_LIMITS.waiting.min)} max={TRIGGER_LIMITS.waiting.max} onChange={(maxWaiting) => setNew({ maxWaiting })} label="Events that may wait" less="Fewer waiting" more="More waiting" hook="new-waiting-count" />}
        </Row>
        <Row label="Check every">
          <Select<string>
            label="Check every"
            className={`${FIELD} h-7 px-2 text-ui`}
            value={String(n.intervalMinutes)}
            onChange={(value) => setNew({ intervalMinutes: Number(value) })}
            options={intervals.map((m) => ({ value: String(m), label: intervalLabel(m) }))}
            dataAttrs={{ 'data-new-interval': true }}
          />
        </Row>
        <Row label="Account and model" detail={claude ? undefined : 'Another tool has its own models: new triggers start on its default.'}>
          {startable.length > 1 && (
            <Select<string>
              label="Account for new triggers"
              className={`${FIELD} h-7 px-2 text-ui`}
              value={newProfile}
              // The other tool's models are not the same ones: back to its default model.
              onChange={(value) => setNew({ profileId: value === defaultId ? null : value, model: null })}
              options={startable.map((p) => ({ value: p.id, label: p.name, icon: <span className={`size-2 rounded-full ${PROFILE_DOT[p.color]}`} /> }))}
              dataAttrs={{ 'data-new-profile': true }}
            />
          )}
          {claude && (
            <Select<string>
              label="Model for new triggers"
              className={`${FIELD} h-7 px-2 text-ui`}
              value={n.model ?? ''}
              onChange={(value) => setNew({ model: value || null })}
              options={[{ value: '', label: 'Default model' }, ...models.filter((m) => m.value !== 'default').map((m) => ({ value: m.value, label: m.displayName })), ...(n.model && !models.some((m) => m.value === n.model) ? [{ value: n.model, label: modelLabel(models, n.model) }] : [])]}
              dataAttrs={{ 'data-new-model': true }}
            />
          )}
        </Row>
        <Row label="Workspace" detail="A new worktree lets several sessions run at once.">
          <Select<'current' | 'worktree'>
            label="Workspace for new triggers"
            className={`${FIELD} h-7 px-2 text-ui`}
            value={n.workspace}
            onChange={(workspace) => setNew({ workspace })}
            options={[
              { value: 'worktree', label: 'New worktree' },
              { value: 'current', label: 'Project folder' },
            ]}
            dataAttrs={{ 'data-new-workspace': true }}
          />
        </Row>
        <Row label="State labels" detail="Put a label on the issue or pull request while it works.">
          <Switch checked={n.stateLabels} label="State labels for new triggers" onChange={(stateLabels) => setNew({ stateLabels })} dataAttrs={{ 'data-new-state-labels': true }} />
        </Row>
        <Row label="Done when finished" detail="What a trigger started goes to Done instead of To review.">
          <Switch checked={n.doneWhenFinished} label="Done when finished for new triggers" onChange={(doneWhenFinished) => setNew({ doneWhenFinished })} dataAttrs={{ 'data-new-done-when-finished': true }} />
        </Row>
      </Card>

      <Card title="Fit with AI" hook="fit">
        <p className="pb-3 text-meta text-muted">Duplicate to… and Sync from… can ask a short helper to rewrite a trigger for another project: its prompt, branch, workflows and labels. It costs a little, and you see what it changes before anything is saved. This is what it runs on; each dialog can pick another for one run.</p>
        <Row label="Profile and model" detail={fitProfiles && fitProfiles.every((p) => p.unavailable) ? 'Fit with AI needs a Claude Code or Copilot profile.' : fit.profile ? `Default: ${fit.profile.name}, ${fit.profile.defaultModel ? modelLabel(models, fit.profile.defaultModel) : 'its own default model'}.` : undefined}>
          {fitProfiles && fitProfiles.length > 1 && (
            <Select<string>
              label="Profile for Fit with AI"
              className={`${FIELD} h-7 px-2 text-ui`}
              value={settings.fitWithAi.profileId ?? ''}
              // Another profile has other models: back to its default one.
              onChange={(value) => setFit({ profileId: value || null, model: null })}
              options={[{ value: '', label: 'Default profile' }, ...fitProfiles.map((p) => ({ value: p.profileId, label: p.name, ...(p.unavailable ? { disabled: true, hint: p.unavailable } : {}) }))]}
              dataAttrs={{ 'data-fit-settings-profile': true }}
            />
          )}
          {fit.profile && (
            <Select<string>
              label="Model for Fit with AI"
              className={`${FIELD} h-7 px-2 text-ui`}
              value={settings.fitWithAi.model ?? ''}
              onChange={(value) => setFit({ model: value || null })}
              options={fitModels.map((m) => ({ value: m, label: m ? modelLabel(models, m) : 'Default model' }))}
              dataAttrs={{ 'data-fit-settings-model': true }}
            />
          )}
        </Row>
      </Card>

      <p className="text-ui text-muted">
        Notifications for triggers are in{' '}
        <button type="button" className="text-link hover:underline" onClick={() => useSessions.getState().openSettings('notifications')} data-triggers-settings-notifications>
          Settings › Notifications
        </button>
        .
      </p>
    </div>
  );
}
