import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, LoaderCircle, Pencil, Play, Plus, X } from 'lucide-react';
import { briefDays, briefRule, DUTY_EVENTS, dutyTokensSince, isGithub, matchSources, needsAttention, OUTCOME_WORD, outcomeConflict, sentenceRefs, sentenceRepos, ownTime, tokenWords, visualTitle, whenLine, whenWords, type DutyOutcome, type DutyProposal, type DutyRun, type DutySchedule, type DutyView, type DutyWhen, type NamedCompanion, type ProposalSource, type SourceOption, type SourceView } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { useSchedules } from '../../state/schedulesStore.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Notice } from '../ui/Notice.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { Select } from '../ui/Select.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { SELECT_FIELD } from './CompanionLookFields.tsx';
import { AddSourceDialog } from './CompanionSources.tsx';
import { AddReposHint } from './SourceReposField.tsx';
import { SuggestionList, useSuggestions } from './SuggestionList.tsx';
import { NumberField } from './CompanionWorkSettings.tsx';
import { draftToInput, dutySchedules, dutyToDraft, keepByHand, missingSkillWhy, proposalToDraft, sameDraft, skillChoices, swapSkill, type DutyDraft, type DutyField, type KeptField } from './dutyEdit.ts';

/** What a duty can be asked to do, as examples to click. */
export const DUTY_EXAMPLES = [
  'Every morning, check my Productive tasks and tell me what is overdue',
  'Every 4 hours, tell me about new replies about invoices in Gmail',
  'On Fridays at 16:00, sum up my week from the Worklog',
  'When a job finishes, check its pull request on GitHub',
];
const OUTCOMES = (['tell', 'draft', 'act'] as const).map((value) => ({ value, label: OUTCOME_WORD[value], data: { 'data-companion-duty-outcome-choice': value } }));
const DAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const EVENT_LABEL = { 'session-finished': 'A session finishes', 'job-finished': 'One of its jobs finishes', 'pr-changed': 'A pull request changes' } as const;

/** The companion's sources as the sentence and the proposal see them. */
const proposalSources = (sources: readonly SourceView[]): ProposalSource[] => sources.map((s) => ({ id: s.id, name: s.name, level: s.level, on: s.on }));

/** Whether a source is a skill that isn't installed where the companion runs: its fix is another skill. */
export const skillNotFound = (source: SourceView) => source.kind === 'skill' && source.status.state === 'failed' && source.status.word === 'Not found';

/** Why a skill isn't found, from the skills its profile has (loaded once the line shows). */
export function MissingSkillWhy({ companion, source }: { companion: NamedCompanion; source: SourceView }) {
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

/** A chip: plain, a button (on a card: opens the form at its field), or with ✕ to remove (in the form). */
export function DutyChip({ children, mono, warn, onRemove, onClick, label, tooltip, hook }: { children: ReactNode; mono?: boolean; warn?: boolean; onRemove?(): void; onClick?(): void; label?: string; tooltip?: string; hook?: string }) {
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

/** A grey italic note under a field: why the companion picked it. */
const Reason = ({ children }: { children: ReactNode }) => (
  <p className="text-meta text-faint italic" data-companion-duty-reason>
    {children}
  </p>
);

/** One field of the form: its label, then the control and its note. `lit`: the field a click on the card opened at. */
function Field({ label, children, hook, lit }: { label: string; children: ReactNode; hook: string; lit?: boolean }) {
  return (
    <div className={`-mx-1.5 grid grid-cols-[110px_minmax(0,1fr)] items-start gap-x-3 gap-y-1 rounded-lg px-1.5 py-0.5 transition-colors duration-700 @max-[440px]:grid-cols-1 ${lit ? 'bg-accent/15' : ''}`} {...{ [`data-companion-duty-field`]: hook }} data-companion-duty-field-lit={lit || undefined}>
      <span className="pt-1 text-ui text-text">{label}</span>
      <div className="flex min-w-0 flex-col gap-1">{children}</div>
    </div>
  );
}

/** What the dialog opens with: a new duty's sentence (empty, or an example), one proposed in the chat, or a saved duty at the field you clicked (`swap`: a skill to pick another for). */
export type DutyStart = { kind: 'sentence'; sentence: string } | { kind: 'proposal'; proposal: DutyProposal } | { kind: 'edit'; duty: DutyView; focus: DutyField; swap?: string };

/**
 * A duty, new or saved, in a centred dialog (boards 13 and 17), the one place to write one: your sentence, then the
 * fields the companion proposes with why it picked each, or a saved duty's fields with its last runs and Delete. The
 * buttons stay in view while the fields scroll. Try it now shows what you'd get in a dashed box, and only Save makes it
 * live. Back changes the sentence: a changed one gets a new proposal, with what you set by hand kept (`keepByHand`).
 * Closing it with something typed asks first.
 */
export function DutyDialog({ companion, start, onClose, onSaved }: { companion: NamedCompanion; start: DutyStart; onClose(): void; onSaved?(): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const editing = start.kind === 'edit' ? start.duty : null;
  const [proposal, setProposal] = useState<DutyProposal | null>(start.kind === 'proposal' ? start.proposal : null);
  const [draft, setDraft] = useState<DutyDraft | null>(() => (start.kind === 'edit' ? dutyToDraft(start.duty) : start.kind === 'proposal' ? proposalToDraft(start.proposal) : null));
  const [step, setStep] = useState<'sentence' | 'form'>(start.kind === 'sentence' ? 'sentence' : 'form');
  const [sentence, setSentence] = useState(start.kind === 'sentence' ? start.sentence : start.kind === 'proposal' ? start.proposal.sentence : start.duty.sentence);
  // The fields you set by hand before a new proposal, which it left alone: their reasons are no longer why.
  const [kept, setKept] = useState<readonly KeptField[]>([]);
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [lit, setLit] = useState<DutyField | null>(start.kind === 'edit' ? start.focus : null);
  const [picking, setPicking] = useState<string | null>(null);
  const [tries, setTries] = useState<DutyRun[]>([]);
  // The try to show: none after a new proposal, though each still counts in the duty's runs.
  const [lastTry, setLastTry] = useState<DutyRun | null>(null);
  const [trying, setTrying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [addingSource, setAddingSource] = useState(false);
  const [allRuns, setAllRuns] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const result = useRef<HTMLDivElement | null>(null);
  // False once it closed: an answer that comes later is for nobody.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);
  // The first focus of each step: the sentence with the caret at its end, a proposal's name, or the field you clicked.
  useEffect(() => {
    const at = step === 'sentence' ? 'sentence' : start.kind === 'edit' ? start.focus : 'name';
    const field = body.current?.querySelector<HTMLElement>(`[data-companion-duty-field="${at}"]`);
    const control = field?.querySelector<HTMLElement>('textarea, input, button, [role="combobox"], [role="radio"][aria-checked="true"]');
    field?.scrollIntoView({ block: 'nearest' });
    control?.focus();
    if (step === 'sentence' && control instanceof HTMLTextAreaElement) control.setSelectionRange(control.value.length, control.value.length);
  }, [step]);
  useEffect(() => {
    if (start.kind !== 'edit') return;
    // After the dialog itself is on screen, so the picker opens over it.
    if (start.swap) setPicking(start.swap);
    // The tint on the field you clicked fades after a moment.
    const timer = setTimeout(() => setLit(null), 1600);
    return () => clearTimeout(timer);
  }, []);
  // What a click on a button did shows at the end of the fields: into view, as the buttons don't scroll.
  useEffect(() => {
    if (trying || lastTry || error) result.current?.scrollIntoView({ block: 'nearest' });
  }, [trying, lastTry, error]);

  const set = (patch: Partial<DutyDraft>) => setDraft((d) => d && { ...d, ...patch });
  const reasons = proposal?.reasons;
  const why = Object.fromEntries((['name', 'when', 'sources', 'outcome'] as const).map((f) => [f, reasons && !kept.includes(f) ? reasons[f] : ''])) as DutyProposal['reasons'];
  const sources = (draft?.sources ?? []).map((sid) => companion.sources.find((s) => s.id === sid)).filter((s): s is SourceView => !!s);
  const conflict = draft && outcomeConflict(draft.outcome, sources);
  // The repositories the proposal found missing, while the sentence still names them and GitHub doesn't have them yet.
  const github = sources.find(isGithub);
  const named = sentenceRepos(draft?.sentence ?? '');
  const lacking = (proposal?.repos ?? []).filter((r) => named.includes(r) && !(github?.repos?.reach !== 'projects' && github?.repos?.names.includes(r)));
  const missing = sources.filter(skillNotFound);
  const history = [...tries, ...(companion.duties.find((d) => d.id === editing?.id)?.runs ?? editing?.runs ?? [])];
  const weekStart = Date.now() - 7 * 86_400_000;

  const changed =
    start.kind === 'sentence'
      ? draft !== null || (!!sentence.trim() && sentence.trim() !== start.sentence.trim())
      : !sameDraft(draft!, start.kind === 'edit' ? dutyToDraft(start.duty) : proposalToDraft(start.proposal)) || (!editing && step === 'sentence' && sentence.trim() !== draft!.sentence);
  const leave = () => {
    if (saving) return;
    if (changed) setLeaving(true);
    else onClose();
  };

  const next = async () => {
    const text = sentence.trim();
    if (!client || !text || thinking) return;
    setError(null);
    // The same words again: back to the fields as you left them, without asking for a proposal.
    if (draft && text === draft.sentence.trim()) return setStep('form');
    setThinking(true);
    try {
      const answer = await client.call('companions.proposeDuty', { id: companion.id, sentence: text });
      if (!open.current) return;
      const merged = draft && proposal ? keepByHand(draft, proposal, answer.proposal, kept) : { draft: proposalToDraft(answer.proposal), kept: [] };
      setDraft(merged.draft);
      setKept(merged.kept);
      setProposal(answer.proposal);
      setSentence(merged.draft.sentence);
      setDuplicate(answer.duplicate?.name ?? null);
      setLastTry(null);
      setStep('form');
    } catch (e) {
      if (open.current) setError(`Could not propose it: ${(e as Error).message}`);
    } finally {
      if (open.current) setThinking(false);
    }
  };
  const back = () => {
    if (trying || saving) return;
    setSentence(draft!.sentence);
    setError(null);
    setStep('sentence');
  };
  const canTry = !!client && !!draft?.sentence.trim() && !trying && !saving;
  const tryIt = async () => {
    if (!client || !draft || !canTry) return;
    setTrying(true);
    setError(null);
    try {
      const { run } = await client.call('companions.runDuty', { id: companion.id, duty: draftToInput(draft), kind: 'try' }, { timeoutMs: Infinity });
      setTries((t) => [run, ...t]);
      setLastTry(run);
    } catch (e) {
      setError(`Could not try it: ${(e as Error).message}`);
    } finally {
      setTrying(false);
    }
  };
  const canSave = !!client && !!draft?.sentence.trim() && !saving;
  const save = async () => {
    if (!client || !draft || !canSave) return;
    setSaving(true);
    setError(null);
    try {
      await client.call('companions.saveDuty', { id: companion.id, duty: draftToInput(draft), tries });
      toast(`Saved ${draft.name.trim() || 'the duty'}`);
      onSaved?.();
      onClose();
    } catch (e) {
      setError(`Could not save it: ${(e as Error).message}`);
      setSaving(false);
    }
  };
  const remove = async () => {
    if (!client || !editing) return;
    await client.call('companions.deleteDuty', { id: companion.id, dutyId: editing.id }).catch((e: Error) => toast(`Could not delete it: ${e.message}`));
    onClose();
  };

  return (
    <Dialog
      title={editing ? 'Edit duty' : 'New duty'}
      subtitle={step === 'sentence' ? `Tell ${companion.name} what to do for you, regularly, in one sentence.` : editing ? 'Changes count once you save them.' : `What ${companion.name} made of your sentence. It runs once you save it.`}
      width="md"
      onClose={leave}
      onSubmit={() => void (step === 'sentence' ? next() : save())}
      data-companion-duty-dialog={step}
      footerStart={
        step === 'form' && (
          <>
            {editing ? (
              <Button variant="danger" disabled={saving} onClick={() => setDeleting(true)} data-companion-duty-delete>
                Delete
              </Button>
            ) : (
              <Button disabled={trying || saving} onClick={back} data-companion-duty-back>
                Back
              </Button>
            )}
            <Button icon={<Play size={12} aria-hidden />} disabled={!canTry} aria-busy={trying || undefined} onClick={() => void tryIt()} data-companion-duty-try>
              {trying ? 'Trying…' : lastTry ? 'Try again' : 'Try it now'}
            </Button>
          </>
        )
      }
      footer={
        <>
          <Button onClick={leave} disabled={saving} data-companion-duty-cancel>
            Cancel
          </Button>
          {step === 'sentence' ? (
            <Button variant="primary" kbd="⌘↵" disabled={!client || !sentence.trim() || thinking} aria-busy={thinking || undefined} onClick={() => void next()} data-companion-duty-next>
              {thinking ? 'Thinking…' : 'Next'}
            </Button>
          ) : (
            <Button variant="primary" kbd="⌘↵" disabled={!canSave} aria-busy={saving || undefined} onClick={() => void save()} data-companion-duty-save>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          )}
        </>
      }
    >
      <div ref={body} className="@container">
        {step === 'sentence' ? (
          <div className="flex flex-col gap-3" data-companion-duty-box>
            <div className="flex flex-col gap-1" data-companion-duty-field="sentence">
              <SentenceField companion={companion} value={sentence} onChange={setSentence} label={`What should ${companion.name} do for you, regularly?`} placeholder="Every morning, check my tasks and tell me what is overdue" readOnly={thinking} rows={3} />
              <p className="text-meta text-muted">Plain words. Type / for a skill, @ for an MCP server.</p>
            </div>
            {!thinking && (
              <div className="flex flex-col gap-1.5">
                <span className="text-meta text-muted">Or start from one of these</span>
                <div className="flex flex-wrap gap-1.5">
                  {DUTY_EXAMPLES.map((e) => (
                    <button key={e} type="button" onClick={() => setSentence(e)} className="rounded-full bg-text/8 px-2.5 py-1 text-left text-meta text-text hover:bg-border/60" data-companion-duty-example>
                      {e}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {thinking && (
              <Notice icon={<LoaderCircle size={13} className="animate-spin motion-reduce:animate-none" aria-hidden />} data-companion-duty-thinking>
                {companion.name} reads your sentence and proposes a name, a time, sources and an outcome. You can change each of them.
              </Notice>
            )}
          </div>
        ) : (
          draft && (
            <div className="flex flex-col gap-3" data-companion-duty-form={editing ? 'edit' : 'new'}>
              {editing ? (
                <>
                  <div className="flex items-center gap-3" data-companion-duty-field="name">
                    <input value={draft.name} maxLength={60} aria-label="Name" onChange={(e) => set({ name: e.target.value })} className={`${FIELD} h-7 min-w-0 flex-1 px-2.5 text-ui font-semibold`} data-companion-duty-name />
                    <span className="flex items-center gap-2 text-meta text-muted">
                      On
                      <Switch checked={draft.on} label="On" onChange={(on) => set({ on })} />
                    </span>
                  </div>
                  <Field label="What to do" hook="sentence" lit={lit === 'sentence'}>
                    <SentenceField companion={companion} value={draft.sentence} onChange={(text, found) => set({ sentence: text, sources: [...new Set([...draft.sources, ...found])] })} />
                    <p className="text-meta text-muted">Plain words. Type / for a skill, @ for an MCP server.</p>
                  </Field>
                </>
              ) : (
                <>
                  <p className="flex items-start gap-2 text-body text-text" data-companion-duty-sentence>
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">“{draft.sentence}”</span>
                    <Button variant="quiet" size="sm" icon={<Pencil size={12} aria-hidden />} disabled={trying || saving} onClick={back} data-companion-duty-edit-sentence>
                      Edit
                    </Button>
                  </p>
                  {duplicate && <Notice data-companion-duty-duplicate>You already have “{duplicate}”. Change that one, or save this as a new one.</Notice>}
                  <Field label="Name" hook="name">
                    <input value={draft.name} maxLength={60} aria-label="Name" onChange={(e) => set({ name: e.target.value })} className={`${FIELD} h-7 w-full max-w-72 px-2.5 text-ui`} data-companion-duty-name />
                    {why.name && <Reason>{why.name}</Reason>}
                  </Field>
                </>
              )}
          <Field label="When" hook="when" lit={lit === 'when'}>
            <WhenField companion={companion} value={draft.when} onChange={(when) => set({ when })} />
            {why.when && <Reason>{why.when}</Reason>}
          </Field>
          <Field label="Sources" hook="sources" lit={lit === 'sources'}>
            <div className="flex flex-wrap items-center gap-1.5" data-companion-duty-sources={draft.sources.length}>
              {sources.map((s) => (
                <DutyChip key={s.id} mono warn={needsAttention(s.status)} onRemove={() => set({ sources: draft.sources.filter((x) => x !== s.id) })} label={s.name}>
                  {s.name}
                </DutyChip>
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
            {why.sources && <Reason>{why.sources}</Reason>}
            {!sources.length && <p className="text-meta text-muted">No sources: it uses its notes and its projects only.</p>}
          </Field>
          <Field label="Outcome" hook="outcome" lit={lit === 'outcome'}>
            <SegmentedControl<DutyOutcome> mode="radio" size="sm" label="Outcome" segments={OUTCOMES} value={draft.outcome} onChange={(outcome) => set({ outcome })} className="self-start" />
            {why.outcome && <Reason>{why.outcome}</Reason>}
            <p className="text-meta text-muted">Mails and messages to other people are always drafts.</p>
            {conflict && <ConflictHint companion={companion} source={conflict} onTell={() => set({ outcome: 'tell' })} />}
          </Field>
          {editing && history.length > 0 && (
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
            </div>
          )
        )}
        <div ref={result} className="flex flex-col gap-3 not-empty:pt-3" aria-live="polite">
          {step === 'form' && trying && (
            <Notice icon={<LoaderCircle size={13} className="animate-spin motion-reduce:animate-none" aria-hidden />} data-companion-duty-trying>
              {companion.name} runs it once, to show what you would get. This can take a few minutes. Nothing is saved.
            </Notice>
          )}
          {step === 'form' && !trying && lastTry && <TryBox run={lastTry} />}
          {error && (
            <p role="alert" className="text-ui text-error" data-companion-duty-error>
              {error}
            </p>
          )}
        </div>
      </div>
      {picking && (
        <SkillPicker
          companion={companion}
          from={companion.sources.find((s) => s.id === picking) ?? null}
          onClose={() => setPicking(null)}
          onPick={(to) => {
            const from = companion.sources.find((s) => s.id === picking);
            setDraft((d) => d && (from ? swapSkill(d, { id: from.id, name: from.name }, to) : { ...d, sources: [...new Set([...d.sources, to.id])] }));
            setPicking(null);
          }}
        />
      )}
      {addingSource && <AddSourceDialog companion={companion} onClose={() => setAddingSource(false)} onAdded={(sourceId) => setDraft((d) => d && { ...d, sources: [...new Set([...d.sources, sourceId])] })} />}
      {deleting && <ConfirmDialog title={`Delete “${editing?.name}”?`} body="It stops running. Its runs go with it." confirmLabel="Delete" danger onConfirm={remove} onClose={() => setDeleting(false)} />}
      {leaving && <ConfirmDialog title={editing ? 'Discard your changes?' : 'Discard this duty?'} body={editing ? 'What you changed in this duty is not saved.' : 'It is not saved yet.'} confirmLabel="Discard" danger data={{ 'data-companion-duty-discard': true }} onConfirm={async () => onClose()} onClose={() => setLeaving(false)} />}
    </Dialog>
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
      <p className="text-meta text-faint">Not what you meant? Change the sentence or a field and try again.</p>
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
function SentenceField({ companion, value, onChange, label = 'What to do', placeholder, readOnly, rows = 2 }: { companion: NamedCompanion; value: string; onChange(next: string, foundSources: string[]): void; label?: string; placeholder?: string; readOnly?: boolean; rows?: number }) {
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
          rows={rows}
          maxLength={500}
          readOnly={readOnly}
          aria-label={label}
          placeholder={placeholder}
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

/** The proposal from a chat card (Review and save): the same dialog, at its fields. */
export function DutyProposalDialog({ companion, proposal, onClose, onSaved }: { companion: NamedCompanion; proposal: DutyProposal; onClose(): void; onSaved(): void }) {
  return <DutyDialog companion={companion} start={{ kind: 'proposal', proposal }} onClose={onClose} onSaved={onSaved} />;
}
