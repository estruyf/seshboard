import { randomUUID } from 'node:crypto';
import type { BrowserWindow } from 'electron';
import { BLOCKED, blockedInfo, markedText, type BlockedReason } from '@seshboard/protocol/bridge';
import type { BlockedSmokeDeps } from './browserAgentSmoke.ts';
import { waitInPage } from './pageDriver.ts';

// The smoke step for the blocked cards of the `seshboard` and `orchestrator` tools. No agent runs, no other computer is
// paired and nobody signs in: the stand-in session's calls carry the reasons the engine gives (its tests check those).

const AGENTS_OFF: BlockedReason = { code: 'agents-off' };
const THERE: BlockedReason = { code: 'refused-there', about: { computer: 'Smoke box', here: 'Smoke laptop', fix: 'message' } };
const SIGN_IN: BlockedReason = { code: 'sign-in', about: { profile: 'smoke-no-such-profile', name: 'Copilot (work)', agent: 'GitHub Copilot' } };

/**
 * The blocked cards (docs/blocked-notice.md) of an agent's own tools: the switch over agents across computers changes
 * the setting in the engine, which ends as it was; another computer's card names the setting there, has no
 * switch, and Try again tells the agent once; and a signed-out profile's card has Sign in, which is never used here.
 */
export async function runSessionBlockedStep(win: BrowserWindow, deps: Pick<BlockedSmokeDeps, 'host' | 'live' | 'sent' | 'shot' | 'home'>): Promise<string> {
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const sessionId = `smoke-blocked-tools-${randomUUID()}`;
  const write = (type: 'user' | 'assistant', content: unknown) => deps.live(sessionId, [{ type, uuid: randomUUID(), content, timestamp: new Date().toISOString() }]);
  const refuse = (tool: string, input: Record<string, unknown>, text: string, blocked: BlockedReason) => {
    const id = `toolu_${randomUUID()}`;
    write('assistant', [{ type: 'tool_use', id, name: `mcp__seshboard__${tool}`, input }]);
    write('user', [{ type: 'tool_result', tool_use_id: id, is_error: true, content: [{ type: 'text', text: markedText({ text, blocked }) }] }]);
  };
  const pane = `[data-current-session="${sessionId}"]`;
  const row = `document.querySelector('[data-session-list] [data-session-id="${sessionId}"]')`;
  const card = (code: string) => `document.querySelector('${pane} [data-blocked-card="${code}"]')`;
  const inCard = (code: string, selector: string) => `document.querySelector('${pane} [data-blocked-card="${code}"] ${selector}')`;
  const state = (code: string, wanted: string) => waitInPage(win, `${card(code)}?.dataset.blockedState === '${wanted}'`, 5_000);
  /** Uses the switch on the card, which a folded card shows once its line is clicked. False when it did not change. */
  const turn = async (on: boolean) => {
    const toggle = inCard('agents-off', '[data-blocked-switch]');
    if (!(await js(`!!${toggle}`))) await js(`${inCard('agents-off', 'button[data-blocked-line]')}?.click()`);
    if (!(await waitInPage(win, `!!${toggle}`, 2_000))) return false;
    await js(`${toggle}.click()`);
    return state('agents-off', on ? 'fixed' : 'open');
  };
  /** How the profile had the setting, to leave it so; null until the card says. */
  let was: boolean | null = null;
  let on = false;
  try {
    deps.host(sessionId, 'idle');
    await js("document.querySelector('[data-session-list]').scrollTop = 0");
    await waitInPage(win, `!!${row}`, 5_000);
    await js(`${row}?.click()`);
    if (!(await waitInPage(win, `!!document.querySelector('${pane} textarea[data-composer]')`, 5_000))) return 'the stand-in session did not open';
    write('user', 'Run the Windows checks on the other computer.');
    refuse('find_sessions', { computer: 'Smoke box' }, 'Agents across computers are off on this computer.', AGENTS_OFF);
    refuse('start_session', { computer: 'Smoke box', title: 'Windows checks', prompt: 'Run them.' }, 'Agents across computers are off on this computer.', AGENTS_OFF);
    refuse('message_session', { computer: 'Smoke box', session: 'a', message: 'Hi' }, 'Smoke box does not let this computer message sessions.', THERE);
    refuse('start_session', { agent: 'copilot', prompt: 'Review it.' }, 'Not signed in to GitHub Copilot CLI.', SIGN_IN);
    if (!(await state('sign-in', 'open')) || !(await state('refused-there', 'open'))) return 'the cards did not open';
    // On in this profile: the card is folded then, and its switch turns them off first.
    was = on = (await js(`${card('agents-off')}?.dataset.blockedState`)) === 'fixed';
    if (on && !(await turn(false))) return 'the folded card did not turn agents across computers off';
    on = false;
    if (!(await state('agents-off', 'open'))) return 'no open card for agents across computers';
    const found = (await js(`[...document.querySelectorAll('${pane} [data-blocked-card]')].map((c) => c.dataset.blockedCard).join(' ')`)) as string;
    if (found !== 'agents-off refused-there sign-in') return `one card per reason, in the order of the calls, gave: ${found}`;
    const text = (await js(`document.querySelector('${pane}').innerText`)) as string;
    if (text.includes('[seshboard:')) return 'the marker shows in the conversation';
    const there = blockedInfo(THERE);
    if (!text.includes(there.title) || !text.includes(there.detail)) return 'the other computer\'s card does not name it and the setting there';
    if (await js(`!!${inCard('refused-there', '[data-blocked-switch]')}`)) return 'the other computer\'s card has a switch';
    if (!(await js(`!!${inCard('sign-in', '[data-blocked-sign-in="smoke-no-such-profile"]')}`))) return 'the signed-out profile\'s card has no Sign in';
    await deps.shot('session-blocked');

    if (!(await turn(true))) return 'the switch did not turn agents across computers on';
    on = true;
    const line = (await js(`${inCard('agents-off', '[data-blocked-line]')}.innerText`)) as string;
    if (!line.startsWith(`${BLOCKED['agents-off'].fixed} · `)) return `the folded card says "${line}"`;

    await js(`${inCard('refused-there', '[data-blocked-retry]')}.click()`);
    if (!(await state('refused-there', 'past'))) return 'Try again did not fold the other computer\'s card';
    const sent = deps.sent(sessionId).filter((t) => t === there.retry).length;
    if (sent !== 1) return `Try again told the agent ${sent} times`;
    await deps.shot('session-blocked-fixed');

    if (!(await turn(false))) return 'the card did not turn agents across computers off again';
    on = false;
    return 'ok: one card per reason, the switch turned agents across computers on and off in the engine, the other computer\'s card named its setting and told the agent once, and the signed-out profile\'s had Sign in';
  } finally {
    if (was !== null && on !== was) await turn(was);
    deps.host(sessionId, 'closed');
    await deps.home();
  }
}
