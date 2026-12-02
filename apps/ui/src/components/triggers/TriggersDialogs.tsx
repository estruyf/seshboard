import { useEffect, useState } from 'react';
import { defaultRuns, dueLine, lookLine, ownChoiceLine, placesTitle, projectOffCopy, projectSwitch, SCHEDULES_ELSEWHERE_LINE, schedulesOffTitle, turnedElsewhereLine, turnOnTitle, underPlace } from '../../state/triggerSwitches.ts';
import { useSchedules } from '../../state/schedulesStore.ts';
import { toast } from '../../state/toastStore.ts';
import { useTriggers } from '../../state/triggersStore.ts';
import { useTriggersFlow, type DueSchedule, type OffPlace, type ProjectOffRequest, type SchedulesRequest, type TurnOnRequest } from '../../state/triggersFlowStore.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { DuplicateDialogHost } from './DuplicateDialog.tsx';
import { HistoryDialogHost } from './HistoryDialog.tsx';
import { SyncDialogHost } from './SyncDialog.tsx';

/** The three questions the switches ask, mounted once in the main window: what came in while off, which switch above, which schedules. Duplicate to…, Sync from… and History… are here too. */
export function TriggersDialogs() {
  const turnOn = useTriggersFlow((s) => s.turnOn);
  const projectOff = useTriggersFlow((s) => s.projectOff);
  const schedules = useTriggersFlow((s) => s.schedules);
  return (
    <>
      {turnOn && <TurnOnDialog request={turnOn} />}
      {projectOff && <ProjectOffDialog request={projectOff} />}
      {schedules && <SchedulesDialog request={schedules} />}
      <DuplicateDialogHost />
      <SyncDialogHost />
      <HistoryDialogHost />
    </>
  );
}

/** The title for what is turned on: all triggers, a project's, or the triggers being resumed. */
function turnOnHeading(request: TurnOnRequest): string {
  const { subject } = request;
  if (subject.kind === 'all') return turnOnTitle({ kind: 'all' }, request.offForMs);
  if (subject.kind === 'project') return turnOnTitle({ kind: 'project', name: subject.name }, request.offForMs);
  if (subject.kind === 'places') return placesTitle(subject.all, subject.names);
  const [first] = subject.triggers;
  return subject.triggers.length === 1 ? `${first!.name} was paused` : `${subject.triggers.length} triggers were paused`;
}

/**
 * "Triggers were off for 3 hours": what happens with what came in meanwhile, start it oldest first or skip it, and
 * Don't ask again (saved as the choice in Triggers settings). It opens at once; the counts come in when the look answers,
 * and stay out when it fails.
 */
function TurnOnDialog({ request }: { request: TurnOnRequest }) {
  const [choice, setChoice] = useState<'start' | 'skip'>('start');
  const [remember, setRemember] = useState(false);
  const found = lookLine(request.look);
  const resuming = request.subject.kind === 'triggers';
  // Turned on from another device (the phone, the menu bar) while this is open: there is nothing left to answer.
  const { subject } = request;
  const whenOnAgain = useTriggers((t) => t.settings.whenOnAgain);
  const stillOff = useTriggers((t) => (subject.kind === 'all' ? !t.settings.switch.on : subject.kind === 'project' ? !projectSwitch({ global: t.settings.switch, projects: t.projectSwitches }, subject.root).on : true));
  useEffect(() => {
    if (stillOff) return;
    toast(turnedElsewhereLine(whenOnAgain), { data: { 'data-triggers-on-elsewhere': true } });
    request.resolve(null);
  }, [stillOff]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog
      title={turnOnHeading(request)}
      subtitle={[found ? `${found} What should happen with them?` : 'What should happen with what came in meanwhile?', ownChoiceLine(request.ownChoice)].filter(Boolean).join(' ')}
      width="sm"
      onClose={() => request.resolve(null)}
      onSubmit={() => request.resolve({ choice, remember })}
      footer={
        <>
          <Button onClick={() => request.resolve(null)} data-triggers-turn-on-cancel>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => request.resolve({ choice, remember })} data-triggers-turn-on-confirm>
            {resuming ? 'Resume' : 'Turn on'}
          </Button>
        </>
      }
      data-triggers-turn-on-dialog
    >
      <div className="grid gap-3">
        <RadioGroup label="What happens with what came in" className="grid gap-3">
          <Radio checked={choice === 'start'} onSelect={() => setChoice('start')} dataAttrs={{ 'data-triggers-on-choice': 'start' }}>
            <span className="grid gap-0.5">
              <span className="text-ui text-text">Start it, oldest first</span>
              <span className="text-meta text-muted">Within each trigger's limits. Each item is looked at again before it starts.</span>
            </span>
          </Radio>
          <Radio checked={choice === 'skip'} onSelect={() => setChoice('skip')} dataAttrs={{ 'data-triggers-on-choice': 'skip' }}>
            <span className="grid gap-0.5">
              <span className="text-ui text-text">Skip it</span>
              <span className="text-meta text-muted">Mark it as seen. Only what comes in from now on starts.</span>
            </span>
          </Radio>
        </RadioGroup>
        <Checkbox checked={remember} onChange={setRemember} dataAttrs={{ 'data-triggers-on-remember': true }}>
          <span className="text-ui text-text">Don't ask again (change it in Triggers settings)</span>
        </Checkbox>
      </div>
    </Dialog>
  );
}

/** "4 of these are in projects whose triggers are off: Seshboard, Hunkdory." For a bulk Resume. */
function severalOff(places: OffPlace[], total: number): string {
  const all = places.some((p) => p.kind === 'all');
  const count = all ? total : places.reduce((n, p) => n + p.count, 0);
  return `${count} of these ${all ? 'are under switches that are off' : 'are in projects whose triggers are off'}: ${places.map(placeName).join(', ')}.`;
}

const placeName = (place: OffPlace) => (place.kind === 'all' ? 'all triggers' : place.name);

/**
 * A trigger turned on under a switch that is off: turn that switch on too (its other paused triggers stay paused), or
 * only this trigger (it runs when the switch is on, and nothing asks again for ten minutes). For several places (a bulk
 * Resume) it says which are off.
 */
function ProjectOffDialog({ request }: { request: ProjectOffRequest }) {
  const { places, triggers } = request;
  const single = places.length === 1 ? places[0]! : null;
  // Only the triggers under that switch: the others are in projects that are on.
  const names = single ? underPlace(single, triggers).map((t) => t.name) : [];
  const copy = single ? projectOffCopy(single.kind === 'all' ? { kind: 'all' } : { kind: 'project', name: single.name }, names) : null;
  return (
    <Dialog
      title={copy ? copy.title : 'Some of these are under a switch that is off'}
      subtitle={copy ? copy.body : severalOff(places, triggers.length)}
      width="sm"
      role="alertdialog"
      onClose={() => request.resolve(null)}
      footer={
        <Button onClick={() => request.resolve(null)} data-triggers-project-off-cancel>
          Cancel
        </Button>
      }
      data-triggers-project-off-dialog
    >
      <div className="grid gap-2">
        <Button variant="primary" size="lg" wrap className="h-auto! justify-start py-2 text-left" onClick={() => request.resolve('turn-on')} data-triggers-project-off-turn-on>
          <span className="grid gap-0.5">
            <span>{single ? copy!.turnOn : 'Turn on those triggers too'}</span>
            <span className="text-meta font-normal opacity-80">Their other paused triggers stay paused.</span>
          </span>
        </Button>
        <Button size="lg" wrap className="h-auto! justify-start py-2 text-left" onClick={() => request.resolve('only')} data-triggers-project-off-only>
          <span className="grid gap-0.5">
            <span>{copy ? copy.only : 'Only these triggers'}</span>
            <span className="text-meta font-normal text-muted">{single ? `It runs when ${placeName(single) === 'all triggers' ? 'all triggers are' : `${placeName(single)}'s triggers are`} on. ` : 'They run when their switches are on. '}For 10 minutes, turning on more of them won't ask again.</span>
          </span>
        </Button>
      </div>
    </Dialog>
  );
}

/**
 * "Schedules were off from 09:00 to 13:30": what came due meanwhile, each schedule once, ticked where its Missed setting
 * is Run it. Run selected runs the ticked ones, Skip all none of them; closing leaves schedules off.
 */
function SchedulesDialog({ request }: { request: SchedulesRequest }) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(defaultRuns(request.due)));
  const now = Date.now();
  const switchOn = useSchedules((sc) => sc.switch.on);
  useEffect(() => {
    if (!switchOn) return;
    toast(SCHEDULES_ELSEWHERE_LINE, { data: { 'data-schedules-on-elsewhere': true } });
    request.resolve(null);
  }, [switchOn]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string, on: boolean) =>
    setTicked((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const run = () => request.resolve(request.due.filter((d) => ticked.has(d.scheduleId)).map((d) => d.scheduleId));
  return (
    <Dialog
      title={schedulesOffTitle(request.offSince, now)}
      subtitle="These came due meanwhile. Each runs at most once."
      width="md"
      onClose={() => request.resolve(null)}
      onSubmit={run}
      footer={
        <>
          <Button onClick={() => request.resolve([])} data-schedules-skip-all>
            Skip all
          </Button>
          <Button variant="primary" onClick={run} data-schedules-run-selected>
            Run selected ({ticked.size})
          </Button>
        </>
      }
      data-schedules-on-dialog
    >
      <div className="grid gap-3">
        <ul className="grid gap-1" aria-label="Schedules that came due">
          {request.due.map((d: DueSchedule) => (
            <li key={d.scheduleId} data-schedules-due={d.scheduleId}>
              <Checkbox checked={ticked.has(d.scheduleId)} onChange={(on) => toggle(d.scheduleId, on)} className="w-full rounded-md px-1 py-1.5 hover:bg-border/45">
                <span className="grid gap-0.5">
                  <span className="text-ui text-text">{d.name}</span>
                  <span className="text-meta text-muted">{dueLine(d, d.project, now)}</span>
                </span>
              </Checkbox>
            </li>
          ))}
        </ul>
        <p className="text-meta text-muted">Ticked: schedules whose Missed setting is Run it.</p>
      </div>
    </Dialog>
  );
}
