import { AlertTriangle, CalendarDays, Repeat } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import { carryDone, describe, formatRun, nameFromPrompt, nextRuns, ruleProblem, runsOnName, runsOnOptions, runsOnValue, sameRunsOn, WEEK_ORDER, DAY_NAMES, type LaterDraft, type Schedule } from '@seshboard/protocol/client';
import { modelLabel } from '../../lib/autoModel.ts';
import { basename } from '../../lib/format.ts';
import { MODE_LABEL } from '../../lib/modes.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { formOf, formProblem, inOneHour, newForm, REPEAT_LABELS, ruleOf, runsNote, toggleDay, untilAfter, type RepeatKind, type ScheduleForm } from '../../state/schedules.ts';
import type { ScheduleTiming } from '../../state/scheduleEdit.ts';
import { saveSchedule, useSchedules } from '../../state/schedulesStore.ts';
import { EFFORT_LABEL } from '../newSession/route.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { MissingProfile } from '../sync/MissingProfile.tsx';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { Select } from '../ui/Select.tsx';
import { Stepper } from '../ui/Stepper.tsx';

const REPEATS: RepeatKind[] = ['once', 'daily', 'weekdays', 'weekly', 'monthly'];
/** The day toggles' letters, Monday first. */
const DAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;
const FIELD = 'field h-7 px-2.5 text-ui outline-none';
const CHIP = 'field h-7 px-2 text-ui';
const EVERY_WEEKS = [1, 2, 3, 4].map((n) => ({ value: String(n), label: n === 1 ? 'week' : `${n} weeks` }));
const NTH_OPTIONS = [
  { value: '1', label: 'first' },
  { value: '2', label: 'second' },
  { value: '3', label: 'third' },
  { value: '4', label: 'fourth' },
  { value: '-1', label: 'last' },
];
const WEEKDAY_OPTIONS = [{ value: 'workday', label: 'working day' }, ...WEEK_ORDER.map((d) => ({ value: String(d), label: DAY_NAMES[d] }))];
const DURING_MINUTES = [15, 30, 60, 120, 180, 360];
const duringLabel = (m: number) => (m === 60 ? 'hour' : m > 60 && m % 60 === 0 ? `${m / 60} hours` : `${m} minutes`);
/** The choices, with a saved value that isn't one of them (an agent's 45 minutes) in its place. */
const duringOptions = (current: number) => [...new Set([...DURING_MINUTES, current])].sort((a, b) => a - b).map((m) => ({ value: String(m), label: duringLabel(m) }));
const ENDS: Array<{ value: ScheduleForm['ends']; label: string }> = [
  { value: 'never', label: 'Never' },
  { value: 'date', label: 'On a date' },
  { value: 'after', label: 'After a number of runs' },
];

/** One row of the dialog: the label on the left, the control on the right. */
function Row({ label, htmlFor, children, labelId }: { label: string; htmlFor?: string; labelId?: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] items-start gap-3">
      {htmlFor ? (
        <label htmlFor={htmlFor} className="pt-1.5 text-ui text-muted">
          {label}
        </label>
      ) : (
        <span id={labelId} className="pt-1.5 text-ui text-muted">
          {label}
        </span>
      )}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * "Schedule a session": New session's prompt, with its choices, at set times. Name, Repeat (every day, Monday to
 * Friday, the picked days of the week, a day of the month), At, If missed, the next three runs (live), and what each
 * run starts with. With the mode on Default it says Claude will stop at its first permission; it doesn't change the
 * mode. Editing a schedule (`schedule`) keeps its other values. With `onApply` (New session editing a schedule), Done
 * hands the name and timing back, and New session's Save keeps them with the prompt.
 */
export function ScheduleDialog({
  draft,
  schedule,
  prefill = null,
  onClose,
  onSaved,
  onApply,
}: {
  draft: LaterDraft;
  schedule: Schedule | null;
  /** A new schedule's name and rule to start from (an agent's draft, Open in editor). */
  prefill?: Schedule | null;
  onClose(): void;
  onSaved?(schedule: Schedule): void;
  /** Only the timing: nothing is saved here. */
  onApply?(timing: ScheduleTiming): void;
}) {
  const id = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const [now] = useState(() => Date.now());
  const [form, setForm] = useState<ScheduleForm>(() => {
    const from = schedule ?? prefill;
    return from ? { ...formOf(from, now), name: from.name } : newForm(nameFromPrompt(draft.typed || draft.prompt), now);
  });
  const computers = useSchedules((s) => s.computers);
  // Nothing to pick while no other computer syncs this project: then the row is left out.
  const places = useMemo(() => runsOnOptions(computers, draft.cwd, schedule ? schedule.runsOn : undefined), [computers, draft.cwd, schedule]);
  const [place, setPlace] = useState(() => (schedule ? runsOnValue(schedule.runsOn) : (prefill?.runsOn ? runsOnValue(prefill.runsOn) : null)));
  const picked = places.find((p) => p.value === place) ?? places.find((p) => p.value === (schedule ? runsOnValue(schedule.runsOn) : computers.self.id)) ?? null;
  const runsOn = picked ? picked.runsOn : (schedule?.runsOn ?? null);
  const moved = !!runsOn && (!schedule || !sameRunsOn(runsOn, schedule.runsOn));
  const other = runsOn?.kind === 'device' && runsOn.id !== computers.self.id ? computers.others.find((o) => o.id === runsOn.id) : undefined;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const update = (patch: Partial<ScheduleForm>) => setForm((current) => ({ ...current, ...patch }));

  // The runs an `after` end already had stay counted, as the engine keeps them at the save.
  const rule = carryDone(ruleOf(form), schedule?.rule);
  const note = runsNote(rule);
  const problem = formProblem(form, Date.now(), schedule?.rule);
  const runs = useMemo(() => (ruleProblem(rule) ? [] : nextRuns(rule, now, 3)), [JSON.stringify(rule), now]);

  const models = useHosts((s) => s.models);
  const project = useProjects((s) => s.projects.get(draft.cwd));
  const profile = useProfiles((s) => s.profiles.find((p) => p.id === (draft.profileId ?? project?.profileId ?? s.defaultId)));
  const multipleProfiles = useProfiles((s) => s.profiles.length > 1);
  const mode = draft.permissionMode ?? 'default';
  const asks = mode === 'default';
  const runsWith = [
    draft.workspace === 'worktree' ? 'New worktree' : draft.branch ? `On ${draft.branch}` : 'Current checkout',
    modelLabel(models, draft.model ?? ''),
    draft.effort ? `${EFFORT_LABEL[draft.effort]} effort` : null,
  ].filter(Boolean);

  const save = async () => {
    setTried(true);
    if (problem || saving) return;
    if (onApply) {
      onApply({ name: form.name.trim(), rule, missed: form.missed, runsOn });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await saveSchedule({ ...(schedule ? { id: schedule.id, paused: schedule.paused } : { paused: false }), name: form.name.trim(), draft, rule, missed: form.missed, ...(moved ? { runsOn } : {}) });
      onSaved?.(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={onApply ? 'Change timing' : schedule ? 'Save schedule' : 'Schedule a session'}
      icon={<Repeat size={16} className="text-accent-ink" aria-hidden />}
      width="md"
      onClose={onClose}
      onSubmit={() => void save()}
      initialFocus={nameRef}
      footerStart={<span className="text-meta text-muted">Each run is a new session.</span>}
      footer={
        <>
          <Button kbd="Esc" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" kbd="⌘↵" disabled={saving || (tried && !!problem)} onClick={() => void save()} data-schedule-save>
            {onApply ? 'Done' : schedule ? 'Save' : 'Schedule'}
          </Button>
        </>
      }
      data-schedule-dialog
    >
      <div className="grid gap-4">
        <Row label="Name" htmlFor={`${id}-name`}>
          <input
            ref={nameRef}
            id={`${id}-name`}
            value={form.name}
            onChange={(e) => update({ name: e.target.value })}
            maxLength={200}
            className={`w-full ${FIELD} ${tried && !form.name.trim() ? 'border-error' : ''}`}
            data-schedule-name
          />
        </Row>

        <Row label="Repeat" labelId={`${id}-repeat`}>
          <div className="grid gap-2">
            <SegmentedControl
              mode="radio"
              label="Repeat"
              value={form.repeat}
              // A new schedule that becomes Once starts an hour from now, the common case.
              onChange={(repeat) => update({ repeat, ...(repeat === 'once' && form.repeat !== 'once' && schedule?.rule.kind !== 'once' ? inOneHour(Date.now()) : {}) })}
              segments={REPEATS.map((value) => ({ value, label: REPEAT_LABELS[value], data: { 'data-schedule-repeat': value } }))}
              className="w-fit"
            />
            {form.repeat === 'once' && (
              <div className="flex items-center gap-2">
                <label htmlFor={`${id}-date`} className="text-ui text-muted">
                  Date
                </label>
                <input
                  id={`${id}-date`}
                  type="date"
                  value={form.date}
                  onChange={(e) => update({ date: e.target.value })}
                  required
                  className={`w-40 ${FIELD} ${tried && problem?.startsWith('Pick a') ? 'border-error' : ''}`}
                  data-schedule-date
                />
              </div>
            )}
            {form.repeat === 'weekly' && (
              <div role="group" aria-label="Days" className="flex gap-1.5" data-schedule-days>
                {WEEK_ORDER.map((day) => {
                  const on = form.days.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={on}
                      aria-label={DAY_NAMES[day]}
                      onClick={() => update({ days: toggleDay(form.days, day) })}
                      className={`size-7 rounded-md border text-ui font-semibold ${on ? 'border-accent bg-accent text-on-accent' : 'border-edge text-muted hover:bg-border/45 hover:text-text'}`}
                      data-schedule-day={day}
                    >
                      {DAY_LETTER[day]}
                    </button>
                  );
                })}
              </div>
            )}
            {form.repeat === 'weekly' && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-ui text-muted">Every</span>
                <Select<string> label="Every" className={CHIP} value={String(form.every)} onChange={(v) => update({ every: Number(v) })} options={EVERY_WEEKS} dataAttrs={{ 'data-schedule-every': true }} />
                {(form.every > 1 || form.keepFrom) && (
                  <>
                    <label htmlFor={`${id}-from`} className="text-ui text-muted">
                      from
                    </label>
                    <input id={`${id}-from`} type="date" value={form.from} onChange={(e) => update({ from: e.target.value })} className={`w-40 ${FIELD}`} data-schedule-from />
                  </>
                )}
              </div>
            )}
            {form.repeat === 'monthly' && (
              <RadioGroup label="Day of the month" className="grid gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Radio checked={form.monthMode === 'day'} onSelect={() => update({ monthMode: 'day' })} className="text-ui" dataAttrs={{ 'data-schedule-month': 'day' }}>
                    On day
                  </Radio>
                  <input
                    id={`${id}-day`}
                    type="number"
                    min={1}
                    max={31}
                    aria-label="Day of the month"
                    value={form.monthDay}
                    onFocus={() => update({ monthMode: 'day' })}
                    onChange={(e) => update({ monthDay: e.target.value, monthMode: 'day' })}
                    className={`w-16 ${FIELD} ${tried && problem?.startsWith('Pick a day') ? 'border-error' : ''}`}
                    data-schedule-month-day
                  />
                  <span className="text-meta text-muted">Shorter months use their last day.</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Radio checked={form.monthMode === 'nth'} onSelect={() => update({ monthMode: 'nth' })} className="text-ui" dataAttrs={{ 'data-schedule-month': 'nth' }}>
                    On the
                  </Radio>
                  <Select<string> label="Which" className={CHIP} value={String(form.nth)} onChange={(v) => update({ nth: Number(v), monthMode: 'nth' })} options={NTH_OPTIONS} dataAttrs={{ 'data-schedule-nth': true }} />
                  <Select<string> label="Weekday" className={CHIP} value={String(form.weekday)} onChange={(v) => update({ weekday: v === 'workday' ? 'workday' : Number(v), monthMode: 'nth' })} options={WEEKDAY_OPTIONS} dataAttrs={{ 'data-schedule-weekday': true }} />
                </div>
                <Radio checked={form.monthMode === 'last'} onSelect={() => update({ monthMode: 'last' })} className="text-ui" dataAttrs={{ 'data-schedule-month': 'last' }}>
                  On the last day
                </Radio>
                {form.monthMode === 'nth' && form.weekday === 'workday' && <span className="text-meta text-muted">Working days are Monday to Friday. Holidays are not known.</span>}
              </RadioGroup>
            )}
          </div>
        </Row>

        <Row label="At" htmlFor={`${id}-time`}>
          <div className="flex items-center gap-3">
            {/* A time field shows the time the way this computer does (24-hour or AM/PM); its value is HH:MM. */}
            <input id={`${id}-time`} type="time" value={form.time} onChange={(e) => update({ time: e.target.value })} required className={`w-32 ${FIELD}`} data-schedule-time />
            {!ruleProblem(rule) && (
              <span className="min-w-0 truncate text-meta text-muted" data-schedule-describe>
                {describe(rule)}
              </span>
            )}
          </div>
        </Row>

        {form.repeat !== 'once' && (
          <Row label="During the day" labelId={`${id}-during`}>
            <div className="flex min-h-7 flex-wrap items-center gap-2">
              <Checkbox checked={form.during} onChange={(during) => update(during ? { during, duringUntil: untilAfter(form.time, form.duringUntil) } : { during })} dataAttrs={{ 'data-schedule-during': true }}>
                <span className="text-ui text-text">Repeat during the day</span>
              </Checkbox>
              {form.during && (
                <>
                  <span className="text-ui text-muted">every</span>
                  <Select<string> label="Repeat every" className={CHIP} value={String(form.duringEvery)} onChange={(v) => update({ duringEvery: Number(v) })} options={duringOptions(form.duringEvery)} dataAttrs={{ 'data-schedule-during-every': true }} />
                  <label htmlFor={`${id}-until`} className="text-ui text-muted">
                    until
                  </label>
                  <input id={`${id}-until`} type="time" value={form.duringUntil} onChange={(e) => update({ duringUntil: e.target.value })} className={`w-32 ${FIELD}`} data-schedule-during-until />
                </>
              )}
            </div>
          </Row>
        )}

        <Row label="If missed" labelId={`${id}-missed`}>
          <RadioGroup label="If missed" className="grid gap-1.5">
            <Radio checked={form.missed === 'run'} onSelect={() => update({ missed: 'run' })} className="text-ui" dataAttrs={{ 'data-schedule-missed': 'run' }}>
              Run when Seshboard starts
            </Radio>
            <Radio checked={form.missed === 'skip'} onSelect={() => update({ missed: 'skip' })} className="text-ui" dataAttrs={{ 'data-schedule-missed': 'skip' }}>
              Skip it
            </Radio>
          </RadioGroup>
        </Row>

        {places.length > 0 && (
          <Row label="Runs on" labelId={`${id}-runs-on`}>
            <div className="grid gap-1.5">
              <Select<string> label="Runs on" className={`${CHIP} w-fit max-w-full`} value={picked?.value ?? ''} onChange={setPlace} options={places.map(({ value, label }) => ({ value, label }))} dataAttrs={{ 'data-schedule-runs-on': true }} />
              <span className="text-meta text-muted" data-schedule-runs-on-note>
                {other?.old
                  ? `${other.name} needs the new Seshboard. Until then every computer with the old one runs it too.`
                  : runsOn?.kind === 'every'
                    ? 'Each computer starts its own session, at its own local time.'
                    : runsOn === null
                      ? 'Each computer starts its own session. Pick one to run it once.'
                      : other
                        ? `Only ${other.name} starts it, while Seshboard is open there, at its local time.`
                        : 'Only this computer starts it. The others show it.'}
                {schedule && moved && schedule.runsOn?.kind === 'device' ? ` ${runsOnName(schedule.runsOn, computers)} runs it until the move is in the sync.` : ''}
              </span>
            </div>
          </Row>
        )}

        {form.repeat !== 'once' && (
          <Row label="Ends" labelId={`${id}-ends`}>
            <div className="grid gap-2">
              <SegmentedControl mode="radio" label="Ends" value={form.ends} onChange={(ends) => update({ ends })} segments={ENDS.map((e) => ({ ...e, data: { 'data-schedule-ends': e.value } }))} className="w-fit" />
              {form.ends === 'date' && (
                <div className="flex items-center gap-2">
                  <label htmlFor={`${id}-end-date`} className="text-ui text-muted">
                    Last run on or before
                  </label>
                  <input id={`${id}-end-date`} type="date" value={form.endDate} onChange={(e) => update({ endDate: e.target.value })} className={`w-40 ${FIELD}`} data-schedule-end-date />
                </div>
              )}
              {form.ends === 'after' && (
                <div className="flex items-center gap-2">
                  <Stepper value={form.endRuns} min={1} max={999} onChange={(endRuns) => update({ endRuns })} label="Runs" less="Fewer runs" more="More runs" hook="schedule-end-runs" />
                  <span className="text-ui text-text">{form.endRuns === 1 ? 'run' : 'runs'}</span>
                  {note && <span className="text-meta text-muted" data-schedule-runs-left>{note}</span>}
                </div>
              )}
            </div>
          </Row>
        )}

        <Row label="Next runs" labelId={`${id}-next`}>
          {runs.length > 0 ? (
            <ul aria-labelledby={`${id}-next`} className="flex flex-wrap gap-1.5" aria-live="polite" data-schedule-next-runs>
              {runs.map((run) => (
                <li key={run.getTime()} className="flex h-7 items-center gap-1.5 rounded-md border border-edge px-2 text-ui text-text tabular-nums">
                  <CalendarDays size={13} className="text-muted" aria-hidden />
                  {formatRun(run)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="pt-1.5 text-ui text-error" role="alert">
              {problem}
            </p>
          )}
        </Row>

        <Row label="Runs with" labelId={`${id}-with`}>
          <div className="grid gap-0.5 pt-1">
            <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-ui text-text" data-schedule-runs-with>
              <ProjectIcon project={project} root={draft.cwd} size={16} />
              <span>{project?.name ?? basename(draft.cwd)}</span>
              {runsWith.map((part) => (
                <span key={part}>· {part}</span>
              ))}
              <span>
                · <span className={asks ? 'text-caution' : ''}>{MODE_LABEL[mode]}</span>
              </span>
              {multipleProfiles && profile && <span>· {profile.name}</span>}
            </p>
            <MissingProfile profileId={draft.profileId} />
            <p className="text-meta text-muted">{onApply ? 'From the message box. Save there keeps the timing too.' : `From New session, with its prompt. ${schedule ? 'Change them there.' : 'Edit changes them there.'}`}</p>
          </div>
        </Row>

        {asks && (
          <Notice tone="caution" icon={<AlertTriangle size={14} aria-hidden />} data-schedule-mode-warning>
            Claude stops at the first permission it needs and waits for you. Pick Accept edits or Auto to let it work on.
          </Notice>
        )}

        {tried && problem && runs.length > 0 && (
          <p className="text-ui text-error" role="alert">
            {problem}
          </p>
        )}
        {error && (
          <Notice tone="error" role="alert">
            {error}
          </Notice>
        )}
      </div>
    </Dialog>
  );
}
