import { useState } from 'react';
import { AlertTriangle, MoreHorizontal, Pencil, Play, Plus } from 'lucide-react';
import { isGithub, needsAttention, OUTCOME_WORD, ownTime, reposLine, waitsForBrief, whenLine, type DutyOutcome, type DutyView, type DutyWhen, type NamedCompanion, type SourceView } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { Menu, useMenu } from '../Menu.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { DUTY_EXAMPLES, DutyChip, DutyDialog, MissingSkillWhy, skillNotFound, type DutyStart } from './DutyDialog.tsx';
import { draftToInput, dutyToDraft, type DutyField } from './dutyEdit.ts';

export { DutyProposalDialog } from './DutyDialog.tsx';

/** The empty state's three, with a name each. */
const EMPTY_EXAMPLES = [
  { name: 'Overdue tasks', sentence: DUTY_EXAMPLES[0]! },
  { name: 'Invoice replies', sentence: DUTY_EXAMPLES[1]! },
  { name: 'My week', sentence: DUTY_EXAMPLES[2]! },
];

/**
 * Duties (#424, boards 11, 13, 14): standing orders in your own words, as collapsed cards, + Add duty and the empty
 * state. Add duty, an example's Add, Edit and a click on a card or a chip (at that field) open the same dialog
 * (`DutyDialog`). The same in every mode: On demand, one in the brief says it waits and offers a time of its own.
 */
export function DutiesSection({ companion }: { companion: NamedCompanion }) {
  const [open, setOpen] = useState<DutyStart | null>(null);
  const duties = companion.duties;
  return (
    <div className="flex flex-col gap-3" data-companion-duties={duties.length}>
      <p className="text-meta text-muted">Standing orders in your own words. They run in every mode, while their switch is on.</p>
      {!companion.lookAvailable && (
        <p className="text-meta text-warn" data-companion-duties-unavailable>
          {companion.agent} can’t run duties yet. You can write them now: they run once {companion.name} is on an agent that can.
        </p>
      )}
      {duties.length === 0 && <EmptyDuties companion={companion} onAdd={(sentence) => setOpen({ kind: 'sentence', sentence })} />}
      {duties.length > 0 && (
        <ul role="list" className="flex flex-col gap-2">
          {duties.map((duty) => (
            <li key={duty.id}>
              <DutyCard companion={companion} duty={duty} onOpen={(focus, swap) => setOpen({ kind: 'edit', duty, focus, swap })} />
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" icon={<Plus size={13} aria-hidden />} onClick={() => setOpen({ kind: 'sentence', sentence: '' })} data-companion-duty-add>
          Add duty
        </Button>
        <span className="text-meta text-muted">Or say it in chat: “every morning check my tasks” → Save as duty</span>
      </div>
      {open && <DutyDialog companion={companion} start={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** No duties yet (board 14): the face, one line, and three examples with Add. */
function EmptyDuties({ companion, onAdd }: { companion: NamedCompanion; onAdd(sentence: string): void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl bg-text/5 px-4 py-5 text-center" data-companion-duties-empty>
      <CompanionAvatar companion={companion} state="idle" size={32} labelled={false} />
      <div>
        <p className="text-ui font-semibold text-text">No duties yet</p>
        <p className="text-meta text-muted">Tell {companion.name} what to do for you, regularly, in one sentence.</p>
      </div>
      <div className="grid w-full grid-cols-3 gap-2 @max-[560px]:grid-cols-1">
        {EMPTY_EXAMPLES.map((e) => (
          <div key={e.name} className="flex flex-col gap-2 rounded-lg bg-bg/70 p-2.5 text-left">
            <span className="text-ui font-medium text-text">{e.name}</span>
            <span className="flex-1 text-meta text-muted">{e.sentence}</span>
            <Button size="sm" onClick={() => onAdd(e.sentence)} className="self-start" data-companion-duty-example-add={e.name}>
              Add
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

/** "Weekdays at 08:30" inside a sentence. */
const lowerFirst = (text: string) => text[0]!.toLowerCase() + text.slice(1);

/**
 * A duty, collapsed (board 11): its name and sentence, its chips, its status line, its switch, Edit and ⋯ (Edit, Run
 * now, Delete), and a source problem with its fix. The card, Edit and each chip open the form, at the field clicked.
 */
function DutyCard({ companion, duty, onOpen }: { companion: NamedCompanion; duty: DutyView; onOpen(field: DutyField, swap?: string): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const menu = useMenu();
  const [running, setRunning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [timing, setTiming] = useState(false);
  /** Takes it out of the brief, which On demand has none of, to the brief's time as its own. */
  const giveTime = async () => {
    if (!client || timing) return;
    setTiming(true);
    try {
      await client.call('companions.saveDuty', { id: companion.id, duty: { ...draftToInput(dutyToDraft(duty)), when: ownTime(duty.when, companion.work.brief) } });
    } catch (e) {
      toast(`Could not change when it runs: ${(e as Error).message}`);
    } finally {
      setTiming(false);
    }
  };
  const sources = duty.sources.map((id) => companion.sources.find((s) => s.id === id)).filter((s): s is SourceView => !!s);
  const problem = sources.find((s) => needsAttention(s.status));
  const missing = problem && skillNotFound(problem) ? problem : null;
  const runNow = async () => {
    if (!client || running) return;
    setRunning(true);
    try {
      const { run } = await client.call('companions.runDuty', { id: companion.id, duty: draftToInput(dutyToDraft(duty)), kind: 'run' }, { timeoutMs: Infinity });
      toast(run.result === 'failed' ? `${duty.name} failed: ${run.error ?? run.summary}` : run.result === 'nothing' ? `${duty.name}: nothing new` : `${duty.name} ran`);
    } catch (e) {
      toast(`Could not run it: ${(e as Error).message}`);
    } finally {
      setRunning(false);
    }
  };
  return (
    <div className={`group/duty flex flex-col gap-1.5 rounded-xl bg-text/5 p-3 hover:bg-text/8 focus-within:bg-text/8 ${duty.on ? '' : 'opacity-70'}`} data-companion-duty={duty.name} data-companion-duty-id={duty.id}>
      <div className="flex items-start gap-2">
        <button type="button" onClick={() => onOpen('sentence')} aria-label={`Edit ${duty.name}`} className="min-w-0 flex-1 cursor-pointer rounded-md text-left" data-companion-duty-open>
          <span className="block text-ui font-semibold text-text group-hover/duty:underline group-hover/duty:decoration-faint group-hover/duty:underline-offset-2">{duty.name}</span>
          <span className="block text-meta text-muted [overflow-wrap:anywhere]">{duty.sentence}</span>
        </button>
        <Switch checked={duty.on} label={`${duty.name} on`} onChange={(on) => void client?.call('companions.setDutyOn', { id: companion.id, dutyId: duty.id, on }).catch((e: Error) => toast(`Could not change the duty: ${e.message}`))} dataAttrs={{ 'data-companion-duty-switch': duty.on ? 'on' : 'off' }} />
        <Button variant="quiet" size="sm" iconOnly icon={<Pencil size={13} aria-hidden />} aria-label={`Edit ${duty.name}`} data-tooltip="Edit" onClick={() => onOpen('sentence')} data-companion-duty-edit />
        <Button variant="quiet" size="sm" iconOnly icon={<MoreHorizontal size={14} aria-hidden />} aria-label={`More for ${duty.name}`} data-tooltip="More" aria-busy={running || undefined} onClick={(e) => menu.openBelow(e.currentTarget)} data-companion-duty-menu />
      </div>
      <DutyChips companion={companion} when={duty.when} sources={sources} outcome={duty.outcome} onOpen={onOpen} />
      <p className="text-meta text-faint" data-companion-duty-status>
        {running ? 'Running…' : duty.status}
      </p>
      {companion.lookAvailable && !duty.paused && waitsForBrief(duty, companion.work.mode) && (
        <Button size="sm" disabled={!client || timing} aria-busy={timing || undefined} onClick={() => void giveTime()} className="self-start" data-companion-duty-own-time>
          {timing ? 'Changing…' : `Run it ${lowerFirst(whenLine(ownTime(duty.when, companion.work.brief)))}`}
        </Button>
      )}
      {problem && (
        <div className="flex flex-col gap-0.5" data-companion-duty-problem={problem.ref}>
          <p className="flex flex-wrap items-center gap-x-1.5 text-meta text-warn">
            <AlertTriangle size={12} aria-hidden />
            {problem.name} {missing ? 'not found' : problem.status.state === 'signed-out' ? 'signed out' : problem.status.word.toLowerCase()}
            {problem.status.state === 'signed-out' && problem.kind === 'mcp' && (
              <a href="https://claude.ai/settings/connectors" target="_blank" rel="noreferrer" className="text-link hover:underline">
                · Connect in claude.ai
              </a>
            )}
            {missing && (
              <Button variant="quiet" size="sm" onClick={() => onOpen('sources', missing.id)} data-companion-duty-pick-skill={missing.ref}>
                Pick another skill
              </Button>
            )}
          </p>
          {missing && <MissingSkillWhy companion={companion} source={missing} />}
        </div>
      )}
      {menu.at && (
        <Menu
          x={menu.at.x}
          y={menu.at.y}
          label={duty.name}
          onClose={menu.close}
          entries={[
            { label: 'Edit…', icon: <Pencil size={13} aria-hidden />, onSelect: () => onOpen('sentence'), data: { 'data-companion-duty-menu-edit': true } },
            { label: running ? 'Running…' : 'Run now', icon: <Play size={13} aria-hidden />, disabled: running || !!problem, disabledReason: problem ? `${problem.name} needs attention first` : undefined, onSelect: () => void runNow(), data: { 'data-companion-duty-menu-run': true } },
            'separator',
            { label: 'Delete…', danger: true, onSelect: () => setDeleting(true), data: { 'data-companion-duty-menu-delete': true } },
          ]}
        />
      )}
      {deleting && <ConfirmDialog title={`Delete “${duty.name}”?`} body="It stops running. Its runs go with it." confirmLabel="Delete" danger onConfirm={async () => void (await client?.call('companions.deleteDuty', { id: companion.id, dutyId: duty.id }).catch((e: Error) => toast(`Could not delete it: ${e.message}`)))} onClose={() => setDeleting(false)} />}
    </div>
  );
}

/** When, then Sources, then → Outcome, as chips; each opens the form at its field. */
function DutyChips({ companion, when, sources, outcome, onOpen }: { companion: NamedCompanion; when: DutyWhen; sources: readonly SourceView[]; outcome: DutyOutcome; onOpen(field: DutyField, swap?: string): void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-companion-duty-chips>
      <DutyChip onClick={() => onOpen('when')} tooltip="Change when it runs" hook="when">
        {whenLine(when, companion.work.brief)}
      </DutyChip>
      {sources.map((s) => {
        const missing = skillNotFound(s);
        return (
          <DutyChip key={s.id} mono warn={needsAttention(s.status)} onClick={() => onOpen('sources', missing ? s.id : undefined)} tooltip={missing ? 'Pick another skill' : isGithub(s) ? `Repositories: ${reposLine(s.repos)}. Change its sources` : 'Change its sources'} hook={`source:${s.ref}`}>
            {s.name}
          </DutyChip>
        );
      })}
      <DutyChip onClick={() => onOpen('outcome')} tooltip="Change what it does with it" hook="outcome">
        → {OUTCOME_WORD[outcome]}
      </DutyChip>
    </div>
  );
}
