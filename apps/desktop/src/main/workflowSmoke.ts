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

/**
 * A workflow in a session Seshboard doesn't run, read from the files Claude Code leaves next to its transcript: the
 * demo's "Investigate flaky checkout test" ran one (`demoWorkflow` in the demo home). The Agents panel lists it with
 * its phases and agents, and an agent's own conversation opens from its transcript file. Only in the demo home, which
 * has it; the session open before comes back after.
 */
export async function runWorkflowFromDiskStep(win: BrowserWindow, shot: (name: string) => Promise<void>): Promise<string> {
  if (!process.env.SESHBOARD_SMOKE_DEMO) return 'ok: skipped, only in the demo home (it has a session with a workflow)';
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const before = (await js(`document.querySelector('${S}')?.dataset.currentSession ?? null`)) as string | null;
  const row = "[...document.querySelectorAll('[data-session-list] [data-session-id]')].find((r) => r.innerText.includes('Investigate flaky checkout test'))";
  const id = (await js(`${row}?.dataset.sessionId ?? null`)) as string | null;
  if (!id) return 'the demo session with a workflow is not in the list';
  try {
    await js(`${row}.click()`);
    if (!(await waitInPage(win, `document.querySelector('${S}')?.dataset.currentSession === ${JSON.stringify(id)} && ${q('[data-transcript-item]')}`, 5_000))) return 'the session with a workflow did not open';
    if (!(await js(`!!${q('[data-agents-panel]')}`))) {
      // The runs are read from disk after the session opens: the Agents button comes with them.
      if (!(await waitInPage(win, q('[data-toggle-agents]'), 5_000))) return `the session has no Agents button on its rail: ${await js(`[...document.querySelectorAll('${S} [data-tool-rail] button')].map((b) => b.getAttribute('aria-label')).join(', ')`)}`;
      await js(`${q('[data-toggle-agents]')}.click()`);
    }
    if (!(await waitInPage(win, q('[data-agents-panel] [data-workflow-row="wf_demo-flaky1"]'), 5_000))) return 'the Agents panel does not list the workflow read from disk';
    await js(`${q('[data-workflow-row="wf_demo-flaky1"]')}.click()`);
    if (!(await waitInPage(win, q('[data-workflow-detail="wf_demo-flaky1"]'), 3_000))) return 'picking the workflow did not show it';
    const detail = (await js(`${q('[data-workflow-detail="wf_demo-flaky1"]')}.innerText.replace(/\\s+/g, ' ')`)) as string;
    if (!detail.includes('flaky-checkout') || !detail.includes('Finished') || !detail.includes('3 of 3 agents done')) return `the workflow does not say its name, that it finished and its agents: ${detail.slice(0, 200)}`;
    if (await js(`!!${q('[data-workflow-stop]')}`)) return 'a finished workflow offers Stop';
    // A finished run keeps its phases open, so each agent is one click away.
    if ((await js(`document.querySelectorAll('${S} [data-workflow-agent]').length`)) !== 3) return 'the finished workflow does not list its three agents';
    await shot('workflow-disk.png');
    await js(`${q('[data-workflow-agent="3"]')}.click()`);
    if (!(await waitInPage(win, `${q('[data-workflow-agent-detail="3"] [data-subagent-run]')}?.innerText.includes('50 runs in a row passed')`, 5_000))) {
      return `the agent's own conversation did not load from its transcript: ${await js(`${q('[data-workflow-agent-detail="3"]')}?.innerText.replace(/\\s+/g, ' ').slice(0, 200) ?? 'no detail'`)}`;
    }
    return 'ok: the Agents panel lists the demo\'s finished workflow read from disk, with its name, 3 of 3 agents and no Stop, and an agent\'s conversation loads from its own transcript';
  } finally {
    if (await js(`!!${q('[data-agents-close]')}`)) await js(`${q('[data-agents-close]')}.click()`);
    if (before && before !== id) await js(`document.querySelector('[data-session-list] [data-session-id="${before}"]')?.click()`);
  }
}
