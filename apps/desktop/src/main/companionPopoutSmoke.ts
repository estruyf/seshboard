import { rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BrowserWindow } from 'electron';
import { companionRow, js, lines, makePersonal, removeCompanion, sameBubbleWidth, setChatStyle, transcriptWriter, type Answered, type MadeCompanion, type Started } from './companionSmokeParts.ts';
import type { CompanionsSmoke } from './companionsSmoke.ts';
import { setFieldValue, until, waitInPage } from './pageDriver.ts';
import { checkLinks } from './threadsSmoke.ts';

// The smoke steps of a companion in a window of its own: Detailed, Simple chat, and one on another computer. Each is the
// whole companion there, beside the main window. Everything runs on stand-ins, as the companions steps do.

export interface PopoutSmoke {
  popoutOf(sessionId: string): BrowserWindow | undefined;
  /** The page acts as focused while another app keeps the focus. */
  focus(win: BrowserWindow): Promise<void>;
  /** A picture of a window in light and in dark. */
  shotBothOf(win: BrowserWindow, name: string): Promise<void>;
}

/** Presses the header's Pop out session, and gives the window once it shows the chat and the main window no longer does. */
async function popOutChat(win: BrowserWindow, deps: PopoutSmoke, id: string): Promise<BrowserWindow | string> {
  const chat = `document.querySelector('[data-current-session="${id}"]')`;
  if (!(await waitInPage(win, `!!${chat}?.querySelector('[data-open-in-new-window]')`, 5_000))) return 'its header has no Pop out session';
  await js(win, `${chat}.querySelector('[data-open-in-new-window]').click()`);
  if (!(await until(() => !!deps.popoutOf(id), 5_000))) return 'its window did not open';
  const pop = deps.popoutOf(id)!;
  await deps.focus(pop);
  if (!(await waitInPage(pop, `!!${chat}?.querySelector('[data-move-to-main-window]') && !!${chat}.querySelector('[data-close-window]')`, 20_000))) return 'its window does not show its chat';
  if (!(await waitInPage(win, `!${chat}`, 5_000))) return 'the main window still shows its chat';
  return pop;
}

/** Move back to main window: the chat is in a pane there, and its window is gone. */
async function moveBack(win: BrowserWindow, deps: PopoutSmoke, pop: BrowserWindow, id: string): Promise<boolean> {
  await js(pop, `document.querySelector('[data-move-to-main-window]').click()`);
  return (await until(() => !deps.popoutOf(id), 5_000)) && waitInPage(win, `!!document.querySelector('[data-current-session="${id}"] [data-transcript]')`, 8_000);
}

/** The sideways overflow of a window's page and of the chat's header, in pixels. */
const overflow = `(() => { const h = document.querySelector('[data-companion-header]'); const last = [...h.querySelectorAll('button')].filter((b) => b.offsetWidth).map((b) => b.getBoundingClientRect().right); return Math.max(document.documentElement.scrollWidth - innerWidth, Math.max(...last) - innerWidth); })()`;

/**
 * companions: "Piper" in Detailed goes to its own window with a thread open and words in its box. There it has its
 * header, the three tabs and that thread, with Side, Half and Full; a permission shows in both places and Allow in the
 * thread settles it everywhere, sent once. Its Settings open in the main window on it, a new Chat style shows there at
 * once, and a thread asked for in the main window opens there. It is the same after a reload and back in the main
 * window; paused it says so, and deleted its window goes on as a plain session.
 */
export async function runCompanionWindowStep(win: BrowserWindow, deps: CompanionsSmoke & PopoutSmoke): Promise<string> {
  if (!process.env.SESHBOARD_SMOKE_DEMO) return 'ok: skipped, it starts a session in a listed project, so only in the demo home (npm run smoke:demo)';
  const name = 'Piper';
  const row = companionRow(name);
  const made: MadeCompanion = { name, ownId: '', ownFolder: '', root: '', canvasDir: '' };
  const tools = (tool: string) => lines<Answered>(deps.logs.tools).filter((a) => a.sessionId === made.ownId && a.tool === tool);
  const [width, height] = win.getContentSize() as [number, number];
  const beforeStarts = lines(deps.logs.starts).length;
  const sent = () => lines<Started>(deps.logs.starts).slice(beforeStarts).filter((l) => l.kind === 'send' && l.sessionId === made.ownId).map((l) => l.text ?? '');
  let job = '';
  try {
    const own = await makePersonal(win, deps, made);
    if (typeof own === 'string') return own;
    const { ownId, root } = made;
    win.setContentSize(1500, 860);
    await js(win, `${row}.click()`);
    const chat = `document.querySelector('[data-current-session="${ownId}"]')`;
    if (!(await waitInPage(win, `!!${chat}`, 5_000))) return 'its row did not open its chat';
    const switched = await setChatStyle(win, deps, made, 'detailed');
    if (switched) return switched;
    await waitInPage(win, `!!${chat}?.querySelector('[data-canvas-panel] [data-canvas-close]')`, 8_000);
    await js(win, `${chat}?.querySelector('[data-canvas-panel] [data-canvas-close]')?.click()`);

    // A request that started a session: a thread, opened, with words in the main box.
    const { record, call, say, from } = transcriptWriter();
    from(20 * 60_000);
    deps.tool(ownId, 'start_session', { project: root, title: 'Tune the organ pipes', prompt: 'Do it.' });
    if (!(await until(() => tools('start_session').length > 0, 8_000))) return 'start_session did not answer';
    const started = tools('start_session').at(-1)!.result;
    job = /as session (\S+?)[,.]/.exec(started.text)?.[1] ?? '';
    if (!job) return `start_session said: ${started.text}`;
    const request = record('user', 'The low pipes are flat. Get them tuned.');
    deps.live(ownId, [request, ...call('mcp__seshboard__start_session', { project: root, title: 'Tune the organ pipes' }, started.text), say('On it: a session looks at the low pipes.')]);
    deps.host(ownId, made.ownFolder, 'idle');
    const replies = `${chat}?.querySelector('[data-message-frame="chat"][data-message-of^="${request.uuid}"] [data-thread-foot] [data-thread-replies]')`;
    if (!(await waitInPage(win, `!!${replies}`, 8_000))) return 'the request has no thread';
    await js(win, `${replies}.click()`);
    const pane = `${chat}?.querySelector('[data-companion-thread]')`;
    if (!(await waitInPage(win, `!!${pane}?.querySelector('textarea[data-composer]')`, 5_000))) return 'the thread did not open';
    const mainBox = `[data-current-session="${ownId}"] [data-composer]:not([data-companion-thread-composer] *):is(textarea)`;
    const threadBox = `[data-current-session="${ownId}"] [data-companion-thread-composer] textarea[data-composer]`;
    await setFieldValue(win, mainBox, 'Also the pedals');
    await setFieldValue(win, threadBox, 'Start with the lowest');
    const typed = `document.querySelector(${JSON.stringify(mainBox)})?.value === 'Also the pedals' && document.querySelector(${JSON.stringify(threadBox)})?.value === 'Start with the lowest'`;

    // Its own window: the companion, not a plain session, with the thread and the words as they were.
    const out = await popOutChat(win, deps, ownId);
    if (typeof out === 'string') return out;
    const pop = out;
    pop.setContentSize(1200, 820);
    const head = `document.querySelector('[data-companion-header="${name}"]')`;
    const detailed = `!!${chat}?.querySelector('[data-transcript][data-chat-style="detailed"]')`;
    if (!(await waitInPage(pop, `!!${head} && ${detailed} && ['waiting', 'overview'].every((t) => !!document.querySelector('[data-companion-tab="' + t + '"]'))`, 8_000))) return `its window shows a plain session (${String(await js(pop, `JSON.stringify({ header: !!${head}, style: ${chat}?.querySelector('[data-transcript]')?.dataset.chatStyle ?? null, tabs: document.querySelectorAll('[data-companion-tab]').length })`))})`;
    if (!(await waitInPage(pop, `!!${pane}`, 5_000))) return 'the open thread did not go with it';
    if (!(await waitInPage(pop, typed, 5_000))) return `what was typed did not go with it (${String(await js(pop, `JSON.stringify([...document.querySelectorAll('textarea')].map((t) => t.value))`))})`;
    const size = (one: string) => `${pane}?.querySelector('[data-panel-size="${one}"]')`;
    await js(pop, `${size('full')}?.click()`);
    if (!(await waitInPage(pop, `${pane}?.dataset.companionThreadMode === 'full'`, 3_000))) return 'Full did not fill its window with the thread';
    await js(pop, `${size('half')}.click()`);
    if (!(await waitInPage(pop, `${pane}?.dataset.companionThreadMode === 'beside' && ${size('half')}?.getAttribute('aria-checked') === 'true'`, 3_000))) return 'Half did not put the thread beside Messages';
    await js(pop, `${size('side')}.click()`);
    await waitInPage(pop, `${size('side')}?.getAttribute('aria-checked') === 'true'`, 3_000);

    // You reply in the thread, and it asks: the card is in the thread and one line in Messages. An answer there settles
    // both and its row here, and is sent once.
    await js(pop, `document.querySelector(${JSON.stringify(threadBox)}).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
    if (!(await until(() => sent().some((t) => t.includes('Start with the lowest')), 5_000))) return 'the reply in the thread was not sent from its window';
    if (sent().length !== 1) return `one reply in its window was sent ${sent().length} times`;
    await setFieldValue(pop, threadBox, 'Then the middle');
    from(2 * 60_000);
    deps.live(ownId, [record('user', sent()[0]!), say('The lowest first, with [the tuning table](https://example.com/pipes).')]);
    deps.host(ownId, made.ownFolder, 'running');
    if (!(await waitInPage(pop, `${pane}?.innerText.includes('The lowest first')`, 5_000))) return 'its answer is not in the thread in its window';
    const links = await checkLinks(pop, deps, chat, `${pane}?.querySelector('a[href="https://example.com/pipes"]')`, 'https://example.com/pipes');
    if (links) return `in its window, ${links}`;
    const card = `${pane}?.querySelector('[data-thread-ask] [data-permission-request]')`;
    const cards = `document.querySelectorAll('[data-permission-request], [data-ask-compact]').length`;
    const before = tools('start_orchestrator').length;
    deps.tool(ownId, 'start_orchestrator', { project: root, goal: 'Tune every rank' });
    if (!(await waitInPage(pop, `!!${card} && !!${chat}.querySelector('[data-ask-compact]')`, 8_000))) return 'its request is not a card in the thread and a line in Messages in its window';
    if (!(await waitInPage(win, `${row}?.dataset.companionState === 'needs-you'`, 5_000))) return `in the main window its row says ${String(await js(win, `${row}?.dataset.companionState`))} while it asks`;
    await deps.shotBothOf(pop, 'companion-window-detailed');
    await deps.shotBoth('companion-window-detailed-main');
    pop.setContentSize(480, 700);
    await waitInPage(pop, `innerWidth <= 480`, 3_000);
    if (((await js(pop, overflow)) as number) > 1) return `at 480px its header runs ${String(await js(pop, overflow))}px past its window`;
    await deps.shotBothOf(pop, 'companion-window-detailed-narrow');
    pop.setContentSize(1200, 820);
    await waitInPage(pop, `innerWidth >= 1100 && !!${card}`, 3_000);
    await js(pop, `(() => { const no = ${card}.querySelector('[data-permission-deny]'); no.click(); no.click(); })()`);
    if (!(await waitInPage(pop, `${cards} === 0`, 5_000))) return 'an answer in its window left a card there';
    if (!(await waitInPage(win, `${row}?.dataset.companionState !== 'needs-you'`, 5_000))) return 'answered in its window, its row in the main window still says it needs you';
    if (!(await until(() => tools('start_orchestrator').length > before, 5_000)) || tools('start_orchestrator').length !== before + 1) return `one answer reached the tool ${tools('start_orchestrator').length - before} times`;

    // Settings in its ⋯ menu: the main window's, on this companion. A new style shows in its window at once, and back.
    const menu = async (item: string) => {
      await js(pop, `document.querySelector('[data-companion-menu]').click()`);
      if (!(await waitInPage(pop, `!!document.querySelector('[role=menu] [${item}]')`, 3_000))) return false;
      await js(pop, `document.querySelector('[role=menu] [${item}]').click()`);
      return true;
    };
    if (!(await menu('data-companion-menu-settings'))) return 'its menu has no Settings';
    const card2 = `document.querySelector('[data-settings-page="companions"] [data-companion-settings]')`;
    if (!(await waitInPage(win, `!!${card2} && ${card2}.innerText.includes('${name}')`, 8_000))) return 'Settings did not open on it in the main window';
    for (const style of ['simple', 'detailed']) {
      await js(win, `${card2}.querySelector('[data-companion-chat-style="${style}"]').click()`);
      if (!(await waitInPage(win, `document.querySelector('[data-companion-settings-save]')?.disabled === false`, 3_000))) return 'Chat style offers no Save';
      await js(win, `document.querySelector('[data-companion-settings-save]').click()`);
      if (!(await waitInPage(pop, `!!${chat}?.querySelector('[data-transcript][data-chat-style="${style}"]')`, 5_000))) return `saved as ${style}, its window still shows the other style`;
    }
    await js(win, "document.querySelector('[data-close-settings]').click()");
    if (!(await menu('data-companion-menu-phone-app')) || !(await waitInPage(pop, `!!document.querySelector('[data-companion-app-dialog]')`, 3_000))) return 'Use as an app on your phone did nothing in its window';
    await js(pop, `document.querySelector('[data-companion-app-dialog]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    if (!(await waitInPage(pop, `!document.querySelector('[data-companion-app-dialog]')`, 3_000))) return 'Esc did not close the phone dialog';
    // Paused from there, both windows say so, and it can go on again.
    const state = `${head}?.querySelector('[data-companion-state]')?.innerText ?? ''`;
    if (!(await menu('data-companion-menu-pause')) || !(await waitInPage(pop, `/paused/i.test(${state})`, 5_000))) return `paused, its header reads ${JSON.stringify(await js(pop, state))}`;
    if (!(await menu('data-companion-menu-pause')) || !(await waitInPage(pop, `!/paused/i.test(${state})`, 5_000))) return 'resumed, its header still says paused';

    // Loaded again, it is as it was; moved back, so is the main window.
    if (!(await waitInPage(pop, `!!${pane}`, 5_000))) return 'the change of style closed its thread';
    pop.webContents.reload();
    if (!(await waitInPage(pop, `!!${head} && ${detailed} && !!${pane}`, 20_000))) return 'loaded again, its window does not show the companion with its thread';
    if (!(await waitInPage(pop, typed.replace('Start with the lowest', 'Then the middle'), 5_000))) return 'loaded again, its window lost what was typed';
    await setFieldValue(pop, threadBox, 'Start with the highest');
    if (!(await moveBack(win, deps, pop, ownId))) return 'Move back did not show its chat in the main window';
    if (!(await waitInPage(win, `!!${pane} && document.querySelector(${JSON.stringify(threadBox)})?.value === 'Start with the highest' && document.querySelector(${JSON.stringify(mainBox)})?.value === 'Also the pedals'`, 5_000))) return `back in the main window, its thread or the words are gone (${String(await js(win, `JSON.stringify([!!${pane}, ...[...${chat}.querySelectorAll('textarea')].map((t) => t.value)])`))})`;
    await setFieldValue(win, mainBox, '');
    await setFieldValue(win, threadBox, '');
    await js(win, `${pane}.querySelector('[data-companion-thread-close]').click()`);
    await waitInPage(win, `!${pane}`, 3_000);

    // A thread asked for in the main window opens where the chat is, and a deleted companion leaves a plain session.
    const again = await popOutChat(win, deps, ownId);
    if (typeof again === 'string') return `a second time, ${again}`;
    if (!(await waitInPage(again, `!!${head} && !${pane}`, 8_000))) return 'a second time, its window does not show it with the thread closed';
    // The job asks: its companion's sidebar row in the main window goes to its thread, in the chat's window.
    deps.host(ownId, made.ownFolder, 'idle');
    deps.host(job, root, 'needs-you', 'Tune the pedals too?');
    const needs = `document.querySelector('[data-companion-needs="${job}"]')`;
    if (!(await waitInPage(win, `!!${needs}`, 8_000))) return 'its row in the main window does not say its job asks';
    await js(win, `${needs}.click()`);
    if (!(await waitInPage(again, `!!${pane}`, 5_000))) return 'its job’s question, opened from the main window, did not open the thread in its window';
    if (await js(win, `!!${chat}`)) return 'its job’s question opened its chat in the main window too';
    deps.host(job, root, 'idle');
    await removeCompanion(win, deps, made);
    if (!(await waitInPage(again, `!document.querySelector('[data-companion-header]') && !!${chat}?.querySelector('[data-session-header]')`, 8_000))) return 'deleted, its window still shows the companion';
    again.close();
    if (!(await until(() => !deps.popoutOf(ownId), 5_000))) return 'its window did not close';
    made.ownId = '';
    return 'ok: in its own window it has its header, tabs, thread with Side, Half and Full, and what was typed; an answer there counts once and clears its row here; Settings opens here on it and its style changes there at once; the phone dialog and Pause work; a reload and Move back keep the thread and the words; deleted, it is a plain session';
  } finally {
    if (made.ownId) deps.popoutOf(made.ownId)?.close();
    await js(win, "document.querySelector('[data-close-settings]')?.click()").catch(() => {});
    win.setContentSize(width, height);
    if (made.ownId) deps.host(made.ownId, made.ownFolder, 'idle');
    if (job) deps.host(job, made.root, 'closed');
    await removeCompanion(win, deps, made);
    await deps.home();
  }
}

/**
 * companions: "Cleo" in Simple chat in its own window: bubbles, its canvas beside them, the message you reply to and your
 * words with it, its question's chips, of which one answers it once, and what its job asks under the job's line.
 */
export async function runSimpleCompanionWindowStep(win: BrowserWindow, deps: CompanionsSmoke & PopoutSmoke): Promise<string> {
  if (!process.env.SESHBOARD_SMOKE_DEMO) return 'ok: skipped, it starts a job in a listed project, so only in the demo home (npm run smoke:demo)';
  const name = 'Cleo';
  const made: MadeCompanion = { name, ownId: '', ownFolder: '', root: '', canvasDir: '' };
  const beforeStarts = lines(deps.logs.starts).length;
  const sent = () => lines<Started>(deps.logs.starts).slice(beforeStarts).filter((l) => l.kind === 'send' && l.sessionId === made.ownId).map((l) => l.text ?? '');
  const tools = (tool: string) => lines<Answered>(deps.logs.tools).filter((a) => a.sessionId === made.ownId && a.tool === tool);
  const [width, height] = win.getContentSize() as [number, number];
  let job = '';
  try {
    const own = await makePersonal(win, deps, made);
    if (typeof own === 'string') return own;
    const { ownId, root } = made;
    win.setContentSize(1500, 860);
    await js(win, `${companionRow(name)}.click()`);
    const chat = `document.querySelector('[data-current-session="${ownId}"]')`;
    const panel = `${chat}?.querySelector('[data-canvas-panel="reading-list"]')`;
    // Trusted already when the Simple chat step ran before this one.
    if (!(await waitInPage(win, `!!${panel}?.querySelector('[data-canvas-trust]') || ${panel}?.dataset.canvasView === 'page'`, 8_000))) return 'its canvas did not open beside its chat';
    await js(win, `${panel}.querySelector('[data-canvas-trust]')?.click()`);
    if (!(await waitInPage(win, `${panel}?.dataset.canvasView === 'page'`, 20_000))) return 'its canvas did not start';
    const { record, say, call, from } = transcriptWriter();
    from(20 * 60_000);
    const advice = say('Read the short one first.');
    deps.live(ownId, [record('user', 'What shall I read this week?'), advice]);
    const bubble = (text: string) => `[...(${chat}?.querySelectorAll('[data-simple-bubble]') ?? [])].find((b) => b.innerText.includes(${JSON.stringify(text)}))`;
    if (!(await waitInPage(win, `!!${bubble('Read the short one')}`, 5_000))) return 'the conversation did not show as bubbles';
    await js(win, `${bubble('Read the short one')}.closest('[data-chat-row], [data-index], [data-item-kind]').querySelector('[data-simple-reply]').click()`);
    const box = `[data-current-session="${ownId}"] textarea[data-composer]`;
    const strip = `document.querySelector('[data-reply-strip]')`;
    if (!(await waitInPage(win, `!!${strip}`, 3_000))) return 'Reply put no message over the box';
    await setFieldValue(win, box, 'Which one is that?');

    const out = await popOutChat(win, deps, ownId);
    if (typeof out === 'string') return out;
    const pop = out;
    pop.setContentSize(1200, 820);
    if (!(await waitInPage(pop, `!!document.querySelector('[data-companion-header="${name}"]') && !!${chat}?.querySelector('[data-transcript][data-chat-style="simple"]') && !!${bubble('Read the short one')}`, 8_000))) return `its window is not a Simple chat (${String(await js(pop, `${chat}?.querySelector('[data-transcript]')?.dataset.chatStyle ?? 'no style'`))})`;
    if (!(await waitInPage(pop, `${strip}?.innerText.includes('Read the short one') && document.querySelector(${JSON.stringify(box)})?.value === 'Which one is that?'`, 5_000))) return 'the message you reply to, or your words, did not go with it';
    if (!(await waitInPage(pop, `${panel}?.dataset.canvasView === 'page'`, 20_000))) return `its canvas is not beside it in its window (${String(await js(pop, `${panel}?.dataset.canvasView ?? 'no panel'`))})`;
    await js(pop, `document.querySelector(${JSON.stringify(box)}).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
    if (!(await until(() => sent().some((t) => t.includes('Which one is that?')), 5_000))) return 'the reply was not sent from its window';
    const reply = sent().find((t) => t.includes('Which one is that?'))!;
    if (!reply.includes(advice.uuid)) return `the reply went out as ${JSON.stringify(reply)}`;
    from(4 * 60_000);

    // Its question: a chip in its window answers it, once.
    const ask = { question: 'Shall I put it on the list, right above the long one, so that it is the first thing you see when you open your canvas on Friday evening?', choices: ['Yes please', 'Not now'] };
    deps.live(ownId, [record('user', reply), say('The one about lighthouses. It is short, the chapters stand on their own, and you can finish it in two evenings before you start on the long one.'), ...call('mcp__seshboard__ask_user', ask, 'Asked.')]);
    deps.tool(ownId, 'ask_user', ask);
    const chip = `${chat}?.querySelector('[data-simple-choice="Yes please"]')`;
    if (!(await waitInPage(pop, `!!${chip}`, 8_000))) return 'its question shows no chips in its window';
    await deps.shotBothOf(pop, 'companion-window-simple');
    await deps.shotBoth('companion-window-simple-main');
    pop.setContentSize(480, 700);
    await waitInPage(pop, `innerWidth <= 480`, 3_000);
    if (((await js(pop, overflow)) as number) > 1) return `at 480px its header runs ${String(await js(pop, overflow))}px past its window`;
    const uneven = await sameBubbleWidth(pop, chat, 'The one about lighthouses', 'Shall I put it on the list');
    if (uneven) return `in its own window, ${uneven}`;
    await deps.shotBothOf(pop, 'companion-window-simple-narrow');
    pop.setContentSize(1200, 820);
    await waitInPage(pop, `innerWidth >= 1100 && !!${chip}`, 3_000);
    await js(pop, `(() => { const c = ${chip}; c.click(); c.click(); })()`);
    if (!(await waitInPage(pop, `!${chip}`, 5_000)) || !(await until(() => sent().some((t) => t.includes('Yes please')), 5_000))) return 'a chip in its window did not answer its question';
    if (sent().filter((t) => t.includes('Yes please')).length !== 1) return `the chip was sent ${sent().filter((t) => t.includes('Yes please')).length} times`;

    // A job that asks: its card is under its line there, and an answer settles it.
    deps.tool(ownId, 'start_session', { project: root, title: 'Order the book', prompt: 'Do it.' });
    if (!(await until(() => tools('start_session').length > 0, 8_000))) return 'start_session did not answer';
    const answer = tools('start_session').at(-1)!.result;
    job = /as session (\S+?)[,.]/.exec(answer.text)?.[1] ?? '';
    if (!job) return `start_session said: ${answer.text}`;
    from(60_000);
    deps.live(ownId, [record('user', 'Order it.'), ...call('mcp__seshboard__start_session', { project: root, title: 'Order the book' }, answer.text), say('On it.')]);
    deps.host(job, root, 'needs-you');
    const line = `${chat}?.querySelector('[data-simple-job="${job}"]')`;
    if (!(await waitInPage(pop, `!!${line}?.querySelector('[data-permission-allow]')`, 8_000))) return `its job's card is not under its line in its window (${JSON.stringify(await js(pop, `${line}?.innerText ?? 'no line'`))})`;
    await js(pop, `${line}.querySelector('[data-permission-allow]').click()`);
    if (!(await waitInPage(pop, `!${line}?.querySelector('[data-permission-request]')`, 5_000))) return 'Allow in its window left the card';
    if (!(await moveBack(win, deps, pop, ownId))) return 'Move back did not show its chat in the main window';
    if (!(await waitInPage(win, `!!${chat}?.querySelector('[data-transcript][data-chat-style="simple"]') && !${chat}.querySelector('[data-permission-request], [data-simple-choice]') && !!${panel}`, 8_000))) return 'back in the main window, an answered card is there again, or its canvas is gone';
    return 'ok: in its own window it is bubbles with its canvas beside them; the message you replied to and your words went along, a chip answered its question once, its job’s card was answered under its line, and back in the main window nothing asks again';
  } finally {
    if (made.ownId) deps.popoutOf(made.ownId)?.close();
    win.setContentSize(width, height);
    if (job) deps.host(job, made.root, 'closed');
    await removeCompanion(win, deps, made);
    await deps.home();
  }
}

/**
 * other computers: Coach, a companion there in Simple chat, in its own window here: its header, bubbles, its canvas and
 * the browser open in that window, what you typed goes along there and back, and a chip answers its question.
 */
export async function runRemoteCompanionWindowStep(win: BrowserWindow, computerId: string, deps: PopoutSmoke): Promise<string> {
  const link = process.env.SESHBOARD_SMOKE_COMPUTER_LINK;
  if (!link) return 'ok: skipped, no second computer (run through npm run smoke)';
  const coachFile = join(dirname(link), 'simple-chat');
  const row = `document.querySelector('[data-companion-remote-row="Coach"][data-companion-computer=${JSON.stringify(computerId)}]')`;
  const resultFile = join(dirname(link), 'simple-result');
  writeFileSync(coachFile, '');
  writeFileSync(resultFile, '');
  const [width, height] = win.getContentSize() as [number, number];
  let id = '';
  try {
    win.setContentSize(1500, 860);
    if (!(await waitInPage(win, `!!${row}`, 8_000))) return 'the other computer’s Coach has no row in the sidebar';
    await js(win, `${row}.click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-remote-header][data-companion-header="Coach"]')`, 8_000))) return 'Coach did not open';
    id = (await js(win, `document.querySelector('[data-remote-header]').closest('[data-current-session]').dataset.currentSession`)) as string;
    const box = '[data-remote-composer] textarea';
    if (!(await waitInPage(win, `!!document.querySelector('${box}')`, 5_000))) return 'Coach has no message box';
    await setFieldValue(win, box, 'And on Sunday?');
    const out = await popOutChat(win, deps, id);
    if (typeof out === 'string') return out;
    const pop = out;
    pop.setContentSize(1200, 820);
    const chat = `document.querySelector('[data-chat-style="simple"]')`;
    if (!(await waitInPage(pop, `!!document.querySelector('[data-remote-header][data-companion-header="Coach"]') && !!${chat}?.querySelector('[data-simple-bubble="you"]') && !!${chat}.querySelector('[data-simple-choice="Two hours"]')`, 15_000))) return 'its window does not show Coach in Simple chat';
    if (!(await waitInPage(pop, `document.querySelector('${box}')?.value === 'And on Sunday?'`, 3_000))) return 'what was typed did not go with it';
    if (!(await waitInPage(pop, `document.title.endsWith('· Seshboard')`, 3_000))) return `its window is called ${JSON.stringify(await js(pop, 'document.title'))}`;
    const panel = `document.querySelector('[data-remote-canvas-panel]')`;
    await js(pop, `${chat}.querySelector('[data-canvas-change-card] [data-canvas-change-show]').click()`);
    if (!(await waitInPage(pop, `${panel}?.dataset.remoteCanvasState === 'page'`, 20_000))) return `its canvas did not open in its window (${JSON.stringify(await js(pop, `${panel}?.innerText ?? 'no panel'`))})`;
    if (await js(win, `!!${panel}`)) return 'its canvas opened in the main window';
    const uneven = await sameBubbleWidth(pop, chat, 'Your coach knows', 'How long do you want to ride');
    if (uneven) return `on another computer, ${uneven}`;
    await deps.shotBothOf(pop, 'companion-window-other-computer');
    await js(pop, `${panel}.querySelector('[data-remote-canvas-close]').click()`);
    // What its duty found there: the whole answer with its visual, as its message.
    const result = `${chat}?.querySelector('[data-duty-result="demo-result"]')`;
    await js(pop, `${result}?.scrollIntoView({ block: 'start' })`);
    if (!(await waitInPage(pop, `${result}?.dataset.dutyResultState === 'ready' && ${result}.querySelector('table')?.innerText.includes('Easy ride along the river') && !!${result}.querySelector('[data-visual-state="drawn"]') && !!${result}.querySelector('[data-duty-result-open]')`, 10_000))) return `what Coach’s duty found is not its whole answer here (${String(await js(pop, `${result}?.outerHTML.slice(0, 500) ?? 'no result'`))})`;
    await deps.shotBothOf(pop, 'companion-other-computer-duty-result');
    await js(pop, `${chat}.querySelector('[data-simple-choice="Two hours"]').click()`);
    if (!(await waitInPage(pop, `!${chat}?.querySelector('[data-simple-choice]') && ${chat}.innerText.includes('Two hours it is.')`, 5_000))) return 'a chip did not answer its question in its window';
    pop.setContentSize(480, 700);
    await waitInPage(pop, `innerWidth <= 480`, 3_000);
    if (((await js(pop, overflow)) as number) > 1) return `at 480px its header runs ${String(await js(pop, overflow))}px past its window`;
    await deps.shotBothOf(pop, 'companion-window-other-computer-narrow');
    if (!(await moveBack(win, deps, pop, id))) return 'Move back did not show its chat in the main window';
    if (!(await waitInPage(win, `document.querySelector('${box}')?.value === 'And on Sunday?'`, 5_000))) return 'back in the main window, what was typed is gone';
    await setFieldValue(win, box, '');
    return 'ok: Coach on another computer has its window with its header, bubbles, canvas and chips, and what was typed went along there and back';
  } finally {
    if (id) deps.popoutOf(id)?.close();
    win.setContentSize(width, height);
    rmSync(coachFile, { force: true });
    rmSync(resultFile, { force: true });
    await waitInPage(win, `!${row}`, 5_000);
  }
}
