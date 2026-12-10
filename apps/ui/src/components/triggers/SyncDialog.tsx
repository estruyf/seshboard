import { Loader2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Trigger } from '@seshboard/protocol/client';
import { basename } from '../../lib/format.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { closeSync, nextSync, useTriggersCopy } from '../../state/triggersCopyStore.ts';
import { aiTakenLine, applyPicks, buildSync, checkAgainstTarget, copiedFromOf, fieldsOf, originOf, repoProblem, syncPicks, syncPlan, takeFields, takenFromAi, targetWarning, toSave, type FieldKey } from '../../state/triggersDuplicate.ts';
import { putBack } from '../../state/triggersHistoryStore.ts';
import { saveTrigger, useTriggers } from '../../state/triggersStore.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Notice } from '../ui/Notice.tsx';
import { CheckRows, useDescribeContext, useTargetInfo, useTargetPipelines } from './CopyParts.tsx';
import { ChangeRow, FitButton, FitPickers, useFitChoice, useFitRun } from './FitWithAi.tsx';

const projectName = (root: string) => useProjects.getState().projects.get(root)?.name ?? basename(root);

/**
 * Sync from… and Sync copies, mounted once in the main window: the copy on screen is the first of the queue. A copy that
 * is gone, or whose original is, is passed over.
 */
export function SyncDialogHost() {
  const ids = useTriggersCopy((s) => s.sync);
  const all = useTriggers((s) => s.triggers);
  const copy = ids ? all.find((t) => t.id === ids[0]) : undefined;
  const origin = copy ? originOf(copy, all) : null;
  const usable = copy && origin?.state === 'live';
  useEffect(() => {
    if (ids && !usable) nextSync();
  }, [ids, usable]);
  if (!ids || !copy || origin?.state !== 'live') return null;
  return <SyncDialog key={copy.id} copy={copy} original={origin.original} more={ids.length - 1} />;
}

/**
 * A copy against its original: a diff per field with a checkbox (the ones that are the copy's own, such as its name,
 * priority and limits, and anything Fit with AI wrote, start unticked), the project's missing labels, workflows and
 * pipelines marked, and Fit with AI if you ask. Saving takes the ticked fields and says the copy is in step with the
 * original from now. It never changes the copy's switch: a paused copy is resumed with Resume, which asks.
 */
function SyncDialog({ copy, original, more }: { copy: Trigger; original: Trigger; more: number }) {
  const root = copy.projectRoot;
  const name = projectName(root);
  const { loading, info } = useTargetInfo(root);
  const pipelines = useTargetPipelines(root);
  const describe = useDescribeContext();
  const choice = useFitChoice();
  const fit = useFitRun(choice);
  const checks = useMemo(() => (loading ? [] : checkAgainstTarget(original, info, name, pipelines)), [loading, original, info, name, pipelines]);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  // The picks made after Fit with AI ran: only those win over its answer. One made before is what it was sent.
  const [afterFit, setAfterFit] = useState<Record<string, string>>({});
  const [ticks, setTicks] = useState<Partial<Record<FieldKey, boolean>>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picks = useMemo(() => ({ ...syncPicks(checks, copy, original), ...chosen }), [checks, copy, original, chosen]);
  const proposal = fit.run.status === 'done' ? (fit.run.answer?.proposal ?? null) : null;
  const { incoming, changes } = useMemo(() => syncPlan(copy, original, { checks, picks, afterFit, proposal, ticks }, describe), [copy, original, checks, picks, afterFit, proposal, ticks, describe]);
  const ticked = changes.filter((c) => c.ticked);
  const problem = repoProblem(info);
  const fitting = fit.run.status === 'running';
  // What Fit with AI wrote is not what anyone read before: taking any of it, the copy waits for you again. So does one
  // whose project has a problem.
  const aiTaken = aiTakenLine(takenFromAi(changes));
  const warning = targetWarning(takeFields(fieldsOf(copy), incoming, ticked.map((c) => c.key)).source, info);

  const save = async () => {
    if (saving || loading || fitting) return;
    setSaving(true);
    setError(null);
    try {
      // The original and the copy as they are at the moment of Save, so the hash the copy keeps is of what it was synced from.
      const { triggers } = useTriggers.getState();
      const liveOriginal = triggers.find((t) => t.id === original.id) ?? original;
      const liveCopy = triggers.find((t) => t.id === copy.id) ?? copy;
      const plan = syncPlan(liveCopy, liveOriginal, { checks, picks, afterFit, proposal, ticks }, describe);
      const keys = plan.changes.filter((c) => c.ticked).map((c) => c.key);
      const pause = takenFromAi(plan.changes).length > 0 || problem !== null;
      const saved = await saveTrigger(buildSync(liveCopy, liveOriginal, plan.incoming, keys, Date.now(), { pause }));
      toast(`${keys.length > 0 ? `Synced ${copy.name} from ${original.name}` : `${copy.name} is marked as synced`}${pause ? '. It is paused: check it, then resume.' : ''}`, { tone: 'ok', undo: () => putBack(liveCopy, saved, { copyLink: true }), data: { 'data-trigger-synced-toast': true } });
      nextSync();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  const runFit = () => {
    setTicks({});
    // What is picked now is what Fit is sent: from here on, only picks made after it ran win over its answer.
    setAfterFit({});
    void fit.start(toSave(applyPicks(fieldsOf(original), checks, picks), root, copiedFromOf(original, Date.now())), root);
  };

  return (
    <Dialog
      title={`Sync from ${original.name}`}
      subtitle={`${copy.name} is in ${name}. The original is in ${projectName(original.projectRoot)}.${more > 0 ? ` ${more} more after this one.` : ''}`}
      width="lg"
      // While it saves, Escape, Cancel and a click outside do nothing, so a failure is never lost with the dialog.
      onClose={saving ? () => {} : closeSync}
      dismissable={!saving}
      onSubmit={() => void save()}
      footer={
        <>
          <Button kbd="Esc" onClick={closeSync} disabled={saving} data-sync-cancel>
            Cancel
          </Button>
          {more > 0 && (
            <Button onClick={nextSync} disabled={saving} data-sync-skip>
              Skip
            </Button>
          )}
          <Button variant="primary" kbd="⌘↵" icon={saving ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden /> : undefined} disabled={loading || saving || fitting} aria-busy={saving || undefined} onClick={() => void save()} data-sync-save>
            {saving ? 'Saving…' : ticked.length > 0 ? `Sync ${ticked.length} ${ticked.length === 1 ? 'field' : 'fields'}` : 'Mark as synced'}
          </Button>
        </>
      }
      data-sync-dialog
    >
      <div className="grid gap-4">
        {loading && <p className="text-meta text-muted">Reading {name}…</p>}
        {!loading && problem && (
          <Notice tone="caution" data-sync-problem>
            {problem.replace(/\.$/, '')}. The copy is paused until it is fixed.
          </Notice>
        )}
        {warning && (
          <Notice tone="caution" data-sync-shared-warning>
            {warning}
          </Notice>
        )}
        {aiTaken && (
          <Notice tone="caution" data-sync-ai-prompt>
            {aiTaken}
          </Notice>
        )}
        {error && <Notice tone="error">Couldn't save it: {error}</Notice>}
        <CheckRows
          checks={checks}
          picks={picks}
          onPick={(id, value) => {
            setChosen((c) => ({ ...c, [id]: value }));
            if (fit.run.status !== 'idle') setAfterFit((c) => ({ ...c, [id]: value }));
          }}
          hook={root}
        />

        <section className="grid gap-2" aria-label="Fit with AI">
          <div className="grid gap-0.5">
            <span className="text-ui font-medium text-text">Fit with AI</span>
            <span className="text-meta text-muted">Optional, and it costs a little. A short helper rewrites the original for {name}. You tick what to take.</span>
          </div>
          {choice.profiles && choice.profiles.every((p) => p.unavailable) && <span className="text-meta text-muted">Fit with AI needs a Claude Code or Copilot profile.</span>}
          {choice.failed && <span className="text-meta text-muted">Couldn't read the profiles it can run on.</span>}
          <FitPickers choice={choice} disabled={fit.run.status === 'running'} />
          <FitButton run={fit.run} noProfile={!choice.selection.profile} loadingProfiles={!choice.profiles && !choice.failed} onRun={runFit} hook={root} />
        </section>

        {loading ? null : changes.length === 0 ? (
          <Notice tone="success" data-sync-same>
            {copy.name} already matches {original.name}. Mark it as synced to clear "behind".
          </Notice>
        ) : (
          <ul className="grid gap-1" aria-label="What differs from the original" data-sync-changes>
            {changes.map((c) => (
              <ChangeRow key={c.key} change={c} ticked={c.ticked} onToggle={(on) => setTicks((t) => ({ ...t, [c.key]: on }))} ai={c.fromAi} hook={root} />
            ))}
          </ul>
        )}
        {!loading && changes.length > 0 && <p className="text-meta text-muted">Its own name, priority, choice after a pause, limits and state labels stay unless you tick them, and so does what Fit with AI wrote. Its switch always stays.</p>}
      </div>
    </Dialog>
  );
}
