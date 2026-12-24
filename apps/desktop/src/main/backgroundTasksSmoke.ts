import type { BrowserWindow } from 'electron';
import type { BackgroundTask, SessionHostInfo } from '@seshboard/protocol/client';
import { waitInPage } from './pageDriver.ts';

const S = '[data-current-session]';
const q = (selector: string) => `document.querySelector(${JSON.stringify(`${S} ${selector}`)})`;

/** A made-up running session with these background tasks, for the window only: the engine never hears of it. */
const idleHost = (sessionId: string, cwd: string, profileId: string, backgroundTasks: BackgroundTask[]): SessionHostInfo => ({
  sessionId,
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
  backgroundTasks,
});

/**
 * A shell command a background agent started: its call is in the agent's transcript, so only the live task list has it.
 * Its row sits right under its agent, one step in, and opens the Commands panel. The session is faked as running with
 * those two tasks (skipped when it really runs), and left as it was.
 */
export async function runAgentCommandStep(win: BrowserWindow, shot: (name: string) => Promise<void>): Promise<string> {
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const id = (await js(`document.querySelector('${S}')?.dataset.currentSession ?? null`)) as string | null;
  if (!id) return 'failed: no session is open';
  if (!(await js('!!window.__smoke?.hosts'))) return 'failed: the window has no smoke handle on the running sessions';
  if (await js(`!!window.__smoke.hosts.has(${JSON.stringify(id)})`)) return 'ok: skipped, the open session is running';
  const cwd = (await js(`document.querySelector('${S}')?.dataset.cwd ?? ''`)) as string;
  const profileId = ((await js('window.__smoke.setup?.profiles?.()[0]?.id ?? null')) as string | null) ?? 'default';
  const now = Date.now();
  const host = idleHost(id, cwd, profileId, [
    { taskId: 'bsmoke1', type: 'local_bash', description: 'Rerun the flaky tests', startedAt: now - 60_000, parentTaskId: 'asmoke1' },
    { taskId: 'asmoke1', type: 'local_agent', description: 'Fix the flaky tests', startedAt: now - 300_000, summary: 'Rerunning the flaky tests' },
  ]);
  await js(`window.__smoke.hosts.upsert(${JSON.stringify(host)})`);
  try {
    if (!(await waitInPage(win, q('[data-status-background]'), 5_000))) return 'the session shows no background pill for the tasks';
    if ((await js(`${q('[data-status-background]')}.getAttribute('aria-expanded')`)) !== 'true') await js(`${q('[data-status-background]')}.click()`);
    if (!(await waitInPage(win, q('[data-background-task="bsmoke1"]'), 3_000))) return 'the list has no row for the command the agent started';
    const order = (await js(`[...document.querySelectorAll('${S} [data-background-task]')].map((r) => r.dataset.backgroundTask + ':' + r.dataset.backgroundDepth).join(',')`)) as string;
    if (order !== 'asmoke1:0,bsmoke1:1') return `the command does not sit under its agent: ${order}`;
    if (!(await js(`!!${q('[data-open-command="bsmoke1"]')}`))) return 'the command the agent started does not open anything';
    await shot('background-agent-command.png');
    await js(`${q('[data-open-command="bsmoke1"]')}.click()`);
    if (!(await waitInPage(win, q('[data-commands-panel] [data-command-detail="bsmoke1"]'), 5_000))) return 'the command row did not open the Commands panel on it';
    return 'ok: the command sits under its agent and opens the Commands panel';
  } finally {
    if ((await js(`${q('[data-status-background]')}?.getAttribute('aria-expanded') ?? null`)) === 'true') await js(`${q('[data-status-background]')}.click()`);
    await js(`window.__smoke.hosts.remove(${JSON.stringify(id)})`);
    if (await js(`!!${q('[data-commands-close]')}`)) await js(`${q('[data-commands-close]')}.click()`);
  }
}

/**
 * What each background agent does now, under its row in the Agents panel. Two agents and a command have the same
 * description, so a row must find its own task by its id. Only in the demo home, whose "Add a bulk discount to the price
 * rules" started those agents; the session is faked as running, and the one open before comes back after.
 */
export async function runAgentProgressStep(win: BrowserWindow, shot: (name: string) => Promise<void>): Promise<string> {
  if (!process.env.SESHBOARD_SMOKE_DEMO) return 'ok: skipped, only in the demo home (it has a session with two agents)';
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const before = (await js(`document.querySelector('${S}')?.dataset.currentSession ?? null`)) as string | null;
  const row = "[...document.querySelectorAll('[data-session-list] [data-session-id]')].find((r) => r.innerText.includes('Add a bulk discount to the price rules'))";
  const id = (await js(`${row}?.dataset.sessionId ?? null`)) as string | null;
  if (!id) return 'the demo session with two agents is not in the list';
  const profileId = ((await js('window.__smoke.setup?.profiles?.()[0]?.id ?? null')) as string | null) ?? 'default';
  try {
    await js(`${row}.click()`);
    if (!(await waitInPage(win, `document.querySelector('${S}')?.dataset.currentSession === ${JSON.stringify(id)} && ${q('[data-transcript-item]')}`, 5_000))) return 'the session with two agents did not open';
    const cwd = (await js(`document.querySelector('${S}')?.dataset.cwd ?? ''`)) as string;
    const task = (taskId: string, type: string, summary?: string): BackgroundTask => ({ taskId, type, description: 'Check the price rules', startedAt: Date.now() - 60_000, summary });
    const host = idleHost(id, cwd, profileId, [task('bsmoke2', 'local_bash'), task('asmoketwo', 'local_agent', 'Reading the price rules'), task('asmokeone', 'local_agent', 'Running the pricing tests')]);
    await js(`window.__smoke.hosts.upsert(${JSON.stringify(host)})`);
    if (!(await js(`!!${q('[data-agents-panel]')}`))) {
      if (!(await waitInPage(win, q('[data-toggle-agents]'), 5_000))) return 'the session has no Agents button on its rail';
      await js(`${q('[data-toggle-agents]')}.click()`);
    }
    if (!(await waitInPage(win, `document.querySelectorAll('${S} [data-agent-row] [data-agent-progress]').length === 2`, 5_000))) return `not both agents say what they do: ${await js(`${q('[data-agents-list]')}?.innerText ?? 'no list'`)}`;
    const rows = (await js(`[...document.querySelectorAll('${S} [data-agent-row]')].map((r) => {
      const line = r.querySelector('[data-agent-progress]');
      return { type: r.innerText.includes('Explore') ? 'Explore' : 'general-purpose', line: line.textContent, share: line.offsetWidth / r.offsetWidth };
    })`)) as Array<{ type: string; line: string; share: number }>;
    const said = rows.map((r) => `${r.type}: ${r.line}`).sort().join(', ');
    if (said !== 'Explore: Reading the price rules, general-purpose: Running the pricing tests') return `an agent has the line of another one: ${said}`;
    if (rows.some((r) => r.share < 0.8)) return `the line does not have the whole row's width: ${rows.map((r) => r.share.toFixed(2)).join(', ')}`;
    await shot('agents-progress.png');
    return 'ok: two agents with the same description each show their own line, under the whole row';
  } finally {
    await js(`window.__smoke.hosts.remove(${JSON.stringify(id)})`);
    if (await js(`!!${q('[data-agents-close]')}`)) await js(`${q('[data-agents-close]')}.click()`);
    if (before && before !== id) await js(`document.querySelector('[data-session-list] [data-session-id="${before}"]')?.click()`);
  }
}
