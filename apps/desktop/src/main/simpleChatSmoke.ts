import type { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
 * and back. Its canvas, picked in New companion, opens beside the chat; a change it makes there shows as a card, whose
 * Show brings the panel back and whose Undo runs the canvas's undo action; with no room, the header has its button.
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
  let canvasDir = '';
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
    // The project's canvas is there before the project is picked: that is when the wizard reads the list.
    const fixture = process.env.SESHBOARD_SMOKE_LIST_CANVAS;
    if (!fixture || !existsSync(fixture)) return 'the list canvas of the smoke run is missing';
    canvasDir = join(root, '.seshboard', 'canvases', 'reading-list');
    mkdirSync(canvasDir, { recursive: true });
    copyFileSync(fixture, join(canvasDir, 'canvas.mjs'));
    await js(win, `${option}.click()`);
    await js(win, `document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await waitInPage(win, `!document.querySelector('[data-project-multi-search]')`, 2_000);
    // Its canvas: the project's, offered once the project is picked; Open it with the chat is on.
    if (!(await waitInPage(win, `!!${dialog}.querySelector('[data-companion-canvas-select]:not(:disabled)')`, 3_000))) return 'New companion has no field for its canvas';
    const select = `${dialog}.querySelector('[data-companion-canvas-select]')`;
    const listed = `[...document.querySelectorAll('[data-select-list] [data-option-value]')].find((o) => /reading-list/.test(o.dataset.optionValue))`;
    await js(win, `${select}.click()`);
    if (!(await waitInPage(win, `!!${listed}`, 5_000))) return 'New companion does not offer the project’s canvas';
    await js(win, `${listed}.click()`);
    if (!(await waitInPage(win, `${dialog}.querySelector('[data-companion-canvas]').dataset.companionCanvas === 'reading-list' && !!${dialog}.querySelector('[data-companion-canvas-open]')`, 2_000))) return 'picking its canvas did not take, with Open it with the chat';
    await deps.shotBoth('companion-new-canvas');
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

    if (!own.appendSystem.includes('reading-list')) return 'its session does not know which canvas is its own';
    win.setContentSize(1500, height);
    await js(win, `${row}.click()`);
    const chat = `document.querySelector('[data-current-session="${ownId}"]')`;
    const style = (value: string) => `!!${chat}?.querySelector('[data-transcript][data-chat-style="${value}"]')`;
    if (!(await waitInPage(win, style('simple'), 5_000))) return 'Personal did not make a Simple chat companion';

    // Its canvas opens with the chat, marked as its own; a canvas of a project asks before its first run.
    const panel = `${chat}?.querySelector('[data-canvas-panel="reading-list"]')`;
    if (!(await waitInPage(win, `${panel}?.dataset.canvasView === 'trust' && !!${panel}.querySelector('[data-its-canvas="${name}"]')`, 8_000))) return `its canvas did not open beside its chat (${String(await js(win, `${panel}?.dataset.canvasView ?? 'no panel'`))})`;
    await js(win, `${panel}.querySelector('[data-canvas-trust]').click()`);
    if (!(await waitInPage(win, `${panel}?.dataset.canvasView === 'page'`, 20_000))) return 'its canvas did not start';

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

    // A change to its canvas: the call's own answer, as a card in place of a line.
    const canvasCall = async (action: string, input?: unknown) => {
      const before = tools('canvas_action').length;
      deps.tool(ownId, 'canvas_action', { canvas: 'reading-list', action, ...(input ? { input } : {}) });
      return (await until(() => tools('canvas_action').length > before, 10_000)) ? tools('canvas_action').at(-1)!.result : null;
    };
    const onList = async (title: string) => ((await canvasCall('list'))?.text ?? '').includes(JSON.stringify(title));
    const add = { title: 'Project Hail Mary' };
    const done = await canvasCall('add_item', add);
    if (!done || done.error || !done.text.includes('"changed"')) return `add_item answered ${done?.text ?? 'nothing'}`;
    at = Date.now() - 5_000;
    const changeRecords = call('mcp__seshboard__canvas_action', { canvas: 'reading-list', action: 'add_item', input: add }, done.text);
    deps.live(ownId, [record('user', 'Sweet spot it is. And put Project Hail Mary on my list, for the rest day.'), ...changeRecords, say('Done. It is on your list.')]);
    const card = `${chat}?.querySelector('[data-canvas-change-card]')`;
    if (!(await waitInPage(win, `${card}?.innerText.includes('Added a book to Reading list') && !${card}.querySelector('[data-canvas-change-before]') && ${card}.querySelector('[data-canvas-change-after]')?.innerText === 'Project Hail Mary'`, 5_000))) return `the change shows no card (${String(await js(win, `${card}?.innerText ?? 'none'`))})`;
    if (!(await waitInPage(win, `${panel}?.querySelector('[data-its-canvas-updated]')?.dataset.itsCanvasUpdated === 'now'`, 3_000))) return 'the panel does not say the companion just updated it';
    await deps.shotBoth('simple-chat-canvas');
    // What the canvas puts in a message box lands in the companion's.
    await js(win, `${chat}.querySelector('textarea[data-composer]').focus()`);
    await canvasCall('ask');
    if (!(await waitInPage(win, `${chat}.querySelector('textarea[data-composer]').value.includes('Is Emma a long read?')`, 5_000))) return 'what the canvas composed did not reach its message box';
    await setFieldValue(win, `[data-current-session="${ownId}"] textarea[data-composer]`, '');
    // Closed, it stays closed; Show brings it back and runs the canvas's show action.
    await js(win, `${panel}.querySelector('[data-canvas-close]').click()`);
    if (!(await waitInPage(win, `!${panel}`, 3_000))) return 'its canvas did not close';
    await js(win, `${card}.querySelector('[data-canvas-change-show]').click()`);
    if (!(await waitInPage(win, `${panel}?.dataset.canvasView === 'page'`, 10_000))) return 'Show did not bring its canvas back';
    let marked = false;
    for (let i = 0; i < 20 && !marked; i++) marked = /"shown":\s*"project-hail-mary"/.test((await canvasCall('list'))?.text ?? '');
    if (!marked) return 'Show did not run the canvas’s show action';
    // Undo runs the canvas's undo action, and the card says so.
    await js(win, `${card}.querySelector('[data-canvas-change-undo]').click()`);
    if (!(await waitInPage(win, `${card}?.dataset.canvasChangeState === 'undone' && !${card}.querySelector('[data-canvas-change-undo]')`, 8_000))) return 'Undo did not mark the card';
    if (await onList(add.title)) return 'after Undo, the book is still on the list';
    await deps.shotBoth('simple-chat-canvas-undone');

    // No room for both: the header has the canvas's button, a change while it is closed puts a dot on it, and it opens over the chat.
    await js(win, `${panel}.querySelector('[data-canvas-close]').click()`);
    win.setContentSize(1000, height);
    const button = `${chat}?.querySelector('[data-its-canvas-button="reading-list"]')`;
    if (!(await waitInPage(win, `!!${button}`, 3_000))) return 'with no room, the header has no button for its canvas';
    const rename = { id: 'emma', title: 'Emma, the illustrated one' };
    const again = await canvasCall('rename_item', rename);
    at = Date.now();
    deps.live(ownId, call('mcp__seshboard__canvas_action', { canvas: 'reading-list', action: 'rename_item', input: rename }, again?.text ?? ''));
    if (!(await waitInPage(win, `!!${chat}?.querySelector('[data-its-canvas-news]') && !${panel}`, 5_000))) return 'a change while its canvas was closed put no dot on its button';
    if (!(await waitInPage(win, `[...${chat}.querySelectorAll('[data-canvas-change-card]')].at(-1)?.querySelector('[data-canvas-change-before]')?.innerText.endsWith('Emma') === true`, 3_000))) return 'an edit’s card does not show the old value';
    await deps.shotBoth('simple-chat-narrow');
    await js(win, `${button}.click()`);
    if (!(await waitInPage(win, `!!${panel} && !!${chat}.querySelector('[data-narrow-panel]') && !${chat}.querySelector('[data-its-canvas-news]')`, 5_000))) return 'its button did not open the canvas over the chat';
    await deps.shot('simple-chat-narrow-canvas.png');
    await js(win, `${button}.click()`);
    if (!(await waitInPage(win, `!${panel}`, 3_000))) return 'its button did not go back to the chat';
    win.setContentSize(1500, height);

    // Details of the job: its thread beside the chat.
    if (!(await waitInPage(win, `!!${job}?.querySelector('[data-simple-job-details]')`, 5_000))) return `back from its canvas, the chat lost the job’s line (${String(await js(win, `[...${chat}.querySelectorAll('[data-simple-bubble], [data-simple-job], [data-simple-line]')].map((e) => e.innerText.slice(0, 40)).join(' | ')`))})`;
    await js(win, `${job}.querySelector('[data-simple-job-details]').click()`);
    if (!(await waitInPage(win, `!!${chat}?.querySelector('[data-companion-thread="${jobId}"]')`, 5_000))) return 'Details of the job did not open its thread';
    await deps.shotBoth('simple-chat-thread');
    return 'ok: Personal made a Simple chat companion and Settings switched it to Detailed and back; its chat is bubbles with one plain line for its tools, its job one line that ran, asked in place and finished, a chip answered its question, and its canvas opened beside it, showed its change as a card with Show and Undo, and went behind a button with no room';
  } finally {
    win.setContentSize(width, height);
    if (jobId) deps.host(jobId, root, 'closed');
    if (canvasDir) rmSync(canvasDir, { recursive: true, force: true });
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

/**
 * A companion in Simple chat on another computer: the made-up computer gets Coach (scripts/demo-coach.ts) for this
 * check. Its chat here is the same bubbles and plain lines, its canvas's change without Show or Undo, the job that
 * waits with its card in plain words and the exact request under Details, and a chip answers its question there. Null
 * when it all worked, else what went wrong.
 */
export async function remoteSimpleChatCheck(win: BrowserWindow, computerId: string, shotBoth: (name: string) => Promise<void>): Promise<string | null> {
  const link = process.env.SESHBOARD_SMOKE_COMPUTER_LINK;
  if (!link) return null;
  const coachFile = join(dirname(link), 'simple-chat');
  const row = `document.querySelector('[data-companion-remote-row="Coach"][data-companion-computer=${JSON.stringify(computerId)}]')`;
  writeFileSync(coachFile, '');
  try {
    if (!(await waitInPage(win, `!!${row}`, 8_000))) return 'the other computer’s Coach has no row in the sidebar';
    await js(win, `${row}.click()`);
    const chat = `document.querySelector('[data-chat-style="simple"]')`;
    if (!(await waitInPage(win, `!!document.querySelector('[data-remote-header][data-companion-header="Coach"]') && !!${chat}?.querySelector('[data-simple-bubble="you"]') && !!${chat}.querySelector('[data-simple-question]')`, 8_000))) return 'Coach on Smoke Mac did not open in Simple chat';
    const lines = (await js(win, `[...${chat}.querySelectorAll('[data-simple-line]')].map((l) => l.innerText.trim().split('\\n')[0])`)) as string[];
    if (lines.join('|') !== 'Looked at your notes and Strava') return `what Coach on Smoke Mac did reads ${JSON.stringify(lines)}`;
    const chrome = (await js(win, `['[data-remote-tools]', '[data-companion-inbox]', '[data-job-tray]', '[data-inbox-view]', '[data-composer-tray]'].filter((s) => [...document.querySelectorAll(s)].some((e) => e.offsetWidth))`)) as string[];
    if (chrome.length) return `Simple chat on Smoke Mac still shows ${chrome.join(', ')}`;
    if (!(await js(win, `!!${chat}.querySelector('[data-canvas-change-card]') && !${chat}.querySelector('[data-canvas-change-show], [data-canvas-change-undo]')`))) return 'the canvas’s change on Smoke Mac shows no card, or one with Show or Undo';
    const jobs = (await js(win, `[...${chat}.querySelectorAll('[data-simple-job]')].map((j) => j.dataset.simpleJobState)`)) as string[];
    if (jobs.join() !== 'done,waiting') return `Coach’s jobs on Smoke Mac stand at ${JSON.stringify(jobs)}`;
    const waits = `${chat}?.querySelector('[data-simple-job-state="waiting"]')`;
    if (!(await waitInPage(win, `${waits}?.innerText.includes('May I look this up online?') && !${waits}.innerText.includes('routes.example')`, 3_000))) return `its job that waits reads ${String(await js(win, `${waits}?.innerText ?? 'nothing'`))}`;
    await shotBoth('simple-chat-other-computer');
    await js(win, `${waits}.querySelector('[data-permission-details]').click()`);
    if (!(await waitInPage(win, `${waits}?.querySelector('[data-permission-exact]')?.innerText.includes('https://routes.example/flat-60k')`, 2_000))) return 'Details on its job’s card do not show the exact address';
    await js(win, `${chat}.querySelector('[data-simple-choice="Two hours"]').click()`);
    if (!(await waitInPage(win, `!${chat}?.querySelector('[data-simple-choice]') && ${chat}.innerText.includes('Two hours it is.')`, 5_000))) return 'a chip did not answer Coach’s question on Smoke Mac';
    return null;
  } finally {
    rmSync(coachFile, { force: true });
    await waitInPage(win, `!${row}`, 5_000);
  }
}
