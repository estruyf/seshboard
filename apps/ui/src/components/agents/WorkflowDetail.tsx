import { ChevronLeft, ChevronRight, CircleAlert, Square, Workflow } from 'lucide-react';
import { useState } from 'react';
import type { BackgroundTask, WorkflowAgent, WorkflowRun } from '@seshboard/protocol/client';
import { formatDuration } from '../transcript/ActivityGroup.tsx';
import { SubagentRun } from '../transcript/SubagentRun.tsx';
import { formatTurnTokens, modelTitle } from '../transcript/turnFormat.ts';
import { Button } from '../ui/Button.tsx';
import {
  orderedAgents,
  phaseChip,
  workflowAgentKey,
  workflowAgentState,
  workflowKey,
  workflowPhases,
  workflowProgress,
  workflowTitle,
  workflowTokens,
  type WorkflowAgentState,
  type WorkflowPhaseView,
} from './workflowView.ts';

const Spinner = () => <span className="size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-accent-ink/25 border-t-accent-ink" aria-hidden />;

/** An agent's or phase's state, as the panel draws it: a spinner, a dot, a ring for waiting, `!` for failed, a square for stopped. */
function StateMark({ state }: { state: WorkflowAgentState | WorkflowPhaseView['state'] | 'completed' }) {
  if (state === 'running') return <Spinner />;
  if (state === 'failed') return <CircleAlert size={13} className="shrink-0 text-error" aria-hidden />;
  if (state === 'stopped') return <Square size={11} className="shrink-0 text-faint" aria-hidden />;
  if (state === 'waiting' || state === 'empty') return <span className="mx-0.5 size-2 shrink-0 rounded-full border-[1.5px] border-faint" aria-hidden />;
  return <span className="mx-0.5 size-2 shrink-0 rounded-full bg-ok" aria-hidden />;
}

const RUN_WORD: Record<WorkflowRun['status'], string> = { running: 'Running', completed: 'Finished', failed: 'Failed', stopped: 'Stopped' };
const AGENT_WORD: Record<WorkflowAgentState, string> = { running: 'Running', waiting: 'Waiting', done: 'Finished', failed: 'Failed', stopped: 'Stopped' };

const runEnd = (run: WorkflowRun, now: number) => run.endedAt ?? (run.status === 'running' ? now : run.startedAt);

/** How long an agent has run (or ran), when it started. */
function agentTime(agent: WorkflowAgent, state: WorkflowAgentState, now: number): number | null {
  if (agent.durationMs !== null) return agent.durationMs;
  if (agent.startedAt === null) return null;
  return state === 'running' ? now - agent.startedAt : null;
}

/** A workflow in the panel's list: its name, the phase it is in and how long it has run. */
export function WorkflowRow({ run, selected, now, onPick }: { run: WorkflowRun; selected: boolean; now: number; onPick(): void }) {
  const chip = phaseChip(run);
  return (
    <button
      type="button"
      onClick={onPick}
      aria-current={selected || undefined}
      className={`flex w-full items-center gap-2 border-l-2 px-3 py-1.5 text-left text-ui ${selected ? 'border-accent-ink bg-border/40' : 'border-transparent hover:bg-border/30'}`}
      data-workflow-row={run.taskId}
      data-agents-key={workflowKey(run.taskId)}
      data-workflow-run={run.status}
    >
      <StateMark state={run.status === 'running' ? 'running' : run.status} />
      <span className="sr-only">{RUN_WORD[run.status]}: </span>
      <span className="min-w-0 flex-1 truncate">{workflowTitle(run)}</span>
      <span className="inline-flex shrink-0 items-center gap-1 rounded bg-border/60 px-1.5 text-meta text-muted">
        <Workflow size={11} aria-hidden />
        Workflow
      </span>
      {chip && (
        <span className="shrink-0 rounded bg-border/60 px-1.5 text-meta text-muted tabular-nums" data-tooltip="Phase" data-workflow-phase>
          {chip}
        </span>
      )}
      <span className="shrink-0 text-meta text-muted tabular-nums">{formatDuration(runEnd(run, now) - run.startedAt)}</span>
    </button>
  );
}

function AgentLine({ agent, run, now, onPick }: { agent: WorkflowAgent; run: WorkflowRun; now: number; onPick(): void }) {
  const state = workflowAgentState(agent, run);
  const time = agentTime(agent, state, now);
  const detail =
    state === 'failed'
      ? (agent.error ?? 'Failed')
      : state === 'waiting'
        ? 'Waiting for a slot'
        : state === 'done'
          ? ['Done', agent.tokens !== null ? `${formatTurnTokens(agent.tokens)} tokens` : null, agent.toolCalls !== null ? `${agent.toolCalls} tool ${agent.toolCalls === 1 ? 'call' : 'calls'}` : null].filter(Boolean).join(' · ')
          : null;
  return (
    <button
      type="button"
      onClick={onPick}
      className="grid w-full grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-2 py-1 pr-3 pl-5 text-left text-ui hover:bg-border/30"
      data-workflow-agent={agent.index}
      data-workflow-agent-state={state}
    >
      <StateMark state={state} />
      <span className={`min-w-0 truncate ${state === 'waiting' ? 'text-muted' : ''}`}>
        <span className="sr-only">{AGENT_WORD[state]}: </span>
        {agent.label}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        {agent.attempt !== null && agent.attempt > 1 && <span className="rounded bg-border/60 px-1.5 text-meta text-muted tabular-nums">Try {agent.attempt}</span>}
        {agent.model && <span className="rounded bg-border/60 px-1.5 text-meta text-muted">{modelTitle(agent.model)}</span>}
        {time !== null && <span className="text-meta text-muted tabular-nums">{formatDuration(time)}</span>}
      </span>
      {(detail || agent.lastToolName) && (
        <span className={`col-start-2 col-end-4 truncate text-meta ${state === 'failed' ? 'text-error' : 'text-muted'}`}>
          {detail ?? (
            <>
              <span className="font-mono">{agent.lastToolName}</span> {agent.lastToolSummary}
            </>
          )}
        </span>
      )}
    </button>
  );
}

function phaseCounts(phase: WorkflowPhaseView, running: boolean): string {
  if (phase.state === 'empty') return running ? 'Not started' : 'Not run';
  const { running: going, waiting, done, failed, stopped } = phase.counts;
  const parts = [going && `${going} running`, waiting && `${waiting} waiting`, failed && `${failed} failed`, stopped && `${stopped} stopped`, done && `${done} done`].filter(Boolean);
  if (phase.state === 'done' && phase.durationMs !== null) parts.push(formatDuration(phase.durationMs));
  return parts.join(' · ');
}

function PhaseSection({ phase, run, now, open, onToggle, onPickAgent }: { phase: WorkflowPhaseView; run: WorkflowRun; now: number; open: boolean; onToggle(): void; onPickAgent(index: number): void }) {
  const label = (
    <>
      <span className={phase.state === 'running' ? 'text-accent-ink' : phase.state === 'empty' ? '' : 'text-text'}>{phase.index === 0 ? phase.title : `${phase.index} · ${phase.title}`}</span>
      <span className="flex-1" />
      <span className="font-medium tracking-normal normal-case tabular-nums">{phaseCounts(phase, run.status === 'running')}</span>
    </>
  );
  const header = 'flex h-7 w-full items-center gap-1.5 px-3 text-meta font-semibold tracking-wider text-muted uppercase';
  return (
    <section aria-label={phase.title} data-workflow-phase-section={phase.index}>
      {phase.agents.length === 0 ? (
        <div className={header}>
          <StateMark state="empty" />
          {label}
        </div>
      ) : (
        <button type="button" onClick={onToggle} aria-expanded={open} className={`${header} hover:text-text`} data-workflow-phase-toggle={phase.index}>
          <ChevronRight size={12} className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} aria-hidden />
          {label}
        </button>
      )}
      {open && orderedAgents(phase.agents, run).map((agent) => <AgentLine key={agent.index} agent={agent} run={run} now={now} onPick={() => onPickAgent(agent.index)} />)}
    </section>
  );
}

function StopButton({ run, task, onStop }: { run: WorkflowRun; task: BackgroundTask | undefined; onStop(taskId: string): Promise<void> }) {
  const [stopping, setStopping] = useState(false);
  if (run.status !== 'running' || !task) return null;
  const stop = async () => {
    setStopping(true);
    try {
      await onStop(task.taskId);
    } catch {
      setStopping(false);
    }
  };
  return (
    <Button variant="danger" size="sm" icon={<Square size={11} aria-hidden />} disabled={stopping} aria-busy={stopping || undefined} onClick={() => void stop()} aria-label={`Stop ${workflowTitle(run)}`} data-tooltip="Stop this workflow and its agents" data-workflow-stop>
      {stopping ? 'Stopping…' : 'Stop'}
    </Button>
  );
}

/** A workflow picked in the Agents panel: its state, a Stop button while it runs, and its phases with their agents. */
export function WorkflowDetail({ run, task, now, onPick, onStop }: { run: WorkflowRun; task: BackgroundTask | undefined; now: number; onPick(key: string): void; onStop(taskId: string): Promise<void> }) {
  const phases = workflowPhases(run);
  const { done, total } = workflowProgress(run);
  const tokens = workflowTokens(run);
  // Finished phases fold away; the one running and any that failed stay open. A click overrides either way.
  const [toggled, setToggled] = useState<ReadonlyMap<number, boolean>>(new Map());
  const isOpen = (phase: WorkflowPhaseView) => toggled.get(phase.index) ?? (phase.state !== 'done' || run.status !== 'running');
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-2.5 py-3" data-workflow-detail={run.taskId}>
      <div className="flex items-start gap-2 px-3">
        <div className="grid min-w-0 flex-1 gap-1">
          <h3 className="text-body font-semibold break-words">{workflowTitle(run)}</h3>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-muted">
            <span className="inline-flex items-center gap-1.5">
              <StateMark state={run.status === 'running' ? 'running' : run.status} />
              {RUN_WORD[run.status]}
            </span>
            <span>Workflow</span>
            <span className="tabular-nums">{formatDuration(runEnd(run, now) - run.startedAt)}</span>
            {tokens > 0 && <span className="tabular-nums">{formatTurnTokens(tokens)} tokens</span>}
            {total > 0 && <span className="tabular-nums">{`${done} of ${total} agents done`}</span>}
          </div>
        </div>
        <StopButton run={run} task={task} onStop={onStop} />
      </div>
      {run.name && run.description && <p className="px-3 text-ui break-words text-muted">{run.description}</p>}
      {run.error && <p className="px-3 text-ui break-words text-error">{run.error}</p>}
      {phases.length > 1 && (
        <div className="flex gap-1 px-3" role="img" aria-label={`${phases.filter((p) => p.state === 'done').length} of ${phases.length} phases done`}>
          {phases.map((phase) => (
            <span
              key={phase.index}
              className={`h-1 flex-1 rounded-full ${phase.state === 'done' ? 'bg-ok' : phase.state === 'running' ? 'bg-accent-ink' : phase.state === 'failed' ? 'bg-error' : 'bg-border'}`}
            />
          ))}
        </div>
      )}
      {phases.length === 0 ? (
        <p className="px-3 text-ui text-muted">{run.status === 'running' ? 'The workflow is starting…' : 'This workflow started no agents.'}</p>
      ) : (
        <div className="grid">
          {phases.map((phase) => (
            <PhaseSection
              key={phase.index}
              phase={phase}
              run={run}
              now={now}
              open={isOpen(phase)}
              onToggle={() => setToggled((m) => new Map(m).set(phase.index, !isOpen(phase)))}
              onPickAgent={(index) => onPick(workflowAgentKey(run.taskId, index))}
            />
          ))}
        </div>
      )}
      {run.omitted > 0 && <p className="px-3 text-meta text-muted">{`Claude Code left ${run.omitted} more ${run.omitted === 1 ? 'agent' : 'agents'} out of its list.`}</p>}
    </div>
  );
}

/** One agent of a workflow, picked: the way back to its workflow, its state, its prompt and result, and its own conversation. */
export function WorkflowAgentDetail({ run, agent, sessionId, cwd, now, onPick }: { run: WorkflowRun; agent: WorkflowAgent; sessionId: string; cwd: string | null; now: number; onPick(key: string): void }) {
  const state = workflowAgentState(agent, run);
  const time = agentTime(agent, state, now);
  const phase = run.phases.find((p) => p.index === agent.phaseIndex);
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3 px-3 py-3" data-workflow-agent-detail={agent.index}>
      <nav aria-label="Workflow" className="flex min-w-0 items-center gap-1.5 text-meta">
        <button type="button" onClick={() => onPick(workflowKey(run.taskId))} className="inline-flex min-w-0 items-center gap-1 rounded text-link hover:underline" data-workflow-back>
          <ChevronLeft size={12} aria-hidden />
          <span className="truncate">{workflowTitle(run)}</span>
        </button>
        {phase && (
          <>
            <span className="text-faint" aria-hidden>
              /
            </span>
            <span className="truncate text-muted">{phase.title}</span>
          </>
        )}
      </nav>
      <div className="grid min-w-0 gap-1">
        <h3 className="text-body font-semibold break-words">{agent.label}</h3>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-muted">
          <span className="inline-flex items-center gap-1.5">
            <StateMark state={state} />
            {AGENT_WORD[state]}
          </span>
          {agent.model && <span>{modelTitle(agent.model)}</span>}
          {agent.attempt !== null && agent.attempt > 1 && <span className="tabular-nums">Try {agent.attempt}</span>}
          {time !== null && <span className="tabular-nums">{formatDuration(time)}</span>}
          {agent.tokens !== null && <span className="tabular-nums">{formatTurnTokens(agent.tokens)} tokens</span>}
          {agent.toolCalls !== null && <span className="tabular-nums">{`${agent.toolCalls} tool ${agent.toolCalls === 1 ? 'call' : 'calls'}`}</span>}
        </div>
      </div>
      {agent.error && <p className="text-ui break-words text-error">{agent.error}</p>}
      {agent.promptPreview && (
        <details className="group rounded-lg border border-border bg-card" data-agent-prompt>
          <summary className="cursor-pointer px-3 py-1.5 text-meta font-semibold tracking-wider text-muted uppercase select-none">Prompt</summary>
          <p className="max-h-48 overflow-y-auto border-t border-border px-3 py-2 text-ui break-words whitespace-pre-wrap select-text">{agent.promptPreview}</p>
        </details>
      )}
      {state === 'done' && agent.resultPreview && (
        <section aria-label="Result" className="min-w-0 rounded-lg border border-border bg-card px-3 py-2" data-agent-report>
          <h4 className="mb-1 text-meta font-semibold tracking-wider text-muted uppercase">Result</h4>
          <p className="text-ui break-words whitespace-pre-wrap select-text">{agent.resultPreview}</p>
        </section>
      )}
      <section aria-label="What it did" className="min-w-0">
        <h4 className="mb-1 text-meta font-semibold tracking-wider text-muted uppercase">{state === 'running' ? 'Working' : 'Work'}</h4>
        {agent.agentId ? (
          <SubagentRun sessionId={sessionId} toolUseId={run.toolUseId ?? run.taskId} agentId={agent.agentId} running={state === 'running'} cwd={cwd} fill />
        ) : (
          <p className="py-1 text-ui text-muted">{state === 'waiting' ? 'The agent waits for a slot.' : 'No transcript was saved for this agent.'}</p>
        )}
      </section>
    </div>
  );
}
