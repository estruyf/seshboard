import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, MoreHorizontal, Pencil, Play, Plus, X } from 'lucide-react';
import { briefDays, briefRule, DUTY_EVENTS, dutyTokensSince, isGithub, matchSources, needsAttention, OUTCOME_WORD, outcomeConflict, reposLine, sentenceRefs, sentenceRepos, ownTime, tokenWords, visualTitle, waitsForBrief, whenLine, whenWords, type CompanionDuty, type DutyOutcome, type DutyProposal, type DutyRun, type DutySchedule, type DutyView, type DutyWhen, type NamedCompanion, type ProposalSource, type SourceOption, type SourceView } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { useSchedules } from '../../state/schedulesStore.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { Select } from '../ui/Select.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { Menu, useMenu } from '../Menu.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { SELECT_FIELD } from './CompanionLookFields.tsx';
import { AddSourceDialog } from './CompanionSources.tsx';
import { AddReposHint } from './SourceReposField.tsx';
import { SuggestionList, useSuggestions } from './SuggestionList.tsx';
import { NumberField } from './CompanionWorkSettings.tsx';
import { draftToInput, dutySchedules, dutyToDraft, missingSkillWhy, skillChoices, swapSkill, type DutyDraft, type DutyField } from './dutyEdit.ts';

/** What a duty can be asked to do, as examples to click. */
export const DUTY_EXAMPLES = [
  'Every morning, check my Productive tasks and tell me what is overdue',
  'Every 4 hours, tell me about new replies about invoices in Gmail',
  'On Fridays at 16:00, sum up my week from the Worklog',
  'When a job finishes, check its pull request on GitHub',
];
/** The empty state's three, with a name each. */
const EMPTY_EXAMPLES = [
  { name: 'Overdue tasks', sentence: DUTY_EXAMPLES[0]! },
  { name: 'Invoice replies', sentence: DUTY_EXAMPLES[1]! },
  { name: 'My week', sentence: DUTY_EXAMPLES[2]! },
];

const OUTCOMES = (['tell', 'draft', 'act'] as const).map((value) => ({ value, label: OUTCOME_WORD[value], data: { 'data-companion-duty-outcome-choice': value } }));
const DAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const EVENT_LABEL = { 'session-finished': 'A session finishes', 'job-finished': 'One of its jobs finishes', 'pr-changed': 'A pull request changes' } as const;

/** The companion's sources as the sentence and the proposal see them. */
const proposalSources = (sources: readonly SourceView[]): ProposalSource[] => sources.map((s) => ({ id: s.id, name: s.name, level: s.level, on: s.on }));

/**
 * Duties (#424, boards 11, 13, 14): standing orders in your own words, as collapsed cards (Edit, a click on the card or
 * on a chip opens the form at that field), + Add duty with its box and examples, and the empty state. The same
 * in every mode: On demand, one in the brief says it waits and offers a time of its own.
 */
export function DutiesSection({ companion }: { companion: NamedCompanion }) {
  const [adding, setAdding] = useState<string | null>(null);
  const [proposal, setProposal] = useState<DutyProposal | null>(null);
  // The duty open in the form, the field it opened at, and a skill to pick another for (from the card's error).
  const [open, setOpen] = useState<{ id: string; field: DutyField; swap?: string } | null>(null);
  const duties = companion.duties;
  return (
    <div className="flex flex-col gap-3" data-companion-duties={duties.length}>
      <p className="text-meta text-muted">Standing orders in your own words. They run in every mode, while their switch is on.</p>
      {!companion.lookAvailable && (
        <p className="text-meta text-warn" data-companion-duties-unavailable>
          {companion.agent} can’t run duties yet. You can write them now: they run once {companion.name} is on an agent that can.
        </p>
      )}
      {duties.length === 0 && adding === null && !proposal && <EmptyDuties companion={companion} onAdd={(sentence) => setAdding(sentence)} />}
      {duties.length > 0 && (
        <ul role="list" className="flex flex-col gap-2">
          {duties.map((duty) => (
            <li key={duty.id}>{open?.id === duty.id ? <DutyForm companion={companion} mode="edit" initial={dutyToDraft(duty)} runs={duty.runs} focus={open.field} swapSource={open.swap} onDone={() => setOpen((now) => (now?.id === duty.id ? null : now))} /> : <DutyCard companion={companion} duty={duty} onOpen={(field, swap) => setOpen({ id: duty.id, field, swap })} />}</li>
          ))}
        </ul>
      )}
      {adding !== null && !proposal && <AddDutyBox companion={companion} initial={adding} onCancel={() => setAdding(null)} onProposal={(p) => (setProposal(p), setAdding(null))} />}
      {proposal && <DutyForm companion={companion} mode="new" initial={{ ...proposal, on: true }} reasons={proposal.reasons} addRepos={proposal.repos} onDone={() => setProposal((now) => (now === proposal ? null : now))} />}
      {adding === null && !proposal && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" icon={<Plus size={13} aria-hidden />} onClick={() => setAdding('')} data-companion-duty-add>
            Add duty
          </Button>
          <span className="text-meta text-muted">Or say it in chat: “every morning check my tasks” → Save as duty</span>
        </div>
      )}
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

/** Whether a source is a skill that isn't installed where the companion runs: its fix is another skill. */
const skillNotFound = (source: SourceView) => source.kind === 'skill' && source.status.state === 'failed' && source.status.word === 'Not found';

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

/** Why a skill isn't found, from the skills its profile has (loaded once the line shows). */
function MissingSkillWhy({ companion, source }: { companion: NamedCompanion; source: SourceView }) {
  const options = useSourceOptions(companion);
  const profile = useProfiles((s) => (companion.profileId ? s.profiles.find((p) => p.id === companion.profileId) : s.profiles.find((p) => p.isDefault))?.name ?? null);
  if (!options) return null;
  return (
    <p className="text-meta text-muted" data-companion-duty-problem-why>
      {missingSkillWhy(source.name, options, profile)}
    </p>
  );
}

/** What can become one of its sources (skills, MCP servers, built-ins); null until loaded. */
function useSourceOptions(companion: NamedCompanion): SourceOption[] | null {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [options, setOptions] = useState<SourceOption[] | null>(null);
  useEffect(() => {
    if (!client) return;
    let live = true;
    void client.call('companions.sourceOptions', { id: companion.id, refresh: false }).then(({ options: list }) => live && setOptions(list), () => live && setOptions([]));
    return () => {
      live = false;
    };
  }, [client, companion.id]);
  return options;
}

/** When, then Sources, then → Outcome, as chips; each opens the form at its field. */
function DutyChips({ companion, when, sources, outcome, onOpen }: { companion: NamedCompanion; when: DutyWhen; sources: readonly SourceView[]; outcome: DutyOutcome; onOpen(field: DutyField, swap?: string): void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-companion-duty-chips>
      <Chip onClick={() => onOpen('when')} tooltip="Change when it runs" hook="when">
        {whenLine(when, companion.work.brief)}
      </Chip>
      {sources.map((s) => {
        const missing = skillNotFound(s);
        return (
          <Chip key={s.id} mono warn={needsAttention(s.status)} onClick={() => onOpen('sources', missing ? s.id : undefined)} tooltip={missing ? 'Pick another skill' : isGithub(s) ? `Repositories: ${reposLine(s.repos)}. Change its sources` : 'Change its sources'} hook={`source:${s.ref}`}>
            {s.name}
          </Chip>
        );
      })}
      <Chip onClick={() => onOpen('outcome')} tooltip="Change what it does with it" hook="outcome">
        → {OUTCOME_WORD[outcome]}
      </Chip>
    </div>
  );
}

/** A chip: plain, a button (on a card: opens the form at its field), or with ✕ to remove (in the form). */
function Chip({ children, mono, warn, onRemove, onClick, label, tooltip, hook }: { children: ReactNode; mono?: boolean; warn?: boolean; onRemove?(): void; onClick?(): void; label?: string; tooltip?: string; hook?: string }) {
  const look = `inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-meta ${warn ? 'bg-warn/15 text-warn' : 'bg-text/8 text-text'} ${mono ? 'font-mono' : ''}`;
  if (onClick)
    return (
      <button type="button" onClick={onClick} data-tooltip={tooltip} className={`${look} cursor-pointer hover:bg-border/60`} data-companion-duty-chip={hook}>
        {children}
      </button>
    );
  return (
    <span className={look}>
      {children}
      {onRemove && (
        <button type="button" aria-label={`Remove ${label ?? ''}`} onClick={onRemove} className="text-muted hover:text-text">
          <X size={11} aria-hidden />
        </button>
      )}
    </span>
  );
}

/** + Add duty's box: one sentence, four examples to click, then Next (the companion proposes the rest). */
function AddDutyBox({ companion, initial, onCancel, onProposal }: { companion: NamedCompanion; initial: string; onCancel(): void; onProposal(p: DutyProposal): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [sentence, setSentence] = useState(initial);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const next = async () => {
    if (!client || !sentence.trim() || busy) return;
    setBusy(true);
    try {
      const { proposal, duplicate } = await client.call('companions.proposeDuty', { id: companion.id, sentence });
      if (duplicate) toast(`You already have “${duplicate.name}”. Change that one, or save this as a new one.`);
      onProposal(proposal);
    } catch (e) {
      toast(`Could not propose it: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-text/5 p-3" data-companion-duty-box>
      <label htmlFor={`${id}-sentence`} className="text-ui font-medium text-text">
        What should {companion.name} do for you, regularly?
      </label>
      <textarea id={`${id}-sentence`} autoFocus value={sentence} rows={2} maxLength={500} onChange={(e) => setSentence(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && void next()} placeholder="Every morning, check my tasks and tell me what is overdue" className={`${FIELD} w-full resize-y px-2.5 py-1.5 text-ui`} data-companion-duty-sentence-input />
      <div className="flex flex-wrap gap-1.5">
        {DUTY_EXAMPLES.map((e) => (
          <button key={e} type="button" onClick={() => setSentence(e)} className="rounded-full bg-text/8 px-2.5 py-1 text-left text-meta text-text hover:bg-border/60" data-companion-duty-example>
            {e}
          </button>
        ))}
      </div>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" disabled={!sentence.trim() || busy} aria-busy={busy || undefined} onClick={() => void next()} data-companion-duty-next>
          {busy ? `${companion.name} is thinking…` : 'Next'}
        </Button>
      </div>
    </div>
  );
}

/** A grey italic note under a field: why the companion picked it. */
const Reason = ({ children }: { children: ReactNode }) => (
  <p className="text-meta text-faint italic" data-companion-duty-reason>
    {children}
  </p>
);

/** One field of the form: its label, then the control and its note. `lit`: the field a click on the card opened at. */
function Field({ label, children, hook, lit }: { label: string; children: ReactNode; hook: string; lit?: boolean }) {
  return (
    <div className={`-mx-1.5 grid grid-cols-[110px_minmax(0,1fr)] items-start gap-x-3 gap-y-1 rounded-lg px-1.5 py-0.5 transition-colors duration-700 @max-[560px]:grid-cols-1 ${lit ? 'bg-accent/15' : ''}`} {...{ [`data-companion-duty-field`]: hook }} data-companion-duty-field-lit={lit || undefined}>
      <span className="pt-1 text-ui text-text">{label}</span>
      <div className="flex min-w-0 flex-col gap-1">{children}</div>
    </div>
  );
}

/**
 * The duty form (boards 13 and 17): new (your sentence on top with Edit, the proposed fields with why each was picked)
 * or edit (the name with its switch, What to do, Last runs, Delete). Try it now shows what you'd get in a dashed box;
 * after a try, Save is the main button. Only Save makes it live. Opened from a card, it starts at `focus` (that field is
 * lit and gets the focus) and, with `swapSource`, with the skill picker open for that source.
 */
export function DutyForm({ companion, mode, initial, reasons, addRepos = [], runs = [], focus, swapSource, onDone, onSaved }: { companion: NamedCompanion; mode: 'new' | 'edit'; initial: DutyDraft & Partial<Pick<CompanionDuty, 'runs'>>; reasons?: DutyProposal['reasons']; addRepos?: readonly string[]; runs?: readonly DutyRun[]; focus?: DutyField; swapSource?: string; onDone(): void; onSaved?(): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [draft, setDraft] = useState<DutyDraft>({ id: initial.id, name: initial.name, sentence: initial.sentence, when: initial.when, sources: initial.sources, outcome: initial.outcome, on: initial.on });
  const root = useRef<HTMLDivElement | null>(null);
  const [lit, setLit] = useState<DutyField | null>(focus ?? null);
  const [picking, setPicking] = useState<string | null>(swapSource ?? null);
  // Opened at a field: it scrolls into view and its first control gets the focus; the tint fades after a moment.
  useEffect(() => {
    if (!focus) return;
    const field = root.current?.querySelector<HTMLElement>(`[data-companion-duty-field="${focus}"]`);
    field?.scrollIntoView({ block: 'nearest' });
    if (!swapSource) field?.querySelector<HTMLElement>('textarea, input, button, [role="combobox"], [role="radio"][aria-checked="true"]')?.focus();
    const timer = setTimeout(() => setLit(null), 1600);
    return () => clearTimeout(timer);
  }, [focus, swapSource]);
  const [editingSentence, setEditingSentence] = useState(mode === 'edit');
  const [tries, setTries] = useState<DutyRun[]>([]);
  const [trying, setTrying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [addingSource, setAddingSource] = useState(false);
  const [allRuns, setAllRuns] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<DutyDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const sources = draft.sources.map((sid) => companion.sources.find((s) => s.id === sid)).filter((s): s is SourceView => !!s);
  const conflict = outcomeConflict(draft.outcome, sources);
  const lastTry = tries[0] ?? null;
  // The repositories the proposal found missing, while the sentence still names them and GitHub doesn't have them yet.
  const github = sources.find(isGithub);
  const named = sentenceRepos(draft.sentence);
  const lacking = addRepos.filter((r) => named.includes(r) && !(github?.repos?.reach !== 'projects' && github?.repos?.names.includes(r)));
  const input = () => draftToInput(draft);
  const missing = sources.filter(skillNotFound);
  const tryIt = async () => {
    if (!client || trying || !draft.sentence.trim()) return;
    setTrying(true);
    setError(null);
    try {
      const { run } = await client.call('companions.runDuty', { id: companion.id, duty: input(), kind: 'try' }, { timeoutMs: Infinity });
      setTries((t) => [run, ...t]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setTrying(false);
    }
  };
  const save = async () => {
    if (!client || saving) return;
    setSaving(true);
    setError(null);
    try {
      await client.call('companions.saveDuty', { id: companion.id, duty: input(), tries });
      toast(`Saved ${draft.name.trim() || 'the duty'}`);
      onSaved?.();
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    if (!client || !draft.id) return;
    await client.call('companions.deleteDuty', { id: companion.id, dutyId: draft.id }).catch((e: Error) => toast(`Could not delete it: ${e.message}`));
    onDone();
  };
  const weekStart = Date.now() - 7 * 86_400_000;
  const history = [...tries, ...runs];
  return (
    <div ref={root} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3" data-companion-duty-form={mode}>
      {mode === 'new' ? (
        <div className="flex flex-col gap-1">
          <span className="text-meta font-semibold text-muted">New duty</span>
          {editingSentence ? (
            <SentenceField companion={companion} value={draft.sentence} onChange={(sentence, found) => set({ sentence, sources: [...new Set([...draft.sources, ...found])] })} />
          ) : (
            <p className="flex items-start gap-2 text-body text-text" data-companion-duty-sentence>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">“{draft.sentence}”</span>
              <Button variant="quiet" size="sm" icon={<Pencil size={12} aria-hidden />} onClick={() => setEditingSentence(true)} data-companion-duty-edit-sentence>
                Edit
              </Button>
            </p>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <input value={draft.name} maxLength={60} aria-label="Name" onChange={(e) => set({ name: e.target.value })} className={`${FIELD} h-7 min-w-0 flex-1 px-2.5 text-ui font-semibold`} data-companion-duty-name data-companion-duty-field="name" />
          <span className="flex items-center gap-2 text-meta text-muted">
            On
            <Switch checked={draft.on} label="On" onChange={(on) => set({ on })} />
          </span>
        </div>
      )}
      {mode === 'new' && (
        <Field label="Name" hook="name">
          <input value={draft.name} maxLength={60} aria-label="Name" onChange={(e) => set({ name: e.target.value })} className={`${FIELD} h-7 w-full max-w-72 px-2.5 text-ui`} data-companion-duty-name />
          {reasons && <Reason>{reasons.name}</Reason>}
        </Field>
      )}
      {mode === 'edit' && (
        <Field label="What to do" hook="sentence" lit={lit === 'sentence'}>
          <SentenceField companion={companion} value={draft.sentence} onChange={(sentence, found) => set({ sentence, sources: [...new Set([...draft.sources, ...found])] })} />
          <p className="text-meta text-muted">Plain words. Type / for a skill, @ for an MCP server.</p>
        </Field>
      )}
      <Field label="When" hook="when" lit={lit === 'when'}>
        <WhenField companion={companion} value={draft.when} onChange={(when) => set({ when })} />
        {reasons && <Reason>{reasons.when}</Reason>}
      </Field>
      <Field label="Sources" hook="sources" lit={lit === 'sources'}>
        <div className="flex flex-wrap items-center gap-1.5" data-companion-duty-sources={draft.sources.length}>
          {sources.map((s) => (
            <Chip key={s.id} mono warn={needsAttention(s.status)} onRemove={() => set({ sources: draft.sources.filter((x) => x !== s.id) })} label={s.name}>
              {s.name}
            </Chip>
          ))}
          <Button variant="quiet" size="sm" icon={<Plus size={12} aria-hidden />} onClick={() => setAddingSource(true)} data-companion-duty-source-add>
            add
          </Button>
        </div>
        {missing.map((s) => (
          <div key={s.id} className="flex flex-col gap-0.5" data-companion-duty-missing-skill={s.ref}>
            <p className="flex flex-wrap items-center gap-x-1.5 text-meta text-warn">
              <AlertTriangle size={12} aria-hidden />
              {s.name} not found
              <Button variant="quiet" size="sm" onClick={() => setPicking(s.id)} data-companion-duty-pick-skill={s.ref}>
                Pick another skill
              </Button>
            </p>
            <MissingSkillWhy companion={companion} source={s} />
          </div>
        ))}
        {github && lacking.length > 0 && <AddReposHint companionId={companion.id} source={github} names={lacking} />}
        {reasons && <Reason>{reasons.sources}</Reason>}
        {!sources.length && <p className="text-meta text-muted">No sources: it uses its notes and its projects only.</p>}
      </Field>
      <Field label="Outcome" hook="outcome" lit={lit === 'outcome'}>
        <SegmentedControl<DutyOutcome> mode="radio" size="sm" label="Outcome" segments={OUTCOMES} value={draft.outcome} onChange={(outcome) => set({ outcome })} className="self-start" />
        {reasons && <Reason>{reasons.outcome}</Reason>}
        <p className="text-meta text-muted">Mails and messages to other people are always drafts.</p>
        {conflict && <ConflictHint companion={companion} source={conflict} onTell={() => set({ outcome: 'tell' })} />}
      </Field>
      {mode === 'edit' && history.length > 0 && (
        <div className="flex flex-col gap-1" data-companion-duty-runs>
          <span className="text-ui text-text">Last runs</span>
          <ul className="flex flex-col gap-0.5">
            {(allRuns ? history : history.slice(0, 3)).map((r, i) => (
              <li key={`${r.at}${i}`} className="flex items-center gap-2 text-meta text-muted">
                <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${r.result === 'found' ? 'bg-ok' : r.result === 'failed' ? 'bg-error' : 'bg-faint'}`} />
                <span className="shrink-0 tabular-nums">{whenWords(r.at, Date.now())}</span>
                <span className="min-w-0 flex-1 truncate">{r.kind === 'try' ? 'Try: ' : ''}{r.result === 'nothing' ? 'nothing new' : r.summary || r.result}</span>
                {r.tokens !== null && <span className="shrink-0 tabular-nums">{tokenWords(r.tokens)}</span>}
              </li>
            ))}
          </ul>
          <p className="text-meta text-faint">
            This week: {tokenWords(dutyTokensSince(history, weekStart))}
            {history.length > 3 && (
              <>
                {' · '}
                <button type="button" className="text-link hover:underline" onClick={() => setAllRuns(!allRuns)} data-companion-duty-all-runs>
                  {allRuns ? 'Last three' : 'All runs'}
                </button>
              </>
            )}
          </p>
        </div>
      )}
      {lastTry && <TryBox run={lastTry} />}
      {error && (
        <p role="alert" className="text-ui text-error">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" icon={<Play size={12} aria-hidden />} disabled={trying || !draft.sentence.trim()} aria-busy={trying || undefined} onClick={() => void tryIt()} data-companion-duty-try>
          {trying ? 'Trying…' : lastTry ? 'Try again' : 'Try it now'}
        </Button>
        <span className="flex-1" />
        {mode === 'edit' && (
          <Button size="sm" variant="danger" onClick={() => setDeleting(true)} data-companion-duty-delete>
            Delete
          </Button>
        )}
        <Button size="sm" onClick={onDone} data-companion-duty-cancel>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={saving || !draft.sentence.trim()} aria-busy={saving || undefined} onClick={() => void save()} data-companion-duty-save>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
      {picking && (
        <SkillPicker
          companion={companion}
          from={companion.sources.find((s) => s.id === picking) ?? null}
          onClose={() => setPicking(null)}
          onPick={(to) => {
            const from = companion.sources.find((s) => s.id === picking);
            setDraft((d) => (from ? swapSkill(d, { id: from.id, name: from.name }, to) : { ...d, sources: [...new Set([...d.sources, to.id])] }));
            setPicking(null);
          }}
        />
      )}
      {addingSource && <AddSourceDialog companion={companion} onClose={() => setAddingSource(false)} onAdded={(sourceId) => set({ sources: [...new Set([...draft.sources, sourceId])] })} />}
      {deleting && <ConfirmDialog title={`Delete “${draft.name}”?`} body="It stops running. Its runs go with it." confirmLabel="Delete" danger onConfirm={remove} onClose={() => setDeleting(false)} />}
    </div>
  );
}

/**
 * Another skill in place of one it can't find: the skills its profile and projects have, the close ones first, with
 * why the old one isn't found. A skill that isn't one of its sources yet is added at Read when you pick it.
 */
function SkillPicker({ companion, from, onClose, onPick }: { companion: NamedCompanion; from: SourceView | null; onClose(): void; onPick(to: { id: string; name: string }): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const options = useSourceOptions(companion);
  const profile = useProfiles((s) => (companion.profileId ? s.profiles.find((p) => p.id === companion.profileId) : s.profiles.find((p) => p.isDefault))?.name ?? null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const missing = from?.name ?? '/';
  const all = useMemo(() => (options ? skillChoices(options, missing) : []), [options, missing]);
  const list = all.filter((o) => !query.trim() || o.name.toLowerCase().includes(query.trim().toLowerCase()) || (o.description ?? '').toLowerCase().includes(query.trim().toLowerCase()));
  const pick = async (option: SourceOption) => {
    if (!client || busy) return;
    const there = companion.sources.find((s) => s.kind === 'skill' && s.ref === option.ref);
    if (there) return onPick({ id: there.id, name: option.name });
    setBusy(option.ref);
    try {
      const { sourceId } = await client.call('companions.addSource', { id: companion.id, kind: 'skill', ref: option.ref, level: 'read', notes: '' });
      onPick({ id: sourceId, name: option.name });
    } catch (e) {
      toast(`Could not add ${option.name}: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Dialog title={from ? `Another skill for ${from.name}` : 'Pick a skill'} subtitle={from && options ? missingSkillWhy(from.name, options, profile) : undefined} width="md" placement="top" flush onClose={onClose} data-companion-duty-skill-picker>
      <div className="flex flex-col gap-2 p-3">
        <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a skill" aria-label="Find a skill" className={`${FIELD} h-7 w-full px-2.5 text-ui`} data-companion-duty-skill-filter />
        {!options ? (
          <p className="px-1 text-meta text-muted">Loading skills…</p>
        ) : !list.length ? (
          <p className="px-1 text-meta text-muted">{all.length ? 'No skill matches.' : 'No skills are installed for this companion.'}</p>
        ) : (
          <ul role="list" className="flex max-h-80 flex-col overflow-y-auto">
            {list.map((o, i) => (
              <li key={o.ref}>
                {i === 0 && o.close && <p className="px-2 pt-1 pb-0.5 text-meta font-semibold text-muted">Closest</p>}
                {i > 0 && !o.close && list[i - 1]!.close && <p className="px-2 pt-2 pb-0.5 text-meta font-semibold text-muted">All skills</p>}
                <button type="button" disabled={!!busy} aria-busy={busy === o.ref || undefined} onClick={() => void pick(o)} className="flex w-full min-w-0 items-baseline gap-2 rounded-md px-2 py-1 text-left hover:bg-border/45 disabled:opacity-60" data-companion-duty-skill-choice={o.ref}>
                  <span className="shrink-0 font-mono text-ui text-text">{busy === o.ref ? 'Adding…' : o.name}</span>
                  <span className="min-w-0 flex-1 truncate text-meta text-muted">{o.description}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

/** Do it with a source on Read: allow it to act, or pick Tell me (Draft for me works with Read too). */
function ConflictHint({ companion, source, onTell }: { companion: NamedCompanion; source: SourceView; onTell(): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-meta text-warn" data-companion-duty-conflict={source.ref}>
      Do it needs {source.name} on Act. It’s on {source.level === 'read' ? 'Read' : 'Draft'}.
      <Button variant="quiet" size="sm" onClick={() => void client?.call('companions.updateSource', { id: companion.id, sourceId: source.id, level: 'act' }).catch((e: Error) => toast(e.message))} data-companion-duty-conflict-allow>
        Allow Act
      </Button>
      <span className="text-muted">or</span>
      <Button variant="quiet" size="sm" onClick={onTell}>
        Tell me
      </Button>
    </p>
  );
}

/** A try's result, in a dashed box (board 17): its header, the card you would get (or that it found nothing), and a hint. */
function TryBox({ run }: { run: DutyRun }) {
  const header = ['Try run', 'just now', run.tokens !== null ? tokenWords(run.tokens) : null, run.ms !== undefined ? `${Math.max(1, Math.round(run.ms / 1000))}s` : null].filter(Boolean).join(' · ');
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-dashed border-edge p-3" data-companion-duty-try-box={run.result}>
      <p className="text-meta text-muted">{header}</p>
      {run.result === 'found' && run.card ? (
        <div className="rounded-lg bg-text/5 px-3 py-2" data-companion-duty-try-card>
          <p className="text-ui font-semibold text-text">{run.card.title}</p>
          <p className="text-ui text-muted">{run.card.line}</p>
          {run.card.answer && <p className="text-meta text-muted">With the session’s full answer.</p>}
          {run.card.visual && <p className="text-meta text-muted">With the visual “{visualTitle(run.card.visual)}”.</p>}
        </div>
      ) : run.result === 'nothing' ? (
        <p className="text-ui text-muted" data-companion-duty-try-card>
          Nothing new. You would get no message.
        </p>
      ) : (
        <p className="text-ui text-error" data-companion-duty-try-card>
          It failed: {run.error ?? run.summary}
        </p>
      )}
      <p className="text-meta text-faint">Not what you meant? Change the sentence or a chip and try again.</p>
    </div>
  );
}

/** When: in the brief, at a time on some days, every few hours, or when something happens. */
function WhenField({ companion, value, onChange }: { companion: NamedCompanion; value: DutyWhen; onChange(next: DutyWhen): void }) {
  const kind = value.kind;
  const rule = value.kind === 'at' ? value.rule : { ...companion.work.brief };
  const days = briefDays(rule);
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-companion-duty-when={kind}>
      <Select
        className={SELECT_FIELD}
        label="When"
        value={kind}
        options={[
          { value: 'brief', label: 'In the brief' },
          { value: 'at', label: 'At a time' },
          { value: 'every', label: 'Every few hours' },
          { value: 'event', label: 'When something happens' },
        ]}
        onChange={(k) => onChange(k === 'brief' ? { kind: 'brief' } : k === 'at' ? { kind: 'at', rule: briefRule(days, rule.time) } : k === 'every' ? { kind: 'every', hours: 4 } : { kind: 'event', event: 'job-finished' })}
      />
      {value.kind === 'at' && (
        <>
          {WEEK.map((d) => (
            <Button key={d} variant="quiet" size="sm" selected={days.includes(d)} aria-pressed={days.includes(d)} aria-label={DAY_NAME[d]} data-tooltip={DAY_NAME[d]} className="w-7 justify-center" onClick={() => {
              const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
              if (next.length) onChange({ kind: 'at', rule: briefRule(next, rule.time) });
            }}>
              {DAY_LETTER[d]}
            </Button>
          ))}
          <span className="text-ui text-muted">at</span>
          <input type="time" value={rule.time} aria-label="At" onChange={(e) => e.target.value && onChange({ kind: 'at', rule: briefRule(days, e.target.value) })} className={`${FIELD} h-7 px-2 text-ui`} />
        </>
      )}
      {value.kind === 'every' && (
        <span className="flex items-center gap-1.5 text-ui text-muted">
          every
          <NumberField value={value.hours} min={1} max={168} label="Hours" onCommit={(hours) => onChange({ kind: 'every', hours })} width="w-12" />
          hours
        </span>
      )}
      {value.kind === 'event' && <Select className={SELECT_FIELD} label="When" value={value.event} options={DUTY_EVENTS.map((e) => ({ value: e, label: EVENT_LABEL[e] }))} onChange={(event) => onChange({ kind: 'event', event: event as (typeof DUTY_EVENTS)[number] })} />}
      {value.kind === 'event' && value.event === 'session-finished' && <ScheduleField companion={companion} value={value.schedule ?? null} onChange={(schedule) => onChange({ kind: 'event', event: 'session-finished', ...(schedule ? { schedule } : {}) })} />}
      {value.kind === 'brief' && companion.work.mode !== 'on-demand' && <span className="text-meta text-muted">{whenLine(value, companion.work.brief)}</span>}
      {value.kind === 'brief' && companion.work.mode === 'on-demand' && (
        <span className="flex flex-wrap items-center gap-1.5 text-meta text-warn" data-companion-duty-waits-for-brief>
          There is no brief On demand, so it waits.
          <Button variant="quiet" size="sm" onClick={() => onChange(ownTime(value, companion.work.brief))} data-companion-duty-when-own-time>
            Give it its own time
          </Button>
        </span>
      )}
    </div>
  );
}

/** Which sessions "A session finishes" counts: any in its projects, or only the ones one schedule there starts. */
function ScheduleField({ companion, value, onChange }: { companion: NamedCompanion; value: DutySchedule | null; onChange(next: DutySchedule | null): void }) {
  const schedules = useSchedules((s) => s.schedules);
  const choices = useMemo(() => dutySchedules(schedules, companion.projects, value), [schedules, companion.projects, value]);
  if (!choices.length) return null;
  return <Select className={SELECT_FIELD} label="Which session" value={value?.id ?? ''} options={[{ value: '', label: 'Any session' }, ...choices.map((s) => ({ value: s.id, label: s.name }))]} onChange={(id) => onChange(choices.find((s) => s.id === id) ?? null)} />;
}

/**
 * The sentence, with its names (board 21): `/` and `@` offer the same suggestions as Add a source. A name it finds is
 * a chip in the text (its tint) and goes to Sources; one it can't find gets a red wavy underline and "Did you mean…".
 * The chips are drawn by a mirror under the field, so the text stays plain to type in.
 */
function SentenceField({ companion, value, onChange }: { companion: NamedCompanion; value: string; onChange(next: string, foundSources: string[]): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const [options, setOptions] = useState<SourceOption[]>([]);
  const [caret, setCaret] = useState(0);
  useEffect(() => {
    if (!client) return;
    void client.call('companions.sourceOptions', { id: companion.id, refresh: false }).then(({ options: list }) => setOptions(list), () => {});
  }, [client, companion.id]);
  const known = useMemo(() => proposalSources(companion.sources), [companion.sources]);
  const refs = useMemo(() => sentenceRefs(value, known), [value, known]);
  // The word at the caret, when it starts with / or @: what to suggest.
  const word = /(^|\s)([/@][\w.:-]*)$/.exec(value.slice(0, caret))?.[2] ?? null;
  const suggestions = useMemo(() => (word ? matchSources(options, word).slice(0, 6) : []), [options, word]);
  const list = useSuggestions(suggestions, `${caret - (word?.length ?? 0)}:${word ?? ''}`, (o) => void pick(o));
  const change = (next: string) => onChange(next, sentenceRefs(next, known).flatMap((r) => (r.match ? [r.match.id] : [])));
  const pick = async (option: SourceOption) => {
    const start = caret - (word?.length ?? 0);
    const next = `${value.slice(0, start)}${option.name} ${value.slice(caret)}`;
    // The caret goes after the name and its space, so the list closes and typing goes on from there.
    const after = start + option.name.length + 1;
    setCaret(after);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(after, after);
    });
    const there = companion.sources.find((s) => s.kind === option.kind && s.ref === option.ref);
    if (there) return change(next);
    // Not one of its sources yet: added at Read, then in the sentence.
    try {
      const { sourceId } = await client!.call('companions.addSource', { id: companion.id, kind: option.kind, ref: option.ref, level: 'read', notes: '' });
      onChange(next, [...sentenceRefs(next, known).flatMap((r) => (r.match ? [r.match.id] : [])), sourceId]);
    } catch (e) {
      toast(`Could not add ${option.name}: ${(e as Error).message}`);
    }
  };
  const missing = refs.filter((r) => !r.match);
  // A skill it can't find here goes on as Not found, tested again before each run; the duty saves either way.
  const [adding, setAdding] = useState<string | null>(null);
  const addAnyway = async (token: string) => {
    if (!client || adding) return;
    const installed = options.find((o) => o.kind === 'skill' && o.name.toLowerCase() === token.toLowerCase());
    setAdding(token);
    try {
      const { sourceId } = await client.call('companions.addSource', installed ? { id: companion.id, kind: 'skill', ref: installed.ref, level: 'read', notes: '' } : { id: companion.id, kind: 'skill', ref: token.slice(1), level: 'read', notes: '', anyway: true });
      onChange(value, [...sentenceRefs(value, known).flatMap((r) => (r.match ? [r.match.id] : [])), sourceId]);
      if (!installed) toast(`Added ${token}, not found yet`);
    } catch (e) {
      toast(`Could not add ${token}: ${(e as Error).message}`);
    } finally {
      setAdding(null);
    }
  };
  // The mirror: the same text, with the names drawn as chips (found) or with a red wavy underline (not found).
  const segments: ReactNode[] = [];
  let at = 0;
  for (const r of refs) {
    segments.push(value.slice(at, r.start));
    segments.push(
      <span key={r.start} className={r.match ? 'rounded bg-accent/25' : 'underline decoration-error decoration-wavy'}>
        {value.slice(r.start, r.end)}
      </span>,
    );
    at = r.end;
  }
  segments.push(`${value.slice(at)}\n`);
  return (
    <div className="flex flex-col gap-1" data-companion-duty-sentence-field>
      <div className="relative">
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden px-2.5 py-1.5 text-ui break-words whitespace-pre-wrap text-transparent" data-companion-duty-sentence-mirror>
          {segments}
        </div>
        <textarea
          ref={ref}
          value={value}
          rows={2}
          maxLength={500}
          aria-label="What to do"
          {...list.inputProps}
          onBlur={list.close}
          onChange={(e) => {
            setCaret(e.target.selectionStart);
            change(e.target.value);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          className={`${FIELD} relative w-full resize-y bg-transparent px-2.5 py-1.5 text-ui`}
          data-companion-duty-sentence
        />
        <SuggestionList
          anchor={ref}
          state={list}
          items={suggestions}
          itemKey={(o) => `${o.kind}\n${o.ref}`}
          label="Sources"
          optionProps={(o) => ({ 'data-companion-duty-sentence-suggestion': o.ref })}
          data-companion-duty-sentence-suggestions
        >
          {(o) => (
            <>
              <span className="shrink-0 font-mono text-ui text-text">{o.name}</span>
              <span className="min-w-0 flex-1 truncate text-meta text-muted">{o.description}</span>
            </>
          )}
        </SuggestionList>
      </div>
      {missing.map((r) => (
        <p key={r.start} className="flex flex-wrap items-center gap-x-2 text-meta text-error" data-companion-duty-sentence-missing={r.token}>
          <span>
            No {r.token.startsWith('/') ? 'skill' : 'MCP server'} called {r.token}.{r.closest ? ` Did you mean ${r.closest.name}?` : r.token.startsWith('/') ? ' It may not be installed yet.' : ''}
          </span>
          {r.token.startsWith('/') && !r.closest && (
            <Button variant="quiet" size="sm" disabled={adding === r.token} aria-busy={adding === r.token || undefined} onClick={() => void addAnyway(r.token)} data-companion-duty-sentence-add-anyway={r.token}>
              {adding === r.token ? 'Adding…' : 'Add anyway'}
            </Button>
          )}
        </p>
      ))}
    </div>
  );
}

/** The proposal from a chat card (Review and save): the same form, in a dialog. */
export function DutyProposalDialog({ companion, proposal, onClose, onSaved }: { companion: NamedCompanion; proposal: DutyProposal; onClose(): void; onSaved(): void }) {
  return (
    <Dialog title="New duty" width="md" onClose={onClose} data-companion-duty-dialog>
      <div className="@container">
        <DutyForm companion={companion} mode="new" initial={{ ...proposal, on: true }} reasons={proposal.reasons} addRepos={proposal.repos} onDone={onClose} onSaved={onSaved} />
      </div>
    </Dialog>
  );
}

