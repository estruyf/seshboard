import type { BrowserWindow } from 'electron';
import type { SessionHostInfo } from '@seshboard/protocol/client';
import { waitInPage } from './pageDriver.ts';

const S = '[data-current-session]';
const q = (selector: string) => `document.querySelector(${JSON.stringify(`${S} ${selector}`)})`;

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
    startedAt: now - 600_000,
    promptedAt: null,
    queue: [],
    queueHold: null,
    profileId,
    backgroundTasks: [
      { taskId: 'bsmoke1', type: 'local_bash', description: 'Rerun the flaky tests', startedAt: now - 60_000, parentTaskId: 'asmoke1' },
      { taskId: 'asmoke1', type: 'local_agent', description: 'Fix the flaky tests', startedAt: now - 300_000, summary: 'Rerunning the flaky tests' },
    ],
  };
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
