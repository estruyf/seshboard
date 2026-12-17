import { describe as describeRule, describeHours, effectiveMaxAtOnce, type ApprovalCard, type PipelineSave, type PipelineStep, type ProjectAction, type ScheduleRule, type Trigger, type TriggerSave, type TriggerSettings, joinWords, PROVIDER_NAMES } from '@seshboard/protocol';

/*
 * What an approval card shows for each kind of save or start (docs/seshboard-tools.md): a short preview, every prompt
 * and command in full, and the risky choices as their own lines, unticked unless the user ticks them. Pure, so the
 * previews are tested without a session.
 */

type Line = ApprovalCard['lines'][number];
type Option = ApprovalCard['options'][number];
type Block = ApprovalCard['blocks'][number];

const line = (text: string, detail: string | null = null, depth = 0): Line => ({ text: text.slice(0, 300), detail: detail ? detail.slice(0, 300) : null, depth });
const option = (key: string, label: string, detail: string | null = null): Option => ({ key, label, detail, checked: false });

const MODE_WORDS: Record<string, string> = { default: 'asks first', acceptEdits: 'accept edits', plan: 'plan mode', auto: 'auto mode', bypassPermissions: 'bypass permissions', dontAsk: 'don’t ask' };
const modeWord = (mode: string | null | undefined) => (mode ? (MODE_WORDS[mode] ?? mode) : null);
const modelWord = (model: string | null | undefined) => (model ? model.charAt(0).toUpperCase() + model.slice(1) : 'project’s model');

/** One step of a pipeline, as the card's line says it: "Opus · forked from Plan · accept edits". */
export function stepDetail(step: PipelineStep, autoPush: boolean): string {
  if (step.kind === 'push') return `${step.draft ? 'draft pull request' : 'pull request'} (${autoPush ? 'goes without you' : 'waits for you'})`;
  const parts = [modelWord(step.model)];
  if (typeof step.start === 'object') parts.push(`forked from ${step.start.fork}`);
  if (step.readOnly) parts.push('read only');
  const mode = modeWord(step.permissionMode);
  if (mode && !step.readOnly) parts.push(mode);
  if (step.actionsFirst.length) parts.push(`runs ${step.actionsFirst.join(', ')} first`);
  if (step.verdict) parts.push(`verdict → ${step.verdict.sendTo}, ${step.verdict.rounds} ${step.verdict.rounds === 1 ? 'round' : 'rounds'}`);
  if (step.confirmBefore) parts.push('waits for you first');
  if (step.approvePlan) parts.push('plan approved for you');
  if (step.provider) parts.push(step.provider);
  return parts.join(' · ');
}

/** A pipeline's steps as indented lines, and every step's prompt in full. */
function pipelineBody(pipeline: Pick<PipelineSave, 'steps' | 'autoPush'>): { lines: Line[]; blocks: Block[] } {
  const steps = pipeline.steps as PipelineStep[];
  return {
    lines: steps.map((step) => line(step.name, stepDetail(step, pipeline.autoPush === true), 1)),
    blocks: steps.flatMap((step) => (step.kind === 'claude' && step.prompt.trim() ? [{ label: `${step.name}’s prompt`, text: step.prompt }] : [])),
  };
}

/** The card for save_pipeline. `where`: "this project (app)" or "every project". */
export function pipelineCard(pipeline: PipelineSave & { steps: PipelineStep[] }, where: string, change: boolean): { title: string; description: string; card: ApprovalCard } {
  // The preview shows what Save saves with nothing ticked: Push waits for you until you tick otherwise.
  const { lines, blocks } = pipelineBody({ ...pipeline, autoPush: false });
  const options: Option[] = [];
  // Risky choices the agent asked for: each its own line, unticked, so nothing goes without you unless you say so.
  if (pipeline.autoPush) options.push(option('autoPush', 'Open the pull request without me', 'Push commits, pushes and opens it when the steps are done.'));
  for (const step of pipeline.steps) if (step.kind === 'claude' && step.approvePlan) options.push(option(`approvePlan:${step.name}`, `Approve ${step.name}’s plan for me`, 'The run goes on once the plan is written.'));
  return {
    title: `wants to ${change ? 'change' : 'save'} a pipeline: "${pipeline.name}"`,
    description: `${pipeline.steps.length} ${pipeline.steps.length === 1 ? 'step' : 'steps'}. Every prompt is below.`,
    card: { kind: 'pipeline', allowLabel: 'Save', lines: [line(change ? 'Changes your pipeline' : 'A new pipeline', `for ${where}`), ...lines], blocks, options, editor: 'pipeline', draft: null },
  };
}

/** Applies the ticks of a pipeline card: what wasn't ticked is saved off. */
export function applyPipelineOptions<P extends PipelineSave>(pipeline: P, options: Record<string, boolean>): P {
  return {
    ...pipeline,
    autoPush: pipeline.autoPush === true && options.autoPush === true,
    steps: pipeline.steps.map((step) => (step.kind === 'claude' && step.approvePlan ? { ...step, approvePlan: options[`approvePlan:${step.name}`] === true } : step)),
  };
}

/** The card for run_pipeline. */
export const RUN_TOOL_KEY = 'runOn';

/**
 * The card for run_pipeline. An agent's run never moves to another provider by itself: each step runs with the tool it
 * names, else Claude Code. With `tools` (Claude Code first, then each provider profile that runs pipelines) the card
 * has a picker, set to Claude Code, that puts the steps naming no tool on another one; its answer is `runOn`.
 */
export function runCard(pipeline: { name: string; steps: PipelineStep[]; autoPush: boolean }, task: string | null, under: string | null, tools: ReadonlyArray<{ value: string; label: string }> = []): { title: string; description: string; card: ApprovalCard } {
  const { lines, blocks } = pipelineBody(pipeline);
  const named = [...new Set(pipeline.steps.filter((s) => s.kind === 'claude').map((s) => (s.provider ? PROVIDER_NAMES[s.provider] : PROVIDER_NAMES.claude)))];
  const picker = tools.length > 1;
  const where = under ? 'Its steps go under this session and work in its folder.' : 'It runs as a run row of its own, in a new worktree.';
  return {
    title: `wants to run a pipeline: "${pipeline.name}"`,
    // Without a picker the description says the tool (a phone from before has no picker); with one, the picker does.
    description: `${where}${named.length && !picker ? ` Steps run with ${joinWords(named)}.` : ''}`,
    card: {
      kind: 'run',
      allowLabel: 'Run',
      // The picker stands in for the line: a step that names a tool keeps it, and its own line says which.
      lines: [line('Runs', under ? 'under this session' : 'as a run row'), ...(named.length && !picker ? [line('Steps run with', joinWords(named))] : []), ...lines],
      blocks: [...(task ? [{ label: 'Task', text: task }] : []), ...blocks],
      options: [],
      ...(picker ? { choices: [{ key: RUN_TOOL_KEY, label: 'Steps run with', value: tools[0]!.value, options: tools.map((t) => ({ value: t.value, label: t.label, detail: null })) }] } : {}),
      editor: null,
      draft: null,
    },
  };
}

/** How a trigger's source reads: "Issues labelled bug, assigned to @me, from collaborators". */
export function sourceWords(source: TriggerSave['source']): string {
  if (source.kind === 'ci') return `Failed CI runs on ${source.branch ?? 'the default branch'}${source.workflows?.length ? `, of ${source.workflows.join(', ')}` : ''}`;
  const parts: string[] = [];
  if (source.kind === 'issues') {
    parts.push('Issues');
    if (source.label) parts.push(`labelled ${source.label}`);
    if (source.assignee) parts.push(`assigned to ${source.assignee}`);
  } else {
    parts.push('Pull requests');
    if (source.reviewer) parts.push(`that ask ${source.reviewer} for a review`);
    if (source.label) parts.push(`labelled ${source.label}`);
  }
  parts.push(source.collaboratorsOnly === false ? 'from anyone' : 'from collaborators');
  return parts.join(' ');
}

/**
 * What a resumed trigger does with what came in while it was paused, for set_paused's card: its own `afterPause`, else
 * Triggers settings' `whenOnAgain` (Ask starts: nobody answers a dialog here).
 */
export function afterResumeWords(afterPause: Trigger['afterPause'], whenOnAgain: TriggerSettings['whenOnAgain']): string {
  if (afterPause === 'start') return 'What came in while it was paused starts, oldest first: the trigger is set to start it.';
  if (afterPause === 'skip') return 'What came in while it was paused is marked as seen and doesn’t start: the trigger is set to skip it.';
  return whenOnAgain === 'skip' ? 'What came in while it was paused is marked as seen and doesn’t start, as Triggers settings say.' : 'What came in while it was paused starts, oldest first, as Triggers settings say.';
}

/** A trigger's priority, in a few words for a card. */
const PRIORITY_WORDS: Record<Trigger['priority'], string> = {
  high: 'High: goes first when slots or starts are short',
  normal: 'Normal',
  low: 'Low: goes last when slots or starts are short',
};

/** What a trigger's `afterPause` does, in a few words for a card. */
const AFTER_PAUSE_WORDS: Record<Trigger['afterPause'], string> = {
  start: 'starts what came in meanwhile',
  skip: 'skips what came in meanwhile',
  default: 'does what the turn-on or Triggers settings say',
};

/** The risky parts of a trigger a card asks about, and whether the trigger has each on. */
function riskyParts(trigger: Pick<TriggerSave, 'start' | 'stateLabels' | 'assignOnPickUp' | 'source'> | null): Record<'unattended' | 'autoPush' | 'stateLabels' | 'assign' | 'anyone', boolean> {
  const start = trigger?.start;
  return {
    unattended: start?.kind === 'pipeline' && start.unattended === true,
    autoPush: start?.kind === 'pipeline' && start.autoPush === true,
    stateLabels: trigger?.stateLabels?.on === true,
    assign: trigger?.assignOnPickUp === true,
    anyone: !!trigger && trigger.source.kind !== 'ci' && trigger.source.collaboratorsOnly === false,
  };
}

/** Active hours to compare: the same days in another order (or twice) are the same hours. */
const hoursKey = (hours: Trigger['activeHours'] | undefined) => (hours ? `${[...new Set(hours.days)].sort().join(',')} ${hours.from}-${hours.to}` : '');

/**
 * The card for save_trigger. `pipelineName`: the pipeline it starts, by name. `isNew`: it is saved paused unless
 * ticked. `before`: the trigger as it is saved now, for a change: a change of its `afterPause` shows (also back to the
 * default), and a risky part it already has on isn't asked about again.
 */
export function triggerCard(
  trigger: TriggerSave,
  projectName: string,
  pipelineName: string | null,
  isNew: boolean,
  before: Trigger | null = null,
  /** The trigger a copy's link names, by its name and project; null when there is none. */
  original: { name: string; projectName: string } | null = null,
): { title: string; description: string; card: ApprovalCard } {
  const draft = trigger.draft ?? {};
  const start = trigger.start ?? { kind: 'session' as const };
  const starts =
    start.kind === 'pipeline'
      ? `a run of "${pipelineName ?? start.pipelineId}"`
      : `a session${(draft.workspace ?? 'worktree') === 'worktree' ? ' in its own worktree' : ' in the project’s folder'}, ${modeWord(draft.permissionMode ?? 'default')}${draft.model ? `, ${modelWord(draft.model)}` : ''}`;
  const atOnce = effectiveMaxAtOnce({ maxAtOnce: trigger.maxAtOnce ?? 3, start, draft: { workspace: draft.workspace ?? 'worktree' } } as Parameters<typeof effectiveMaxAtOnce>[0]);
  const lines = [
    line('Watches', sourceWords(trigger.source)),
    line('Starts', starts),
    line('Checks', `every ${trigger.intervalMinutes ?? 5} minutes, ${atOnce} at most at once`),
    line('Project', projectName),
  ];
  // A new one's priority when it isn't Normal, or a change of a saved one's (back to Normal too).
  const priorityBefore = before?.priority ?? null;
  const priority = trigger.priority ?? priorityBefore ?? 'normal';
  if (priorityBefore === null ? priority !== 'normal' : priority !== priorityBefore) lines.push(line('Priority', PRIORITY_WORDS[priority]));
  // Where a copy came from, when a save sets it or changes it (a copy's link is Sync from…'s; an agent rarely means to).
  const copiedBefore = before?.copiedFrom?.triggerId ?? null;
  const copied = trigger.copiedFrom === undefined ? copiedBefore : (trigger.copiedFrom?.triggerId ?? null);
  if (copied !== copiedBefore) lines.push(line('Copy of', copied === null ? 'no longer a copy of another trigger' : original ? `“${original.name}” in ${original.projectName}` : 'another trigger'));
  // A new one's own choice, or a change of a saved one's (back to the default too).
  const afterPauseBefore = before?.afterPause ?? null;
  const afterPause = trigger.afterPause ?? afterPauseBefore ?? 'default';
  if (afterPauseBefore === null ? afterPause !== 'default' : afterPause !== afterPauseBefore) lines.push(line('After a pause', AFTER_PAUSE_WORDS[afterPause]));
  // Watch only on a new one, or a change of a saved one's. Left out of a change, it stays.
  const watchBefore = before?.watchOnly ?? false;
  const watchOnly = trigger.watchOnly ?? watchBefore;
  if (watchOnly !== watchBefore) lines.push(line('Mode', watchOnly ? 'Watch only: records what it would start, starts nothing' : 'Runs for real: what comes in from now on starts'));
  // A new one's own hours, or a change of a saved one's (back to none too). Left out of a change, they stay.
  const hoursBefore = before?.activeHours ?? null;
  const hours = trigger.activeHours === undefined ? hoursBefore : trigger.activeHours;
  if (hoursKey(hours) !== hoursKey(hoursBefore)) lines.push(line('Active', hours ? describeHours(hours) : 'any time, or as Triggers settings say'));
  const wants = riskyParts(trigger);
  const had = riskyParts(before);
  const ask = (key: keyof typeof wants) => wants[key] && !had[key];
  const options: Option[] = [];
  if (isNew) options.push(option('watch', 'Start watching now', 'Unticked, it is saved paused. Resume it on the Triggers tab.'));
  if (ask('unattended')) options.push(option('unattended', 'Run without stopping for me', 'Plans are approved and questions answered for you.'));
  if (ask('autoPush')) options.push(option('autoPush', 'Open the pull request without me'));
  if (ask('stateLabels')) options.push(option('stateLabels', 'Keep state labels on GitHub', 'It adds and changes labels on the issue or pull request.'));
  if (ask('assign')) options.push(option('assign', 'Assign the issue to me when it starts'));
  if (ask('anyone')) options.push(option('anyone', 'Take issues and pull requests from anyone', 'Unticked, only from the repository’s collaborators.'));
  return {
    title: `wants to ${isNew ? 'save' : 'change'} a trigger: "${trigger.name}"`,
    description: isNew ? 'A new trigger is saved paused unless you tick Start watching now.' : 'It keeps whether it is paused.',
    card: { kind: 'trigger', allowLabel: 'Save', lines, blocks: [{ label: 'Prompt for each event', text: trigger.prompt }], options, editor: 'trigger', draft: null },
  };
}

/** Applies the ticks of a trigger card. A risky part the trigger already had on (`before`) stays on without one. */
export function applyTriggerOptions(trigger: TriggerSave, options: Record<string, boolean>, isNew: boolean, before: Trigger | null = null): TriggerSave {
  const had = riskyParts(before);
  const on = (key: keyof typeof had) => had[key] || options[key] === true;
  const start = trigger.start?.kind === 'pipeline' ? { ...trigger.start, unattended: trigger.start.unattended === true && on('unattended'), autoPush: trigger.start.autoPush === true && on('autoPush') } : trigger.start;
  const source = trigger.source.kind !== 'ci' && trigger.source.collaboratorsOnly === false ? { ...trigger.source, collaboratorsOnly: !on('anyone') } : trigger.source;
  return {
    ...trigger,
    ...(start ? { start } : {}),
    source,
    stateLabels: trigger.stateLabels ? { ...trigger.stateLabels, on: trigger.stateLabels.on === true && on('stateLabels') } : trigger.stateLabels,
    assignOnPickUp: trigger.assignOnPickUp === true && on('assign'),
    ...(isNew ? { paused: options.watch !== true } : {}),
  } as TriggerSave;
}

/** The card for save_schedule's picker: which computer runs it. */
export const RUNS_ON_KEY = 'runsOn';

/** The card for save_schedule. With `computers` (more than one syncs), it has a picker for where it runs. */
export function scheduleCard(schedule: { name: string; rule: ScheduleRule; draft: { prompt: string; workspace?: string; permissionMode?: string; model?: string | null } }, projectName: string, next: string | null, isNew: boolean, computers: { value: string; options: ReadonlyArray<{ value: string; label: string }> } | null = null): { title: string; description: string; card: ApprovalCard } {
  const draft = schedule.draft;
  return {
    title: `wants to ${isNew ? 'save' : 'change'} a schedule: "${schedule.name}"`,
    description: next ? `Its next run is ${next}.` : 'It has no run ahead.',
    card: {
      kind: 'schedule',
      allowLabel: 'Save',
      lines: [line('Runs', describeRule(schedule.rule)), line('Starts', `a session${draft.workspace === 'worktree' ? ' in its own worktree' : ' in the project’s folder'}, ${modeWord(draft.permissionMode ?? 'default')}${draft.model ? `, ${modelWord(draft.model)}` : ''}`), line('Project', projectName)],
      blocks: [{ label: 'Prompt', text: draft.prompt }],
      options: [],
      ...(computers ? { choices: [{ key: RUNS_ON_KEY, label: 'Runs on', value: computers.value, options: computers.options.slice(0, 12).map(({ value, label }) => ({ value, label: label.slice(0, 100), detail: null })) }] } : {}),
      editor: 'schedule',
      draft: null,
    },
  };
}

/** The card for save_action. */
export function actionCard(action: ProjectAction, projectName: string, shared: boolean, change: boolean): { title: string; description: string; card: ApprovalCard } {
  return {
    title: `wants to ${change ? 'change' : 'save'} a project action: "${action.name}"`,
    description: shared ? 'Saved in the project’s .seshboard.json, for everyone on the project. Saving it approves its command for you.' : 'Saved for you only, for this project.',
    card: {
      kind: 'action',
      allowLabel: 'Save',
      lines: [
        line(action.type === 'prompt' ? 'Sends a prompt' : 'Runs a command', action.type === 'prompt' ? 'to the session' : `in ${action.cwd === 'project-root' ? 'the project’s folder' : 'the session’s folder'}`),
        ...(action.runOnWorktreeCreate ? [line('Also runs', 'in every new worktree, before Claude starts')] : []),
        ...(action.sendOutput ? [line('Sends its output', 'to the session when it ends')] : []),
        line('Project', projectName),
      ],
      blocks: [{ label: action.type === 'prompt' ? 'Prompt' : 'Command', text: action.command }],
      options: [],
      editor: 'action',
      draft: null,
    },
  };
}

/** A card with only lines and blocks: pause, delete, run now, start later and the rest. A line's third value indents it. */
export function simpleCard(kind: ApprovalCard['kind'], allowLabel: string, lines: Array<[string, string | null] | [string, string | null, number]>, blocks: Block[] = []): ApprovalCard {
  return { kind, allowLabel, lines: lines.map(([text, detail, depth]) => line(text, detail, depth ?? 0)), blocks, options: [], editor: null, draft: null };
}

/** How many of a canvas's own settings a card lists before it sums up the rest. */
export const SETTINGS_SHOWN = 8;

/** One setting's value in words: a string as it is, anything else as compact JSON. */
function settingValue(value: unknown): string {
  if (typeof value === 'string') return value || '""';
  if (value === undefined) return 'null';
  return JSON.stringify(value) ?? String(value);
}

/**
 * A canvas's own settings (its `values`) as card lines: a heading line, then one indented `key: value` line each, so a
 * narrow card reads them as rows instead of one long line of JSON. Past `max`, one line says how many more there are.
 */
export function settingsLines(values: Record<string, unknown>, max = SETTINGS_SHOWN): Array<[string, string | null, number]> {
  const entries = Object.entries(values);
  if (!entries.length) return [];
  const shown = entries.length > max ? entries.slice(0, max - 1) : entries;
  const rest = entries.length - shown.length;
  return [
    ['Its own settings', `${entries.length} ${entries.length === 1 ? 'setting' : 'settings'}`, 0],
    ...shown.map(([key, value]): [string, string | null, number] => [key, settingValue(value), 1]),
    ...(rest > 0 ? ([[`and ${rest} more`, null, 1]] as Array<[string, string | null, number]>) : []),
  ];
}
