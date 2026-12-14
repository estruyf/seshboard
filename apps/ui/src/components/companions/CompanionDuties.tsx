import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Pencil, Play, Plus, X } from 'lucide-react';
import { briefDays, briefRule, DUTY_EVENTS, dutyTokensSince, matchSources, needsAttention, OUTCOME_WORD, outcomeConflict, sentenceRefs, tokenWords, whenLine, whenWords, type CompanionDuty, type DutyOutcome, type DutyProposal, type DutyRun, type DutyView, type DutyWhen, type NamedCompanion, type ProposalSource, type SourceOption, type SourceView } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { Select } from '../ui/Select.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { SELECT_FIELD } from './CompanionLookFields.tsx';
import { AddSourceDialog } from './CompanionSources.tsx';
import { SuggestionList, useSuggestions } from './SuggestionList.tsx';
import { NumberField } from './CompanionWorkSettings.tsx';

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

/** A duty as the form edits it. */
interface DutyDraft {
  id?: string;
  name: string;
  sentence: string;
  when: DutyWhen;
  sources: string[];
  outcome: DutyOutcome;
  on: boolean;
}

/** The companion's sources as the sentence and the proposal see them. */
const proposalSources = (sources: readonly SourceView[]): ProposalSource[] => sources.map((s) => ({ id: s.id, name: s.name, level: s.level, on: s.on }));

/**
 * Duties (#424, boards 11, 13, 14): standing orders in your own words, as collapsed cards (a click opens the form), +
 * Add duty with its box and examples, and the empty state. Greyed out under On demand by its section.
 */
export function DutiesSection({ companion }: { companion: NamedCompanion }) {
  const [adding, setAdding] = useState<string | null>(null);
  const [proposal, setProposal] = useState<DutyProposal | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const duties = companion.duties;
  return (
    <div className="flex flex-col gap-3" data-companion-duties={duties.length}>
      <p className="text-meta text-muted">Standing orders in your own words. They run on top of the brief and events.</p>
      {duties.length === 0 && adding === null && !proposal && <EmptyDuties companion={companion} onAdd={(sentence) => setAdding(sentence)} />}
      {duties.length > 0 && (
        <ul role="list" className="flex flex-col gap-2">
          {duties.map((duty) => (
            <li key={duty.id}>{open === duty.id ? <DutyForm companion={companion} mode="edit" initial={duty} runs={duty.runs} onDone={() => setOpen(null)} /> : <DutyCard companion={companion} duty={duty} onOpen={() => setOpen(duty.id)} />}</li>
          ))}
        </ul>
      )}
      {adding !== null && !proposal && <AddDutyBox companion={companion} initial={adding} onCancel={() => setAdding(null)} onProposal={(p) => (setProposal(p), setAdding(null))} />}
      {proposal && <DutyForm companion={companion} mode="new" initial={{ ...proposal, on: true }} reasons={proposal.reasons} onDone={() => setProposal(null)} />}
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

/** A duty, collapsed (board 11): its name and sentence, its chips, its status line and switch, and a source problem. */
function DutyCard({ companion, duty, onOpen }: { companion: NamedCompanion; duty: DutyView; onOpen(): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const sources = duty.sources.map((id) => companion.sources.find((s) => s.id === id)).filter((s): s is SourceView => !!s);
  const problem = sources.find((s) => needsAttention(s.status));
  return (
    <div className={`flex flex-col gap-1.5 rounded-xl bg-text/5 p-3 ${duty.on ? '' : 'opacity-70'}`} data-companion-duty={duty.name} data-companion-duty-id={duty.id}>
      <div className="flex items-start gap-3">
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left" data-companion-duty-open>
          <span className="block text-ui font-semibold text-text">{duty.name}</span>
          <span className="block text-meta text-muted [overflow-wrap:anywhere]">{duty.sentence}</span>
        </button>
        <Switch checked={duty.on} label={`${duty.name} on`} onChange={(on) => void client?.call('companions.setDutyOn', { id: companion.id, dutyId: duty.id, on }).catch((e: Error) => toast(`Could not change the duty: ${e.message}`))} dataAttrs={{ 'data-companion-duty-switch': duty.on ? 'on' : 'off' }} />
      </div>
      <DutyChips companion={companion} when={duty.when} sources={sources} outcome={duty.outcome} />
      <p className="text-meta text-faint" data-companion-duty-status>
        {duty.status}
      </p>
      {problem && (
        <p className="flex items-center gap-1.5 text-meta text-warn" data-companion-duty-problem>
          <AlertTriangle size={12} aria-hidden />
          {problem.name} {problem.status.state === 'signed-out' ? 'signed out' : problem.status.word.toLowerCase()}
          {problem.status.state === 'signed-out' && problem.kind === 'mcp' && (
            <a href="https://claude.ai/settings/connectors" target="_blank" rel="noreferrer" className="text-link hover:underline">
              · Connect in claude.ai
            </a>
          )}
        </p>
      )}
    </div>
  );
}

/** When, then Sources, then → Outcome, as chips. */
function DutyChips({ companion, when, sources, outcome }: { companion: NamedCompanion; when: DutyWhen; sources: readonly SourceView[]; outcome: DutyOutcome }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-companion-duty-chips>
      <Chip>{whenLine(when, companion.work.brief)}</Chip>
      {sources.map((s) => (
        <Chip key={s.id} mono>
          {s.name}
        </Chip>
      ))}
      <Chip>→ {OUTCOME_WORD[outcome]}</Chip>
    </div>
  );
}

function Chip({ children, mono, onRemove, label }: { children: ReactNode; mono?: boolean; onRemove?(): void; label?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full bg-text/8 px-2 py-0.5 text-meta text-text ${mono ? 'font-mono' : ''}`}>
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

/** One field of the form: its label, then the control and its note. */
function Field({ label, children, hook }: { label: string; children: ReactNode; hook: string }) {
  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] items-start gap-x-3 gap-y-1 @max-[560px]:grid-cols-1" {...{ [`data-companion-duty-field`]: hook }}>
      <span className="pt-1 text-ui text-text">{label}</span>
      <div className="flex min-w-0 flex-col gap-1">{children}</div>
    </div>
  );
}

/**
 * The duty form (boards 13 and 17): new (your sentence on top with Edit, the proposed fields with why each was picked)
 * or edit (the name with its switch, What to do, Last runs, Delete). Try it now shows what you'd get in a dashed box;
 * after a try, Save is the main button. Only Save makes it live.
 */
export function DutyForm({ companion, mode, initial, reasons, runs = [], onDone, onSaved }: { companion: NamedCompanion; mode: 'new' | 'edit'; initial: DutyDraft & Partial<Pick<CompanionDuty, 'runs'>>; reasons?: DutyProposal['reasons']; runs?: readonly DutyRun[]; onDone(): void; onSaved?(): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [draft, setDraft] = useState<DutyDraft>({ id: initial.id, name: initial.name, sentence: initial.sentence, when: initial.when, sources: initial.sources, outcome: initial.outcome, on: initial.on });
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
  const input = () => ({ ...(draft.id ? { id: draft.id } : {}), name: draft.name.trim() || 'New duty', sentence: draft.sentence.trim(), when: draft.when, sources: draft.sources, outcome: draft.outcome, on: draft.on });
  const tryIt = async () => {
    if (!client || trying || !draft.sentence.trim()) return;
    setTrying(true);
    setError(null);
    try {
      const { run } = await client.call('companions.runDuty', { id: companion.id, duty: input(), kind: 'try' });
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
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3" data-companion-duty-form={mode}>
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
          <input value={draft.name} maxLength={60} aria-label="Name" onChange={(e) => set({ name: e.target.value })} className={`${FIELD} h-7 min-w-0 flex-1 px-2.5 text-ui font-semibold`} data-companion-duty-name />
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
        <Field label="What to do" hook="sentence">
          <SentenceField companion={companion} value={draft.sentence} onChange={(sentence, found) => set({ sentence, sources: [...new Set([...draft.sources, ...found])] })} />
          <p className="text-meta text-muted">Plain words. Type / for a skill, @ for an MCP server.</p>
        </Field>
      )}
      <Field label="When" hook="when">
        <WhenField companion={companion} value={draft.when} onChange={(when) => set({ when })} />
        {reasons && <Reason>{reasons.when}</Reason>}
      </Field>
      <Field label="Sources" hook="sources">
        <div className="flex flex-wrap items-center gap-1.5" data-companion-duty-sources={draft.sources.length}>
          {sources.map((s) => (
            <Chip key={s.id} mono onRemove={() => set({ sources: draft.sources.filter((x) => x !== s.id) })} label={s.name}>
              {s.name}
            </Chip>
          ))}
          <Button variant="quiet" size="sm" icon={<Plus size={12} aria-hidden />} onClick={() => setAddingSource(true)} data-companion-duty-source-add>
            add
          </Button>
        </div>
        {reasons && <Reason>{reasons.sources}</Reason>}
        {!sources.length && <p className="text-meta text-muted">No sources: it uses its notes and its projects only.</p>}
      </Field>
      <Field label="Outcome" hook="outcome">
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
      {addingSource && <AddSourceDialog companion={companion} onClose={() => setAddingSource(false)} onAdded={(sourceId) => set({ sources: [...new Set([...draft.sources, sourceId])] })} />}
      {deleting && <ConfirmDialog title={`Delete “${draft.name}”?`} body="It stops running. Its runs go with it." confirmLabel="Delete" danger onConfirm={remove} onClose={() => setDeleting(false)} />}
    </div>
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
      {value.kind === 'brief' && <span className="text-meta text-muted">{whenLine(value, companion.work.brief)}</span>}
    </div>
  );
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
        <DutyForm companion={companion} mode="new" initial={{ ...proposal, on: true }} reasons={proposal.reasons} onDone={onClose} onSaved={onSaved} />
      </div>
    </Dialog>
  );
}

