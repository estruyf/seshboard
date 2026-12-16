import { AlertTriangle, Check } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { BUILT_IN_PIPELINES, type TriggerRepoInfo } from '@seshboard/protocol/client';
import { modelLabel } from '../../lib/autoModel.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { pipelinesFor } from '../../state/pipelines.ts';
import { usePipelines } from '../../state/pipelinesStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { readTarget } from '../../state/triggersCopyStore.ts';
import { needsLook, type DescribeContext, type FitCheck } from '../../state/triggersDuplicate.ts';
import { FIELD } from '../ui/fieldStyles.ts';
import { Select } from '../ui/Select.tsx';

/** The words for ids in a diff: account and model names, pipeline names. */
export function useDescribeContext(): DescribeContext {
  const profiles = useProfiles((s) => s.profiles);
  const defaultId = useProfiles((s) => s.defaultId);
  const models = useHosts((s) => s.models);
  const pipelines = usePipelines((s) => s.pipelines);
  return useMemo(
    () => ({
      profileName: (id) => profiles.find((p) => p.id === (id ?? defaultId))?.name ?? 'Default account',
      pipelineName: (id) => pipelines.find((p) => p.id === id)?.name ?? BUILT_IN_PIPELINES.find((p) => p.id === id)?.name ?? null,
      modelName: (model) => modelLabel(models, model),
      login: null,
    }),
    [profiles, defaultId, models, pipelines],
  );
}

/** The pipelines a project can run (its own and the shared ones, and the built-ins even while hidden), and a pipeline's name. */
export function useTargetPipelines(root: string) {
  const all = usePipelines((s) => s.pipelines);
  const describe = useDescribeContext();
  return useMemo(() => {
    const own = pipelinesFor(all, root);
    const target = [...own, ...BUILT_IN_PIPELINES.filter((b) => !own.some((p) => p.id === b.id))].map((p) => ({ id: p.id, name: p.name }));
    return { target, nameOf: describe.pipelineName };
  }, [all, root, describe]);
}

/** A project's repository, read when the dialog needs it: `info` is null while it loads and when it can't be read. */
export function useTargetInfo(root: string): { loading: boolean; info: TriggerRepoInfo | null } {
  const [state, setState] = useState<{ root: string; info: TriggerRepoInfo | null } | null>(null);
  useEffect(() => {
    let current = true;
    void readTarget(root).then((info) => current && setState({ root, info }));
    return () => {
      current = false;
    };
  }, [root]);
  const done = state?.root === root;
  return { loading: !done, info: done ? state.info : null };
}

/**
 * What the trigger uses that the project doesn't have: each as a line with a picker of what does exist there. Nothing
 * is changed until you pick; a pipeline that can't run starts a session (or the project's same-named pipeline).
 */
export function CheckRows({ checks, picks, onPick, hook }: { checks: readonly FitCheck[]; picks: Record<string, string>; onPick(id: string, value: string): void; hook: string }) {
  if (checks.length === 0) return null;
  return (
    <ul className="grid gap-2" aria-label="What is missing here" data-fit-checks={hook}>
      {checks.map((check) => {
        const value = picks[check.id] ?? check.initial;
        const keep = check.kind !== 'pipeline' ? [{ value: check.value, label: `Keep ${check.value}` }] : [];
        // A mark turns calm once you pick from what exists there. A pipeline Seshboard picked for you still needs a look.
        const resolved = !needsLook(check, picks);
        const picked = check.autoPicked && !resolved ? check.choices.find((c) => c.value === value)?.label : undefined;
        return (
          <li key={check.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md px-3 py-2 ${resolved ? 'bg-ok/10' : 'bg-caution/10'}`} data-fit-check={check.kind} data-fit-check-resolved={resolved || undefined}>
            {resolved ? <Check size={14} className="shrink-0 text-ok" aria-hidden /> : <AlertTriangle size={14} className="shrink-0 text-caution" aria-hidden />}
            <span className="min-w-0 flex-1 basis-56 text-ui text-text">
              {check.message}
              {picked !== undefined && <strong className="font-medium"> Picked: {picked}. Check it.</strong>}
            </span>
            {/* A list that couldn't be read has nothing to pick from. */}
            {!check.unread && (
              <Select<string>
                label={`Pick for ${check.kind}`}
                className={`${FIELD} h-7 px-2 text-ui`}
                value={value}
                menuWidth={220}
                onChange={(next) => onPick(check.id, next)}
                options={[...keep, ...check.choices]}
                dataAttrs={{ 'data-fit-check-pick': check.kind }}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
