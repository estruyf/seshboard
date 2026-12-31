import type { BrowserWindow } from 'electron';
import { rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { companionRow, js, lines, makePersonal, removeCompanion, sameBubbleWidth, setChatStyle, transcriptWriter, type Answered, type MadeCompanion, type Started } from './companionSmokeParts.ts';
import type { CompanionsSmoke } from './companionsSmoke.ts';
import { setFieldValue, settle, until, waitInPage } from './pageDriver.ts';

// The smoke step of a companion's Simple chat: bubbles, plain lines, questions with chips and jobs in the background.
// Everything runs on stand-ins, as the companions steps do.

/**
 * companions: New companion › Personal makes "Coach" with one project and Simple chat. Its chat is bubbles with no
 * inbox, tray or tool list: a run of tools is one plain line, a job it starts one line under its message (running, then
 * a question, then done with Details), and its question shows chips that answer it. Settings switches it to Detailed
 * and back. Its canvas, picked in New companion, opens beside the chat; a change it makes there shows as a card, whose
 * Show brings the panel back and whose Undo runs the canvas's undo action; with no room, the header has its button.
 * Reply on a bubble quotes it over the box and in the message that answers it (`replyCheck`).
 */
export async function runSimpleChatStep(win: BrowserWindow, deps: CompanionsSmoke): Promise<string> {
  if (!process.env.SESHBOARD_SMOKE_DEMO) return 'ok: skipped, it starts a job in a listed project, so only in the demo home (npm run smoke:demo)';
  const name = 'Coach';
  const row = companionRow(name);
  const beforeStarts = lines(deps.logs.starts).length;
  const starts = () => lines<Started>(deps.logs.starts).slice(beforeStarts);
  const tools = (tool: string) => lines<Answered>(deps.logs.tools).filter((a) => a.sessionId === made.ownId && a.tool === tool);
  const [width, height] = win.getContentSize() as [number, number];
  const made: MadeCompanion = { name, ownId: '', ownFolder: '', root: '', canvasDir: '' };
  let jobId = '';
  try {
    const own = await makePersonal(win, deps, made);
    if (typeof own === 'string') return own;
    const { ownId, root } = made;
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
    const switched = (await setChatStyle(win, deps, made, 'detailed')) ?? (await setChatStyle(win, deps, made, 'simple', true));
    if (switched) return switched;

    // What its agent would have written: your question, two tools, its answer, then a job it starts.
    const { record, call, say, from } = transcriptWriter();
    from(30 * 60_000);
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

    // Reply: from the actions beside a bubble, yours and the companion's.
    const wrong = await replyCheck(win, chat, `[data-current-session="${ownId}"] textarea[data-composer]`, { mine: 'My knee is sore', theirs: 'Skip the hard ones', name }, deps.shotBoth, 'simple-chat-reply', async (words) => {
      const out = () => starts().find((l) => l.kind === 'send' && l.sessionId === ownId && (l.text ?? '').includes(words))?.text;
      if (!(await until(() => !!out(), 5_000))) return 'the reply was not sent';
      if (!out()!.startsWith('Replying to') || !out()!.includes(advice.uuid)) return `the reply went out as ${JSON.stringify(out())}`;
      deps.live(ownId, [record('user', out()!), say('Good, sweet spot then.')]);
      return null;
    });
    if (wrong) return wrong;

    // A job: one line under the message that started it, never a card or a thread.
    const jobTitle = 'Update the coaching brief';
    deps.tool(ownId, 'start_session', { project: root, title: jobTitle, prompt: 'Put the knee in the brief.' });
    if (!(await until(() => tools('start_session').length > 0, 8_000))) return 'start_session did not answer';
    const answer = tools('start_session').at(-1)!.result;
    jobId = /as session (\S+?)[,.]/.exec(answer.text)?.[1] ?? '';
    if (answer.error || !jobId) return `start_session said: ${answer.text}`;
    from(60_000);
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
    const ask = { question: 'Which one shall I put on Thursday: the sweet spot ride with two long blocks, or the easy hour on flat roads that spares your knee for the weekend?', choices: ['Sweet spot', 'Easy hour'] };
    deps.live(ownId, [say('Done, the plan takes your knee into account. The hard ride moved to next week, and the rest of this one is steady riding on roads without a real climb.'), ...call('mcp__seshboard__ask_user', ask, 'Asked.')]);
    deps.tool(ownId, 'ask_user', ask);
    const chips = `[...(${chat}?.querySelectorAll('[data-simple-choice]') ?? [])].map((c) => c.dataset.simpleChoice).join()`;
    if (!(await waitInPage(win, `${chips} === 'Sweet spot,Easy hour'`, 8_000))) return `its question's chips are ${JSON.stringify(await js(win, chips))}`;
    if ((await js(win, `[...${chat}.querySelectorAll('[data-simple-question]')].length`)) !== 1) return 'its question shows more than once';
    for (const wide of [1500, 1000]) {
      win.setContentSize(wide, height);
      await waitInPage(win, `innerWidth === ${wide}`, 3_000);
      // The reply above left the chat further up.
      await js(win, `${chat}.querySelector('[data-jump-to-latest]')?.click()`);
      await settle(win);
      const uneven = await sameBubbleWidth(win, chat, 'Done, the plan takes', 'Which one shall I put');
      if (uneven) return uneven;
      await deps.shotBoth(wide === 1500 ? 'simple-chat-question' : 'simple-chat-question-narrow');
    }
    win.setContentSize(1500, height);
    const sent = () => starts().filter((l) => l.kind === 'send' && l.sessionId === ownId).map((l) => l.text ?? '');
    const answered = () => sent().find((text) => text.startsWith('Answer to') && text.endsWith('Sweet spot'));
    await js(win, `${chat}.querySelector('[data-simple-choice="Sweet spot"]').click()`);
    if (!(await until(() => !!answered(), 5_000))) return `the chip did not answer the question (${JSON.stringify(sent())})`;
    if (!(await waitInPage(win, `!${chat}.querySelector('[data-simple-choice]')`, 5_000))) return 'its chips stayed after the answer';
    // It said more after its question, so your answer is further down: the question says what it was.
    deps.live(ownId, [say('Take your time.'), record('user', answered()!)]);
    if (!(await waitInPage(win, `${chat}?.querySelector('[data-simple-settled]')?.dataset.simpleSettled === 'Sweet spot'`, 5_000))) return 'an answered question does not say what you answered';
    await js(win, `${chat}.querySelector('[data-jump-to-latest]')?.click()`);
    await settle(win);
    await deps.shotBoth('simple-chat-question-answered');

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
    from(5_000);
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
    from(0);
    deps.live(ownId, call('mcp__seshboard__canvas_action', { canvas: 'reading-list', action: 'rename_item', input: rename }, again?.text ?? ''));
    if (!(await waitInPage(win, `!!${chat}?.querySelector('[data-its-canvas-news]') && !${panel}`, 5_000))) return 'a change while its canvas was closed put no dot on its button';
    // The click on a reply's quote (replyCheck) left the chat further up, where its newest rows aren't in the page.
    await js(win, `${chat}.querySelector('[data-jump-to-latest]')?.click()`);
    if (!(await waitInPage(win, `[...${chat}.querySelectorAll('[data-canvas-change-card]')].at(-1)?.querySelector('[data-canvas-change-before]')?.innerText.endsWith('Emma') === true`, 3_000))) return 'an edit’s card does not show the old value';
    await deps.shotBoth('simple-chat-narrow');
    await js(win, `${button}.click()`);
    if (!(await waitInPage(win, `!!${panel} && !!${chat}.querySelector('[data-narrow-panel]') && !${chat}.querySelector('[data-its-canvas-news]')`, 5_000))) return 'its button did not open the canvas over the chat';
    await deps.shot('simple-chat-narrow-canvas.png');
    await js(win, `${button}.click()`);
    if (!(await waitInPage(win, `!${panel}`, 3_000))) return 'its button did not go back to the chat';
    win.setContentSize(1500, height);

    // Details of the job: its session, and back.
    if (!(await waitInPage(win, `!!${job}?.querySelector('[data-simple-job-details]')`, 5_000))) return `back from its canvas, the chat lost the job’s line (${String(await js(win, `[...${chat}.querySelectorAll('[data-simple-bubble], [data-simple-job], [data-simple-line]')].map((e) => e.innerText.slice(0, 40)).join(' | ')`))})`;
    await js(win, `${job}.querySelector('[data-simple-job-details]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${jobId}"]')`, 5_000))) return 'Details of the job did not open its session';
    // That is a plain session: in Simple chat (its ⋯) Reply works the same, under the agent's name.
    from(20_000);
    const update = say('The brief has the knee in it.');
    deps.live(jobId, [record('user', 'Put the knee in the brief.'), update]);
    const session = `document.querySelector('[data-current-session="${jobId}"]')`;
    await js(win, `${session}.querySelector('[data-more-menu]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-simple-chat-toggle]')`, 3_000))) return 'a session’s ⋯ has no Simple chat';
    await js(win, `document.querySelector('[data-simple-chat-toggle]').click()`);
    if (!(await waitInPage(win, `!!${session}.querySelector('[data-chat-style="simple"] [data-simple-bubble="companion"]')`, 5_000))) return 'a plain session did not go to Simple chat';
    const plainReply = await replyCheck(win, session, `[data-current-session="${jobId}"] textarea[data-composer]`, { mine: 'Put the knee in the brief', theirs: 'The brief has the knee in it', name: 'Claude' }, deps.shotBoth, 'simple-chat-reply-session', async (words) => {
      const out = () => starts().find((l) => l.kind === 'send' && l.sessionId === jobId && (l.text ?? '').includes(words))?.text;
      if (!(await until(() => !!out(), 5_000))) return 'the reply was not sent';
      deps.live(jobId, [record('user', out()!)]);
      return null;
    });
    if (plainReply) return `in a plain session, ${plainReply}`;
    return 'ok: Personal made a Simple chat companion and Settings switched it to Detailed and back; its chat is bubbles with one plain line for its tools, its job one line that ran, asked in place and finished, a chip answered its question, Reply on a bubble quoted it over the box and in your message, and its canvas opened beside it, showed its change as a card with Show and Undo, and went behind a button with no room';
  } finally {
    win.setContentSize(width, height);
    if (jobId) deps.host(jobId, made.root, 'closed');
    await removeCompanion(win, deps, made);
    await deps.home();
  }
}

/**
 * Replying in Simple chat: Reply is beside a bubble of each side and Tab reaches it; the message shows over the box, which
 * has the focus and keeps what you typed; another one takes its place; Esc and × put it away. Sent, your bubble has the
 * quote over your words, a click on it goes to the message and flashes it, and the marker shows nowhere. `sent` checks
 * what went out and puts it in the transcript, where nothing else does.
 */
async function replyCheck(win: BrowserWindow, chat: string, box: string, say: { mine: string; theirs: string; name: string }, shotBoth: (name: string) => Promise<void>, shot: string, sent: (words: string) => Promise<string | null>): Promise<string | null> {
  const field = `document.querySelector(${JSON.stringify(box)})`;
  const strip = `document.querySelector('[data-reply-strip]')`;
  const bubble = (side: string, text: string) => `[...${chat}.querySelectorAll('[data-simple-bubble="${side}"]')].find((b) => b.innerText.includes(${JSON.stringify(text)}))`;
  const button = (side: string, text: string) => `${bubble(side, text)}?.closest('[data-chat-row], [data-index], [data-item-kind]')?.querySelector('[data-simple-reply]')`;
  const reads = async (who: string, text: string) => waitInPage(win, `${strip}?.innerText.includes(${JSON.stringify(who)}) && ${strip}.innerText.includes(${JSON.stringify(text)}) && document.activeElement === ${field}`, 3_000);
  const words = 'Sweet spot, please';
  await setFieldValue(win, box, words);
  for (const [side, text] of [['you', say.mine], ['companion', say.theirs]] as const) if (!(await js(win, `(() => { const b = ${button(side, text)}; b?.focus(); return document.activeElement === b && b.getAttribute('aria-label') === 'Reply'; })()`))) return `Reply is not beside the ${side === 'you' ? 'bubble of yours' : 'companion’s bubble'}, or the keyboard can’t reach it`;
  await shotBoth(`${shot}-action`);
  await js(win, `${button('companion', say.theirs)}.click()`);
  if (!(await reads(say.name, say.theirs))) return `Reply on its bubble left ${JSON.stringify(await js(win, `[${strip}?.innerText, document.activeElement?.tagName]`))} over the box`;
  await js(win, `${button('you', say.mine)}.click()`);
  if (!(await reads('You', say.mine))) return 'Reply on another bubble did not take the place of the first';
  await js(win, `${field}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  if (!(await waitInPage(win, `!${strip}`, 2_000))) return 'Esc did not put the reply away';
  await js(win, `${button('companion', say.theirs)}.click()`);
  await reads(say.name, say.theirs);
  await js(win, `${strip}.querySelector('[data-reply-cancel]').click()`);
  if (!(await waitInPage(win, `!${strip} && document.activeElement === ${field}`, 2_000))) return '× did not put the reply away, or left the box';
  if ((await js(win, `${field}.value`)) !== words) return 'replying changed what was typed already';
  // Text selected in a bubble: Quote on its toolbar replies with only those words.
  // The box just got smaller, and the scroll that makes hides the toolbar.
  await settle(win);
  const part = say.theirs.split(' ').slice(1).join(' ');
  await js(win, `(() => {
    const walk = document.createTreeWalker(${bubble('companion', say.theirs)}, NodeFilter.SHOW_TEXT);
    let node = walk.nextNode();
    while (node && !node.data.includes(${JSON.stringify(part)})) node = walk.nextNode();
    const range = document.createRange();
    range.setStart(node, node.data.indexOf(${JSON.stringify(part)}));
    range.setEnd(node, node.data.indexOf(${JSON.stringify(part)}) + ${part.length});
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    window.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
  })()`);
  if (!(await waitInPage(win, `!!document.querySelector('[data-quote-selection]')`, 2_000))) return 'text selected in a bubble has no Quote';
  await shotBoth(`${shot}-selection`);
  await js(win, `document.querySelector('[data-quote-selection]').click()`);
  if (!(await waitInPage(win, `${strip}?.querySelector('[data-reply-quote]')?.innerText.trim().endsWith(${JSON.stringify(part)}) && !${strip}.innerText.includes(${JSON.stringify(say.theirs)}) && document.activeElement === ${field}`, 3_000))) return `Quote on selected text left ${JSON.stringify(await js(win, `${strip}?.innerText ?? 'nothing'`))} over the box`;
  if ((await js(win, `${field}.value`)) !== words) return 'Quote on selected text changed what was typed already';
  await js(win, `${button('companion', say.theirs)}.click()`);
  if (!(await reads(say.name, say.theirs))) return 'Reply did not come back after ×';
  await shotBoth(`${shot}-box`);
  await js(win, `${field}.focus(); ${field}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
  const failed = await sent(words);
  if (failed) return failed;
  const answer = bubble('you', words);
  if (!(await waitInPage(win, `!${strip} && ${field}.value === '' && ${answer}?.querySelector('[data-reply-quote]')?.innerText.includes(${JSON.stringify(say.theirs)})`, 5_000))) return `the reply’s bubble reads ${JSON.stringify(await js(win, `${answer}?.innerText ?? 'nothing'`))}`;
  if (await js(win, `/reply-to|Replying to|<!--/.test(${chat}.innerText)`)) return 'the reply’s marker shows in the chat';
  if (!(await waitInPage(win, `(() => { const b = ${answer}.getBoundingClientRect(); const view = ${answer}.closest('[data-transcript]').getBoundingClientRect(); return b.top >= view.top && b.bottom <= view.bottom; })()`, 3_000))) return 'the reply you sent is not on screen';
  await shotBoth(shot);
  await js(win, `${answer}.querySelector('[data-reply-quote]').click()`);
  if (!(await waitInPage(win, `!!${bubble('companion', say.theirs)}?.closest('.reply-flash')`, 3_000))) return 'a click on the quote did not go to its message and flash it';
  return null;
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
    // Its canvas is there: the card opens it here, and Undo stays on that computer.
    if (!(await waitInPage(win, `${chat}?.querySelector('[data-canvas-change-card] [data-canvas-change-show]')?.innerText.trim() === 'Open This week' && !${chat}.querySelector('[data-canvas-change-undo]')`, 5_000))) return 'the canvas’s change on Smoke Mac shows no card with Open, or one with Undo';
    const jobs = (await js(win, `[...${chat}.querySelectorAll('[data-simple-job]')].map((j) => j.dataset.simpleJobState)`)) as string[];
    if (jobs.join() !== 'done,waiting') return `Coach’s jobs on Smoke Mac stand at ${JSON.stringify(jobs)}`;
    const waits = `${chat}?.querySelector('[data-simple-job-state="waiting"]')`;
    if (!(await waitInPage(win, `${waits}?.innerText.includes('May I look this up online?') && !${waits}.innerText.includes('routes.example')`, 3_000))) return `its job that waits reads ${String(await js(win, `${waits}?.innerText ?? 'nothing'`))}`;
    await shotBoth('simple-chat-other-computer');
    // Its first message there answers one from weeks ago, not read yet: the quote reads back to it.
    const oldest = `${chat}?.querySelector('[data-chat-row="c0-old-1"]')`;
    if (await js(win, `!!${oldest}`)) return 'the whole of Coach’s chat was read at once, so a quote has nothing to read back to';
    await js(win, `${chat}.querySelector('[data-simple-bubble="you"] [data-reply-quote="c0-old-1"]').click()`);
    if (!(await waitInPage(win, `!!${oldest}?.classList.contains('reply-flash')`, 8_000))) return 'a quote on Smoke Mac did not read back to its message';
    const reply = await replyCheck(win, chat, '[data-remote-composer] textarea', { mine: 'My knee is a bit sore', theirs: 'A good one', name: 'Coach' }, shotBoth, 'simple-chat-reply-other-computer', async () => null);
    if (reply) return `on Smoke Mac, ${reply}`;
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
