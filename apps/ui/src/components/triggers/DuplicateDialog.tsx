import { Loader2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { triggerProblem, type ProjectInfo, type Trigger, type TriggerSave } from '@seshboard/protocol/client';
import { useProjects } from '../../state/projectsStore.ts';
import { closeDuplicate, saveDuplicates, useTriggersCopy } from '../../state/triggersCopyStore.ts';
import {
  buildDuplicate,
  checkAgainstTarget,
  copiesOf,
  diffFields,
  fittedFields,
  initialPicks,
  isTicked,
  copiedFromOf,
  repoProblem,
  sameRepoWarning,
  targetWarning,
  toSave,
  willDo,
  type FieldKey,
} from '../../state/triggersDuplicate.ts';
import { useTriggers } from '../../state/triggersStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Notice } from '../ui/Notice.tsx';
import { CheckRows, useDescribeContext, useTargetInfo, useTargetPipelines } from './CopyParts.tsx';
import { ChangeRow, FitButton, FitPickers, useFitChoice, useFitRun, type FitChoice } from './FitWithAi.tsx';

/** What one target would save, and what stops it. `build` takes the time, so the date a copy was made is the moment of Save. */
interface TargetPlan {
  blocked: string | null;
  build(now: number): ReturnType<typeof buildDuplicate>;
}

/** Duplicate to…, mounted once in the main window. It works on the trigger as it is now, not as it was when the menu opened. */
export function DuplicateDialogHost() {
  const snapshot = useTriggersCopy((s) => s.duplicate);
  const live = useTriggers((s) => (snapshot ? s.triggers.find((t) => t.id === snapshot.id) : undefined));
  const loaded = useTriggers((s) => s.loaded);
  // Deleted (in another window) while the dialog is open: there is nothing left to copy.
  useEffect(() => {
    if (snapshot && loaded && !live) closeDuplicate();
  }, [snapshot, loaded, live]);
  const trigger = live ?? snapshot;
  return trigger ? <DuplicateDialog key={trigger.id} trigger={trigger} /> : null;
}

/** The original as the store has it now (at the moment of Save), else the one the dialog shows. */
const latestOf = (original: Trigger): Trigger => useTriggers.getState().triggers.find((t) => t.id === original.id) ?? original;

/** Projects that may get a copy: the folders that exist, the trigger's own project left out, added ones first. */
const targetsFor = (listed: readonly ProjectInfo[], from: string): ProjectInfo[] =>
  listed
    .filter((p) => p.exists && p.root !== from)
    .sort((a, b) => Number(b.added) - Number(a.added) || (a.order ?? 1e9) - (b.order ?? 1e9) || a.name.localeCompare(b.name));

const SEARCH_FROM = 8;

/**
 * Pick one or more projects. Each gets a copy fitted without AI first (what doesn't exist there is marked, with a pick
 * from what does), and optionally Fit with AI, which shows a diff per field to tick before anything is saved (each
 * starts unticked: nobody has read it yet). Every copy is saved paused, and the dialog shows what it will start so
 * nothing that runs is hidden.
 */
function DuplicateDialog({ trigger }: { trigger: Trigger }) {
  const listed = useProjects((s) => s.listed);
  const all = useTriggers((s) => s.triggers);
  const choice = useFitChoice();
  // A project added in another window, or since the list was read, is there to pick.
  useEffect(() => {
    useProjects.getState().reload();
  }, []);
  const [selected, setSelected] = useState<string[]>([]);
  const [plans, setPlans] = useState<Record<string, TargetPlan>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const projects = useMemo(() => targetsFor(listed, trigger.projectRoot), [listed, trigger.projectRoot]);
  // The original's repository, to warn about a target that is a clone of the same one.
  const originRepo = useTargetInfo(trigger.projectRoot).info?.repo ?? null;
  // A ticked project that leaves the list (removed, or its folder is gone) is dropped, with what it would have saved.
  useEffect(() => {
    setSelected((s) => (s.every((root) => projects.some((p) => p.root === root)) ? s : s.filter((root) => projects.some((p) => p.root === root))));
  }, [projects]);
  const clearError = useCallback((root: string) => setErrors((e) => (root in e ? Object.fromEntries(Object.entries(e).filter(([r]) => r !== root)) : e)), []);
  const shown = projects.filter((p) => !query.trim() || `${p.name} ${p.root}`.toLowerCase().includes(query.trim().toLowerCase()));
  const hasCopy = (root: string) => copiesOf(trigger, all).copies.some((c) => c.projectRoot === root);
  const onPlan = useCallback((root: string, plan: TargetPlan | null) => {
    setPlans((current) => {
      if (plan === null ? !(root in current) : current[root] === plan) return current;
      const next = { ...current };
      if (plan === null) delete next[root];
      else next[root] = plan;
      return next;
    });
  }, []);
  const toggle = (root: string, on: boolean) => setSelected((s) => (on ? [...s, root] : s.filter((r) => r !== root)));
  const blocked = selected.map((root) => ({ root, reason: plans[root] ? plans[root].blocked : 'Reading the project…' })).find((b) => b.reason);
  const name = (root: string) => projects.find((p) => p.root === root)?.name ?? root;

  const save = async () => {
    if (saving || selected.length === 0 || blocked) return;
    setSaving(true);
    const now = Date.now();
    const items = selected.map((root) => ({ root, name: name(root), ...plans[root]!.build(now) }));
    const failed = await saveDuplicates(items, trigger.name);
    setSaving(false);
    if (failed.size === 0) closeDuplicate();
    else {
      setErrors(Object.fromEntries(failed));
      setSelected((s) => s.filter((r) => failed.has(r)));
    }
  };

  return (
    <Dialog
      title={`Duplicate ${trigger.name} to…`}
      subtitle="Pick the projects. Each copy is checked against its project first, and saved paused: check it, then resume."
      width="lg"
      // While it saves, Escape, Cancel and a click outside do nothing, so a failure is never lost with the dialog.
      onClose={saving ? () => {} : closeDuplicate}
      dismissable={!saving}
      onSubmit={() => void save()}
      footerStart={blocked ? <span className="text-meta text-muted">{name(blocked.root)}: {blocked.reason}</span> : undefined}
      footer={
        <>
          <Button kbd="Esc" onClick={closeDuplicate} disabled={saving} data-duplicate-cancel>
            Cancel
          </Button>
          <Button variant="primary" kbd="⌘↵" icon={saving ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden /> : undefined} disabled={selected.length === 0 || !!blocked || saving} aria-busy={saving || undefined} onClick={() => void save()} data-duplicate-save>
            {saving ? 'Saving…' : selected.length <= 1 ? 'Duplicate' : `Duplicate to ${selected.length} projects`}
          </Button>
        </>
      }
      data-duplicate-dialog
    >
      <div className="grid gap-4">
        <section className="grid gap-2" aria-label="Projects" data-duplicate-projects>
          {projects.length >= SEARCH_FROM && <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a project" aria-label="Find a project" className={`${FIELD} h-7 px-2.5 text-ui`} data-duplicate-search />}
          {projects.length === 0 && <Notice>There is no other project to copy it to. Add one first.</Notice>}
          <ul className="grid max-h-56 gap-0.5 overflow-auto" aria-label="Projects to duplicate to">
            {shown.map((p) => (
              <li key={p.root} data-duplicate-project={p.root}>
                <Checkbox checked={selected.includes(p.root)} onChange={(on) => toggle(p.root, on)} className="w-full items-center rounded-md px-1.5 py-1.5 hover:bg-border/45">
                  <span className="flex min-w-0 items-center gap-2">
                    <ProjectIcon project={p} root={p.root} size={16} />
                    <span className="truncate text-ui text-text">{p.name}</span>
                    {hasCopy(p.root) && <span className="shrink-0 text-meta text-muted">Already has a copy</span>}
                  </span>
                </Checkbox>
              </li>
            ))}
          </ul>
        </section>

        <FitIntro choice={choice} />

        {selected.map((root) => {
          const project = projects.find((p) => p.root === root);
          return project ? <DuplicateTarget key={root} original={trigger} project={project} originRepo={originRepo} choice={choice} onPlan={onPlan} onEdit={clearError} error={errors[root] ?? null} /> : null;
        })}
      </div>
    </Dialog>
  );
}

/** What Fit with AI is, what it costs, and the profile and model it runs on (for every project below). */
function FitIntro({ choice }: { choice: FitChoice }) {
  return (
    <section className="grid gap-2 rounded-lg bg-text/6 px-3 py-2.5" aria-label="Fit with AI" data-fit-intro>
      <div className="grid gap-0.5">
        <span className="text-ui font-medium text-text">Fit with AI</span>
        <span className="text-meta text-muted">Optional, and it costs a little. A short helper reads the project and rewrites the prompt, branch, workflows and labels for it. You see what it changes before anything is saved.</span>
      </div>
      {choice.profiles && choice.profiles.length === 0 && <span className="text-meta text-muted">Fit with AI needs a Claude Code profile.</span>}
      {choice.failed && <span className="text-meta text-muted">Couldn't read the profiles it can run on.</span>}
      <FitPickers choice={choice} />
    </section>
  );
}

/** One project's copy: what is missing there, Fit with AI and its diff. Reports what it would save to the dialog. */
function DuplicateTarget({
  original,
  project,
  originRepo,
  choice,
  onPlan,
  onEdit,
  error,
}: {
  original: Trigger;
  project: ProjectInfo;
  originRepo: string | null;
  choice: FitChoice;
  onPlan(root: string, plan: TargetPlan | null): void;
  /** A pick or a tick changed: an earlier "Couldn't save it" no longer says what Save would do. */
  onEdit(root: string): void;
  error: string | null;
}) {
  const { root, name } = project;
  const { loading, info } = useTargetInfo(root);
  const pipelines = useTargetPipelines(root);
  const describe = useDescribeContext();
  const checks = useMemo(() => (loading ? [] : checkAgainstTarget(original, info, name, pipelines)), [loading, original, info, name, pipelines]);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  // The picks made after Fit with AI ran: only those win over its answer. One made before is what it was sent.
  const [afterFit, setAfterFit] = useState<Record<string, string>>({});
  const picks = useMemo(() => ({ ...initialPicks(checks), ...chosen }), [checks, chosen]);
  const [ticks, setTicks] = useState<Partial<Record<FieldKey, boolean>>>({});
  const fit = useFitRun(choice);
  const proposal = fit.run.status === 'done' ? (fit.run.answer?.proposal ?? null) : null;
  // The picks, Fit with AI over them, and a pick you made winning over its rewrite.
  const { base, incoming, aiKeys } = useMemo(() => fittedFields(original, checks, picks, afterFit, proposal), [original, checks, picks, afterFit, proposal]);
  const changes = useMemo(() => diffFields(base, incoming, describe).filter((c) => aiKeys.includes(c.key)), [base, incoming, describe, aiKeys]);
  // Every change Fit with AI wrote starts unticked: nobody has read it yet.
  const accepted = useMemo(() => new Set(aiKeys.filter((k) => isTicked(k, true, ticks))), [aiKeys, ticks]);
  const problem = repoProblem(info);
  const fitting = fit.run.status === 'running';
  const built = useMemo(() => buildDuplicate(original, root, 0, { checks, picks, afterFit, proposal, accepted, info }), [original, root, checks, picks, afterFit, proposal, accepted, info]);
  const will = willDo(built.fields, describe.pipelineName);
  const warning = targetWarning(built.fields.source, info);
  const sameRepo = sameRepoWarning(built.fields.source, originRepo, info?.repo ?? null, name);

  const plan = useMemo<TargetPlan>(() => {
    // The original as it is at the moment of Save, so the hash a copy keeps is of what it was made from.
    const build = (now: number) => buildDuplicate(latestOf(original), root, now, { checks, picks, afterFit, proposal, accepted, info });
    const { fields } = built;
    const stop = loading ? 'Reading the project…' : fitting ? 'Fit with AI is running…' : triggerProblem({ name: fields.name, prompt: fields.prompt, source: fields.source, draft: { permissionMode: fields.draft.permissionMode }, start: fields.start });
    return { blocked: stop, build };
  }, [original, root, checks, picks, afterFit, proposal, accepted, info, loading, fitting, built]);
  const edited = () => onEdit(root);
  // Tell the dialog what this target would save, and take it back when the target goes.
  useEffect(() => {
    onPlan(root, plan);
  }, [plan, root, onPlan]);
  useEffect(() => () => onPlan(root, null), [root, onPlan]);

  const runFit = () => {
    const sent: TriggerSave = toSave(base, root, copiedFromOf(original, Date.now()));
    setTicks({});
    setAfterFit({});
    edited();
    void fit.start(sent, root);
  };

  return (
    <section className="grid gap-3 rounded-xl border border-edge bg-card p-4" aria-label={`Copy for ${name}`} data-duplicate-target={root} data-duplicate-target-ready={!loading || undefined}>
      <h3 className="flex items-center gap-2 text-body font-semibold text-text">
        <ProjectIcon project={project} root={root} size={16} />
        {name}
        {info?.repo && <span className="text-meta font-normal text-muted">{info.repo}</span>}
      </h3>
      {loading && <p className="text-meta text-muted">Reading {name}…</p>}
      {!loading && problem && (
        <Notice tone="caution" data-duplicate-problem>
          {problem.replace(/\.$/, '')}. Resume the copy only once that is fixed.
        </Notice>
      )}
      {warning && (
        <Notice tone="caution" data-duplicate-shared-warning>
          {warning}
        </Notice>
      )}
      {sameRepo && (
        <Notice tone="caution" data-duplicate-same-repo>
          {sameRepo}
        </Notice>
      )}
      {error && <Notice tone="error">Couldn't save it: {error}</Notice>}
      <CheckRows
        checks={checks}
        picks={picks}
        onPick={(id, value) => {
          setChosen((c) => ({ ...c, [id]: value }));
          if (fit.run.status !== 'idle') setAfterFit((c) => ({ ...c, [id]: value }));
          edited();
        }}
        hook={root}
      />
      {!loading && checks.length === 0 && !problem && <p className="text-meta text-muted">It fits as it is.</p>}
      <dl className="grid gap-1 rounded-md bg-text/6 px-3 py-2" aria-label={`What the copy in ${name} will do`} data-copy-will={root}>
        {will.map((row) => (
          <div key={row.key} className="flex flex-wrap gap-x-3 text-ui" data-copy-will-row={row.key}>
            <dt className="w-16 shrink-0 text-muted">{row.label}</dt>
            <dd className="min-w-0 flex-1 text-text">{row.value}</dd>
          </div>
        ))}
      </dl>
      <FitButton run={fit.run} noProfile={!choice.selection.profile} loadingProfiles={!choice.profiles && !choice.failed} onRun={runFit} hook={root} />
      {changes.length > 0 && (
        <ul className="grid gap-1" aria-label={`What Fit with AI changes for ${name}`} data-fit-changes={root}>
          {changes.map((c) => (
            <ChangeRow
              key={c.key}
              change={c}
              ticked={isTicked(c.key, true, ticks)}
              onToggle={(on) => {
                setTicks((t) => ({ ...t, [c.key]: on }));
                edited();
              }}
              ai
              hook={root}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
