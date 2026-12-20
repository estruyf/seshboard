import type { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { CompanionsSmoke } from './companionsSmoke.ts';
import { setFieldValue, until, waitInPage } from './pageDriver.ts';

// The smoke step of a companion's Simple chat: bubbles, plain lines, questions with chips and jobs in the background.
// Everything runs on stand-ins, as the companions steps do.

const js = (win: BrowserWindow, code: string) => win.webContents.executeJavaScript(code);

const lines = <T>(file: string): T[] => {
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as T);
  } catch {
    return [];
  }
};

type Started = { kind: string; sessionId: string; cwd: string; appendSystem?: string; text?: string };
type Answered = { sessionId: string; tool: string; result: { text: string; error?: boolean } };

/**
 * companions: New companion › Personal makes "Coach" with one project and Simple chat. Its chat is bubbles with no
 * inbox, tray or tool list: a run of tools is one plain line, a job it starts one line under its message (running, then
 * a question, then done with Details), and its question shows chips that answer it. Settings switches it to Detailed
 * and back.
 */
export async function runSimpleChatStep(win: BrowserWindow, deps: CompanionsSmoke): Promise<string> {
  if (!process.env.SESHBOARD_SMOKE_DEMO) return 'ok: skipped, it starts a job in a listed project, so only in the demo home (npm run smoke:demo)';
  const name = 'Coach';
  const row = `document.querySelector('[data-sidebar-companions] [data-companion-row="${name}"]')`;
  const dialog = `document.querySelector('[data-companion-dialog]')`;
  const beforeStarts = lines(deps.logs.starts).length;
  const starts = () => lines<Started>(deps.logs.starts).slice(beforeStarts);
  const tools = (tool: string) => lines<Answered>(deps.logs.tools).filter((a) => a.sessionId === ownId && a.tool === tool);
  const [width, height] = win.getContentSize() as [number, number];
  let ownId = '';
  let ownFolder = '';
  let jobId = '';
  let root = '';
  try {
    // Personal, its name, its project and the rest as it comes. Starting sessions needs no card, so the jobs run by themselves.
    if (!(await deps.paletteCommand('New companion', 'new-companion'))) return 'the palette did not run New companion…';
    if (!(await waitInPage(win, `!!${dialog}?.querySelector('[data-companion-purpose="personal"]')`, 3_000))) return 'New companion did not ask what it is for';
    await js(win, `${dialog}.querySelector('[data-companion-purpose="personal"]').click()`);
    const next = async (step: number) => {
      await js(win, `${dialog}.querySelector('[data-companion-next]').click()`);
      return waitInPage(win, `${dialog}?.dataset.companionStep === '${step}'`, 3_000);
    };
    if (!(await next(2))) return 'Next did not go to its name';
    await setFieldValue(win, '[data-companion-dialog] [data-companion-name]', name);
    if (!(await next(3))) return 'Next did not go to its projects';
    await js(win, `${dialog}.querySelector('[data-companion-project-picker]').click()`);
    const option = `[...document.querySelectorAll('[data-prompt-project]')].at(-1)`;
    if (!(await waitInPage(win, `!!${option}`, 3_000))) return 'the project picker lists no projects';
    root = (await js(win, `${option}.dataset.promptProject`)) as string;
    await js(win, `${option}.click()`);
    await js(win, `document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await waitInPage(win, `!document.querySelector('[data-project-multi-search]')`, 2_000);
    if (!(await next(4)) || !(await next(5))) return 'Next did not go to how much it does on its own';
    await js(win, `${dialog}.querySelector('[data-companion-preset="sessions"]').click()`);
    if (!(await next(6))) return 'Next did not go to how it works for you';
    await js(win, `${dialog}.querySelector('[data-companion-wizard-mode="on-demand"]').click()`);
    await js(win, `${dialog}.querySelector('[data-companion-save]').click()`);
    if (!(await waitInPage(win, `!${dialog} && !!${row}`, 8_000))) return 'Create did not show the companion in the sidebar';
    if (!(await until(() => starts().some((l) => l.kind === 'companion'), 5_000))) return 'the companion’s session did not start';
    const own = starts().find((l) => l.kind === 'companion')!;
    ownId = own.sessionId;
    ownFolder = own.cwd;
    if (!own.appendSystem?.includes('one-to-one chat')) return 'its session did not get the Simple chat instructions';

    win.setContentSize(1280, height);
    await js(win, `${row}.click()`);
    const chat = `document.querySelector('[data-current-session="${ownId}"]')`;
    const style = (value: string) => `!!${chat}?.querySelector('[data-transcript][data-chat-style="${value}"]')`;
    if (!(await waitInPage(win, style('simple'), 5_000))) return 'Personal did not make a Simple chat companion';

    // Detailed in Settings, then Simple chat again.
    const inSettings = async (value: 'simple' | 'detailed') => {
      await js(win, `${row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
      if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-companion-edit]')`, 2_000))) return 'its row has no Edit…';
      await js(win, `document.querySelector('[role=menu] [data-companion-edit]').click()`);
      const card = `document.querySelector('[data-settings-page="companions"] [data-companion-settings]')`;
      const choice = `${card}?.querySelector('[data-companion-chat-style="${value}"]')`;
      if (!(await waitInPage(win, `!!${choice}`, 5_000))) return 'Settings › Companions has no Chat style';
      await js(win, `${choice}.click()`);
      const save = `document.querySelector('[data-companion-settings-save]')`;
      if (!(await waitInPage(win, `!!${save} && !${save}.disabled`, 3_000))) return 'Chat style offers no Save';
      await js(win, `${choice}.scrollIntoView({ block: 'center' })`);
      if (value === 'simple') await deps.shotBoth('companion-settings-chat-style');
      await js(win, `${save}.click()`);
      await waitInPage(win, `!${save} || ${save}.disabled`, 5_000);
      await js(win, "document.querySelector('[data-close-settings]').click()");
      await waitInPage(win, "!document.querySelector('[data-settings]')", 3_000);
      return (await waitInPage(win, style(value), 5_000)) ? null : `saving ${value} in Settings did not change its chat`;
    };
    const switched = (await inSettings('detailed')) ?? (await inSettings('simple'));
    if (switched) return switched;

    // What its agent would have written: your question, two tools, its answer, then a job it starts.
    let at = Date.now() - 30 * 60_000;
    const record = (type: 'user' | 'assistant', content: unknown) => ({ type, uuid: randomUUID(), content, timestamp: new Date((at += 20_000)).toISOString() });
    const call = (tool: string, input: unknown, result: string, error = false) => {
      const id = `toolu_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
      return [record('assistant', [{ type: 'tool_use', id, name: tool, input }]), record('user', [{ type: 'tool_result', tool_use_id: id, content: result, ...(error ? { is_error: true } : {}) }])];
    };
    const say = (text: string) => record('assistant', [{ type: 'text', text }]);
    const question = record('user', 'My knee is sore after yesterday. Can I still do Thursday’s intervals?');
    const advice = say('Skip the hard ones. Two options for Thursday:\n\n- **Sweet spot**, 2×20 min\n- An easy hour, flat\n\nYour last three rides were long, so either is fine.');
    deps.live(ownId, [question, ...call('mcp__seshboard__read_notes', { path: 'knee.md' }, 'Sore since the 12th.'), ...call('mcp__strava__list_activities', {}, '3 rides'), record('assistant', [{ type: 'thinking', thinking: 'A sore knee: no VO2max.' }]), advice]);
    const bubble = (side: string, text: string) => `[...(${chat}?.querySelectorAll('[data-simple-bubble="${side}"]') ?? [])].some((b) => b.innerText.includes(${JSON.stringify(text)}))`;
    if (!(await waitInPage(win, `${bubble('you', 'My knee is sore')} && ${bubble('companion', 'Skip the hard ones')}`, 5_000))) return 'the conversation did not show as bubbles';
    const plain = `[...(${chat}?.querySelectorAll('[data-simple-line]') ?? [])].map((l) => l.querySelector('span').innerText)`;
    const line = (await js(win, `${plain}.join(' | ')`)) as string;
    if (line !== 'Looked at your notes and Strava') return `the run of tools reads ${JSON.stringify(line)}`;
    const chrome = `[...(${chat}?.querySelectorAll('[data-companion-inbox], [data-composer-chips], [data-activity-group], [data-tool-call], [data-companion-job-card], [data-thinking]') ?? [])].map((e) => Object.keys(e.dataset).join())`;
    const left = (await js(win, `${chrome}.join(' | ')`)) as string;
    if (left) return `Simple chat still shows ${left}`;

    // Details opens the turn under the reply, and closes again.
    await js(win, `${chat}.querySelector('[data-simple-details-toggle]').click()`);
    if (!(await waitInPage(win, `!!${chat}?.querySelector('[data-simple-details]')`, 3_000))) return 'Details did not open the turn';
    await deps.shotBoth('simple-chat-details');
    await js(win, `${chat}.querySelector('[data-simple-details-close]').click()`);
    if (!(await waitInPage(win, `!${chat}.querySelector('[data-simple-details]')`, 3_000))) return 'the turn’s details did not close';

    // A job: one line under the message that started it, never a card or a thread.
    const jobTitle = 'Update the coaching brief';
    deps.tool(ownId, 'start_session', { project: root, title: jobTitle, prompt: 'Put the knee in the brief.' });
    if (!(await until(() => tools('start_session').length > 0, 8_000))) return 'start_session did not answer';
    const answer = tools('start_session').at(-1)!.result;
    jobId = /as session (\S+?)[,.]/.exec(answer.text)?.[1] ?? '';
    if (answer.error || !jobId) return `start_session said: ${answer.text}`;
    at = Date.now() - 60_000;
    const asked = record('user', 'Take Thursday easier, and tell my coach about the knee.');
    const onIt = say('On it. I’ll let you know.');
    deps.live(ownId, [asked, ...call('mcp__seshboard__start_session', { project: root, title: jobTitle }, answer.text), onIt]);
    const job = `${chat}?.querySelector('[data-simple-job="${jobId}"]')`;
    if (!(await waitInPage(win, `${job}?.dataset.simpleJobState === 'running' && ${job}.innerText.trim() === '${jobTitle}…'`, 8_000))) return `its job's line reads ${JSON.stringify(await js(win, `[${job}?.dataset.simpleJobState, ${job}?.innerText]`))}`;
    if (!(await waitInPage(win, `!!(${chat}.querySelector('[data-message-key^="${onIt.uuid}"]')?.compareDocumentPosition(${job}) & Node.DOCUMENT_POSITION_FOLLOWING)`, 3_000))) return `its job’s line is not under the message that started it (${String(await js(win, `[...${chat}.querySelectorAll('[data-simple-bubble], [data-simple-job], [data-simple-line]')].map((e) => (e.dataset.messageKey ?? Object.keys(e.dataset)[0]) + ': ' + e.innerText.slice(0, 40)).join(' | ')`))})`;
    if (await js(win, `!!${chat}.querySelector('[data-companion-inbox], [data-companion-job-card], [data-companion-board]')`)) return 'a job card or the inbox shows in Simple chat';
    await deps.shotBoth('simple-chat');

    // The job asks: its card under its line, in plain words, with what it would do under Details.
    deps.host(jobId, root, 'needs-you', 'May I change the brief?');
    if (!(await waitInPage(win, `${job}?.dataset.simpleJobState === 'waiting' && !!${job}.querySelector('[data-job-tray-question], [data-permission-request], [data-job-ask]')`, 8_000))) return `the job's question is not under its line (${String(await js(win, `${job}?.outerHTML.slice(0, 400)`))})`;
    await deps.shotBoth('simple-chat-job-asks');
    deps.host(jobId, root, 'idle');
    await deps.endTurn(jobId, 'The brief has the knee in it.');
    deps.tool(ownId, 'set_thread_summary', { job: jobId, lines: ['The brief knows about your knee.'] });
    if (!(await waitInPage(win, `${job}?.dataset.simpleJobState === 'done' && ${job}.innerText.includes('The brief knows about your knee.') && !!${job}.querySelector('[data-simple-job-details]')`, 8_000))) return `the finished job's line reads ${JSON.stringify(await js(win, `[${job}?.dataset.simpleJobState, ${job}?.innerText]`))}`;

    // A question of its own: a bubble with chips, and a chip answers it.
    const ask = { question: 'Which one shall I put on Thursday?', choices: ['Sweet spot', 'Easy hour'] };
    deps.live(ownId, [say('Done, the plan takes your knee into account.'), ...call('mcp__seshboard__ask_user', ask, 'Asked.')]);
    deps.tool(ownId, 'ask_user', ask);
    const chips = `[...(${chat}?.querySelectorAll('[data-simple-choice]') ?? [])].map((c) => c.dataset.simpleChoice).join()`;
    if (!(await waitInPage(win, `${chips} === 'Sweet spot,Easy hour'`, 8_000))) return `its question's chips are ${JSON.stringify(await js(win, chips))}`;
    if ((await js(win, `[...${chat}.querySelectorAll('[data-simple-question]')].length`)) !== 1) return 'its question shows more than once';
    await deps.shotBoth('simple-chat-question');
    const sent = () => starts().filter((l) => l.kind === 'send' && l.sessionId === ownId).map((l) => l.text ?? '');
    await js(win, `${chat}.querySelector('[data-simple-choice="Sweet spot"]').click()`);
    if (!(await until(() => sent().some((text) => text.includes('Sweet spot')), 5_000))) return `the chip did not answer the question (${JSON.stringify(sent())})`;
    if (!(await waitInPage(win, `!${chat}.querySelector('[data-simple-choice]')`, 5_000))) return 'its chips stayed after the answer';

    // Details of the job: its thread beside the chat.
    await js(win, `${job}.querySelector('[data-simple-job-details]').click()`);
    if (!(await waitInPage(win, `!!${chat}?.querySelector('[data-companion-thread="${jobId}"]')`, 5_000))) return 'Details of the job did not open its thread';
    await deps.shotBoth('simple-chat-thread');
    return 'ok: Personal made a Simple chat companion and Settings switched it to Detailed and back; its chat is bubbles with one plain line for its tools, its job one line that ran, asked in place and finished, and a chip answered its question';
  } finally {
    win.setContentSize(width, height);
    if (jobId) deps.host(jobId, root, 'closed');
    await js(win, `[...document.querySelectorAll('[data-companion-dialog] button')].find((b) => b.innerText.trim() === 'Cancel')?.click()`).catch(() => {});
    if (ownId) {
      await js(win, `${row}?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
      if (await waitInPage(win, `!!document.querySelector('[role=menu] [data-companion-delete]')`, 2_000)) {
        await js(win, `document.querySelector('[role=menu] [data-companion-delete]').click()`);
        if (await waitInPage(win, `!!document.querySelector('[data-companion-delete-confirm]')`, 2_000)) await js(win, `document.querySelector('[data-companion-delete-confirm] [data-confirm]').click()`);
        await waitInPage(win, `!${row}`, 5_000);
      }
      deps.host(ownId, ownFolder, 'closed');
    }
    await deps.home();
  }
}
