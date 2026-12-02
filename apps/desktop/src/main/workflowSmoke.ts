import type { BrowserWindow } from 'electron';
import type { SessionHostInfo, WorkflowAgent, WorkflowRun } from '@seshboard/protocol/client';
import { waitInPage } from './pageDriver.ts';

const S = '[data-current-session]';
const q = (selector: string) => `document.querySelector(${JSON.stringify(`${S} ${selector}`)})`;

const agent = (index: number, phaseIndex: number, label: string, change: Partial<WorkflowAgent>): WorkflowAgent => ({
  index,
  label,
  phaseIndex,
  agentId: `asmoke${index}`,
  model: 'claude-opus-5-5',
  state: 'done',
  queuedAt: Date.now() - 300_000,
  startedAt: Date.now() - 300_000,
  attempt: 1,
  lastToolName: null,
  lastToolSummary: null,
  tokens: 41_000,
  toolCalls: 14,
  durationMs: 182_000,
  promptPreview: `You review ${label}.`,
  resultPreview: 'No problems found.',
  error: null,
  ...change,
});

/** A made-up workflow in its second phase: two reviewers done, one verifier running, one waiting for a slot. */
function smokeWorkflow(): WorkflowRun {
  return {
    taskId: 'wsmoke1',
    toolUseId: null,
    name: 'review-smoke',
    description: 'Review the smoke change, then verify each finding',
    status: 'running',
    startedAt: Date.now() - 400_000,
    endedAt: null,
    phases: [
      { index: 1, title: 'Review' },
      { index: 2, title: 'Verify' },
      { index: 3, title: 'Fix' },
    ],
    agents: [
      agent(1, 1, 'review:engine', {}),
      agent(2, 1, 'review:ui', {}),
      agent(3, 2, 'verify:engine', { state: 'progress', durationMs: null, startedAt: Date.now() - 60_000, lastToolName: 'Read', lastToolSummary: 'packages/engine/src/engine.ts', resultPreview: null }),
      agent(4, 2, 'verify:ui', { state: 'start', agentId: null, startedAt: null, durationMs: null, tokens: null, toolCalls: null, resultPreview: null }),
    ],
    omitted: 0,
    error: null,
  };
}

/**
 * A workflow Claude runs in the background: its row in the background list says its phase and agents and opens the
 * Agents panel on it, which lists its phases with their agents; an agent opens with a way back to its workflow. Only a
 * real Claude Code run reports a workflow, so the step stands in for the session's host in the window (the smoke
 * build's `__smoke.hosts`) and takes it away again: nothing reaches the engine or the session.
 */
export async function runWorkflowViewStep(win: BrowserWindow, shot: (name: string) => Promise<void>): Promise<string> {
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const id = (await js(`document.querySelector('${S}')?.dataset.currentSession ?? null`)) as string | null;
  if (!id) return 'failed: no session is open';
  if (!(await js('!!window.__smoke?.hosts'))) return 'failed: the window has no smoke handle on the running sessions';
  if (await js(`!!window.__smoke.hosts.has(${JSON.stringify(id)})`)) return 'ok: skipped, the open session is running';
  const cwd = (await js(`document.querySelector('${S}')?.dataset.cwd ?? ''`)) as string;
  const profileId = ((await js('window.__smoke.setup?.profiles?.()[0]?.id ?? null')) as string | null) ?? 'default';
  const run = smokeWorkflow();
  const host: SessionHostInfo = {
    sessionId: id,
    cwd,
    state: 'idle',
    model: 'claude-opus-5-5',
    permissionMode: 'default',
    effort: null,
    costUsd: 0,
    contextPercent: null,
    contextTokens: null,
    contextMax: null,
    error: null,
    startedAt: Date.now() - 600_000,
    promptedAt: null,
    queue: [],
    queueHold: null,
    profileId,
    backgroundTasks: [{ taskId: run.taskId, type: 'local_workflow', description: run.description, startedAt: run.startedAt }],
    workflows: [run],
  };
  await js(`window.__smoke.hosts.upsert(${JSON.stringify(host)})`);
  try {
    // The background list: the row says the phase and how many agents are done, and its name opens the panel.
    if (!(await waitInPage(win, q('[data-status-background]'), 5_000))) return 'the session shows no background pill for the workflow';
    if ((await js(`${q('[data-status-background]')}.getAttribute('aria-expanded')`)) !== 'true') await js(`${q('[data-status-background]')}.click()`);
    if (!(await waitInPage(win, `${q('[data-background-task="wsmoke1"]')}?.innerText.includes('Verify · 2 of 4 agents')`, 3_000))) {
      return `the background row does not say the phase and agents: ${await js(`${q('[data-background-task="wsmoke1"]')}?.innerText ?? 'no row'`)}`;
    }
    await js(`${q('[data-open-workflow="wsmoke1"]')}.click()`);
    if (!(await waitInPage(win, q('[data-agents-panel] [data-workflow-detail="wsmoke1"]'), 5_000))) return 'the workflow row did not open the Agents panel on the workflow';
    if (!(await js(`${q('[data-workflow-row="wsmoke1"]')}?.innerText.includes('Verify 2/3')`))) return 'the workflow row in the panel does not show its phase';
    const phases = (await js(`[...document.querySelectorAll('${S} [data-workflow-phase-section]')].map((s) => s.innerText.replace(/\\s+/g, ' ').trim())`)) as string[];
    if (phases.length !== 3) return `the workflow shows ${phases.length} phases, not 3: ${phases.join(' | ')}`;
    if (!phases[0]!.includes('2 done') || !phases[1]!.includes('1 running') || !phases[1]!.includes('1 waiting') || !phases[2]!.includes('Not started')) return `the phases say the wrong counts: ${phases.join(' | ')}`;
    // The phase that is done folds away while the run goes on; the running one lists its agents, running first.
    if (await js(`!!${q('[data-workflow-agent="1"]')}`)) return 'the finished Review phase is unfolded';
    const order = (await js(`[...document.querySelectorAll('${S} [data-workflow-agent]')].map((a) => a.dataset.workflowAgentState).join(',')`)) as string;
    if (order !== 'running,waiting') return `the Verify phase lists its agents as ${order}, not running then waiting`;
    if (!(await js(`${q('[data-workflow-agent="3"]')}.innerText.includes('packages/engine/src/engine.ts')`))) return 'the running agent does not show its last tool';
    await shot('workflow.png');

    // An agent opens with a way back to its workflow.
    await js(`${q('[data-workflow-agent="3"]')}.click()`);
    if (!(await waitInPage(win, q('[data-workflow-agent-detail="3"]'), 3_000))) return 'a click on an agent did not open it';
    if (!(await js(`${q('[data-workflow-agent-detail="3"]')}.innerText.includes('verify:engine')`))) return 'the agent detail does not name the agent';
    await shot('workflow-agent.png');
    await js(`${q('[data-workflow-back]')}.click()`);
    if (!(await waitInPage(win, q('[data-workflow-detail="wsmoke1"]'), 3_000))) return 'the way back did not show the workflow again';
    return 'ok: the background row says "Verify · 2 of 4 agents" and opens the Agents panel on the workflow; its row says "Verify 2/3", three phases with their counts, the done one folded, running before waiting; an agent opens and goes back';
  } finally {
    if ((await js(`${q('[data-status-background]')}?.getAttribute('aria-expanded') ?? null`)) === 'true') await js(`${q('[data-status-background]')}.click()`);
    await js(`window.__smoke.hosts.remove(${JSON.stringify(id)})`);
    if (await js(`!!${q('[data-agents-close]')}`)) await js(`${q('[data-agents-close]')}.click()`);
  }
}
