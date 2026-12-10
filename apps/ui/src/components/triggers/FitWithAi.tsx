import { Loader2, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { modelLabel } from '../../lib/autoModel.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { fitTrigger, loadFitProfiles, useTriggersCopy, type FitAnswer } from '../../state/triggersCopyStore.ts';
import { fitSelection, promptDiffRows, tokensLine, type FieldChange, type FitOverride } from '../../state/triggersDuplicate.ts';
import { useTriggers } from '../../state/triggersStore.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Notice } from '../ui/Notice.tsx';
import { Select } from '../ui/Select.tsx';
import { BUILTIN_PROFILE_ID, type TriggerSave } from '@seshboard/protocol/client';

/**
 * The profile and model Fit with AI runs on: Triggers settings' choice, changed for this dialog only. Profiles come
 * from the engine (the ones whose provider can answer one question without a session).
 */
export function useFitChoice() {
  const profiles = useTriggersCopy((s) => s.fitProfiles);
  const saved = useTriggers((s) => s.settings.fitWithAi);
  const [override, setOverride] = useState<FitOverride>({});
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    loadFitProfiles().catch(() => setFailed(true));
  }, []);
  const selection = fitSelection(profiles ?? [], saved, override, BUILTIN_PROFILE_ID);
  return { profiles, failed, selection, setOverride: (patch: FitOverride) => setOverride((o) => ({ ...o, ...patch })) };
}
export type FitChoice = ReturnType<typeof useFitChoice>;

/** The two pickers, side by side; they wrap in a narrow dialog. */
export function FitPickers({ choice, disabled }: { choice: FitChoice; disabled?: boolean }) {
  const models = useHosts((s) => s.models);
  const { profiles, selection } = choice;
  const { profile, model } = selection;
  if (!profile) return null;
  const options = [...new Set([...(profile.defaultModel ? [] : ['']), ...profile.models])];
  const current = model ?? '';
  if (current && !options.includes(current)) options.push(current);
  const label = (m: string) => (m ? modelLabel(models, m) : 'Default model');
  return (
    <div className="flex flex-wrap items-center gap-2">
      {profiles && profiles.length > 1 && (
        <Select<string>
          label="Profile for Fit with AI"
          className={`${FIELD} h-7 px-2 text-ui`}
          value={profile.profileId}
          disabled={disabled}
          onChange={(profileId) => choice.setOverride({ profileId, model: undefined })}
          options={profiles.map((p) => ({ value: p.profileId, label: p.name, ...(p.unavailable ? { disabled: true, hint: p.unavailable } : {}) }))}
          dataAttrs={{ 'data-fit-profile': true }}
        />
      )}
      <Select<string>
        label="Model for Fit with AI"
        className={`${FIELD} h-7 px-2 text-ui`}
        value={current}
        disabled={disabled}
        onChange={(m) => choice.setOverride({ model: m || null })}
        options={options.map((m) => ({ value: m, label: label(m) }))}
        dataAttrs={{ 'data-fit-model': true }}
      />
    </div>
  );
}

/** What one run of Fit with AI is doing. */
export interface FitRun {
  status: 'idle' | 'running' | 'done' | 'error';
  answer: FitAnswer | null;
  error: string | null;
}
const IDLE: FitRun = { status: 'idle', answer: null, error: null };

/** One run of Fit with AI for one target: the call, its state, and a way to forget the answer. */
export function useFitRun(choice: FitChoice) {
  const [run, setRun] = useState<FitRun>(IDLE);
  const start = async (trigger: TriggerSave, targetRoot: string) => {
    if (run.status === 'running') return;
    setRun({ status: 'running', answer: null, error: null });
    try {
      setRun({ status: 'done', answer: await fitTrigger(trigger, targetRoot, choice.selection.explicit), error: null });
    } catch (error) {
      setRun({ status: 'error', answer: null, error: error instanceof Error ? error.message : String(error) });
    }
  };
  return { run, start, reset: () => setRun(IDLE) };
}

/**
 * The button that runs Fit with AI, and what came back: its notes and the tokens it used. It says it costs a little,
 * shows it works at once, and ignores a second click while it does. The diff is the caller's, since it differs between
 * a duplicate and a sync.
 */
export function FitButton({ run, noProfile, loadingProfiles = false, onRun, hook }: { run: FitRun; noProfile: boolean; loadingProfiles?: boolean; onRun(): void; hook: string }) {
  const running = run.status === 'running';
  return (
    <div className="grid gap-2" data-fit-with-ai={hook} data-fit-status={run.status}>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="md"
          // It can take up to a minute: a spinner while it runs.
          icon={running ? <Loader2 size={13} aria-hidden className="animate-spin motion-reduce:animate-none" /> : <Sparkles size={13} aria-hidden />}
          disabled={noProfile || running}
          aria-busy={running || undefined}
          onClick={onRun}
          data-tooltip={loadingProfiles ? 'Loading…' : noProfile ? 'Fit with AI needs a Claude Code or Copilot profile' : 'Costs a little: a short helper reads the project'}
          data-fit-run
        >
          {running ? 'Fitting…' : run.status === 'done' ? 'Fit again' : 'Fit with AI'}
        </Button>
        {run.status === 'done' && run.answer && (
          <span className="text-meta text-muted" data-fit-tokens>
            {tokensLine(run.answer.inputTokens, run.answer.outputTokens)}
          </span>
        )}
      </div>
      {run.status === 'error' && (
        <Notice tone="error" data-fit-error>
          Fit with AI didn't work: {run.error}
        </Notice>
      )}
      {run.status === 'done' && run.answer && run.answer.notes.length > 0 && (
        <Notice tone={run.answer.notes.some((n) => /prompt/i.test(n)) ? 'caution' : 'neutral'} data-fit-notes>
          <ul className="grid gap-0.5">
            {run.answer.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </Notice>
      )}
      {run.status === 'done' && run.answer && Object.keys(run.answer.proposal).length === 0 && <p className="text-meta text-muted">It found nothing to change.</p>}
    </div>
  );
}

/** A prompt change, sentence by sentence: added text in the added tint with a plus, removed text in the removed tint with a minus. */
function PromptDiff({ before, after }: { before: string; after: string }) {
  const rows = useMemo(() => promptDiffRows(before, after), [before, after]);
  return (
    <div role="group" aria-label="Prompt changes" tabIndex={0} className="max-h-48 overflow-auto rounded-md bg-text/6 py-1 text-ui select-text" data-change-prompt-diff>
      {rows.map((row, i) =>
        row.kind === 'note' ? (
          <div key={i} className="px-3 text-faint italic">
            {row.text}
          </div>
        ) : (
          <div key={i} className={`flex ${row.kind === 'add' ? 'bg-diff-added text-text' : row.kind === 'del' ? 'bg-diff-removed text-text/80' : 'text-muted'}`} data-diff-kind={row.kind}>
            <span aria-hidden className={`w-6 shrink-0 text-center select-none ${row.kind === 'add' ? 'text-ok' : row.kind === 'del' ? 'text-error' : 'text-faint'}`}>
              {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}
            </span>
            <span className="min-w-0 pr-3 break-words whitespace-pre-wrap">
              {row.kind !== 'same' && <span className="sr-only">{row.kind === 'add' ? 'Added: ' : 'Removed: '}</span>}
              {row.text || ' '}
            </span>
          </div>
        ),
      )}
    </div>
  );
}

/**
 * One field that differs: a checkbox named by the field, and beside it (not inside the button, so it can be selected and
 * scrolled by keyboard) what it is now and what it would become. A prompt shows as a sentence by sentence diff, other
 * values as the old on the removed tint and the new on the added. `ai` marks a change Fit with AI proposed.
 */
export function ChangeRow({ change, ticked, onToggle, ai = false, hook }: { change: FieldChange; ticked: boolean; onToggle(on: boolean): void; ai?: boolean; hook: string }) {
  return (
    <li className="rounded-md px-1 py-1.5 hover:bg-border/45" data-change={change.key} data-change-ticked={ticked} data-change-ai={ai || undefined} data-change-hook={hook}>
      <Checkbox checked={ticked} onChange={onToggle} className="w-full">
        <span className="flex items-center gap-2 text-ui font-medium text-text">
          {change.label}
          {ai && <span className="text-meta font-normal text-accent-ink">Fit with AI</span>}
        </span>
      </Checkbox>
      <ChangeDiff change={change} className="pt-1 pl-[22px]" />
    </li>
  );
}

/**
 * What one field is now and what it would become, as a read-only block: a prompt as a sentence by sentence diff, other
 * values as the old on the removed tint and the new on the added. `words` are what a screen reader hears before each
 * (the History dialog says "Restored" for the new one).
 */
export function ChangeDiff({ change, className = '', words = { now: 'Now: ', next: 'New: ' } }: { change: FieldChange; className?: string; words?: { now: string; next: string } }) {
  const box = 'block min-w-0 rounded-md px-2 py-1 text-ui whitespace-pre-wrap break-words select-text';
  return (
    <div className={`grid gap-1 ${className}`} role="group" aria-label={`${change.label}: what changes`}>
      {change.long ? (
        <PromptDiff before={change.current} after={change.incoming} />
      ) : (
        <>
          <span className={`${box} bg-diff-removed text-text/80`} data-change-current>
            <span className="sr-only">{words.now}</span>
            {change.current}
          </span>
          <span className={`${box} bg-diff-added text-text`} data-change-incoming>
            <span className="sr-only">{words.next}</span>
            {change.incoming}
          </span>
        </>
      )}
    </div>
  );
}
