import type { BrowserWindow } from 'electron';
import { companionRow, js, lines, makePersonal, removeCompanion, setChatStyle, transcriptWriter, type Answered, type MadeCompanion, type Started } from './companionSmokeParts.ts';
import type { CompanionsSmoke } from './companionsSmoke.ts';
import { setFieldValue, until, waitInPage } from './pageDriver.ts';

/**
 * companions: "Porter" in Detailed, with a thread open. A permission for work on that thread is a full card at the foot
 * of it and one line in Messages, said once to a screen reader, and the focus stays in the thread's box. Answer here
 * opens the card in Messages too, with what you typed on the other; Allow in the thread settles both and offers those
 * words back. Closed, the card in Messages names the thread and opens it. Two answers at once send one. A request of a
 * turn that belongs to no thread shows in Messages only. Everything runs on stand-ins.
 */
export async function runThreadAsksStep(win: BrowserWindow, deps: CompanionsSmoke): Promise<string> {
  if (!process.env.SESHBOARD_SMOKE_DEMO) return 'ok: skipped, it starts a session in a listed project, so only in the demo home (npm run smoke:demo)';
  const name = 'Porter';
  const row = companionRow(name);
  const beforeStarts = lines(deps.logs.starts).length;
  const made: MadeCompanion = { name, ownId: '', ownFolder: '', root: '', canvasDir: '' };
  const tools = (tool: string) => lines<Answered>(deps.logs.tools).filter((a) => a.sessionId === made.ownId && a.tool === tool);
  const sent = () => lines<Started>(deps.logs.starts).slice(beforeStarts).filter((l) => l.kind === 'send' && l.sessionId === made.ownId).map((l) => l.text ?? '');
  const [width, height] = win.getContentSize() as [number, number];
  let job = '';
  try {
    const own = await makePersonal(win, deps, made);
    if (typeof own === 'string') return own;
    const { ownId, root } = made;
    win.setContentSize(1500, 860);
    await js(win, `${row}.click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${ownId}"]')`, 5_000))) return 'its row did not open its chat';
    const switched = await setChatStyle(win, deps, made, 'detailed');
    if (switched) return switched;
    const chat = `document.querySelector('[data-current-session="${ownId}"]')`;
    const text = async (expression: string) => JSON.stringify(await js(win, `(${expression})?.innerText?.replace(/\\s+/g, ' ').slice(0, 400) ?? 'nothing'`));
    await waitInPage(win, `!!${chat}?.querySelector('[data-canvas-panel] [data-canvas-close]')`, 8_000);
    await js(win, `${chat}?.querySelector('[data-canvas-panel] [data-canvas-close]')?.click()`);

    // A request that started a session: a thread, opened, with a reply of yours that it works on now.
    const { record, call, say, from } = transcriptWriter();
    from(20 * 60_000);
    deps.tool(ownId, 'start_session', { project: root, title: 'Fix the parcel labels', prompt: 'Do it.' });
    if (!(await until(() => tools('start_session').length > 0, 8_000))) return 'start_session did not answer';
    const started = tools('start_session').at(-1)!.result;
    job = /as session (\S+?)[,.]/.exec(started.text)?.[1] ?? '';
    if (!job) return `start_session said: ${started.text}`;
    const request = record('user', 'The parcel labels print upside down. Get them fixed.');
    deps.live(ownId, [request, ...call('mcp__seshboard__start_session', { project: root, title: 'Fix the parcel labels' }, started.text), say('On it: a session looks at the label template.')]);
    deps.host(ownId, made.ownFolder, 'idle');
    const frame = `${chat}?.querySelector('[data-message-frame="chat"][data-message-of^="${request.uuid}"]')`;
    const replies = `${frame}?.querySelector('[data-thread-foot] [data-thread-replies]')`;
    if (!(await waitInPage(win, `!!${replies}`, 8_000))) return `the request has no thread (${await text(`${chat}?.querySelector('[data-transcript]')`)})`;
    await js(win, `${replies}.click()`);
    const pane = `${chat}?.querySelector('[data-companion-thread]')`;
    const box = `${pane}?.querySelector('[data-companion-thread-composer] textarea[data-composer]')`;
    if (!(await waitInPage(win, `!!${box}`, 5_000))) return 'the thread did not open with a box';
    const boxOf = `[data-current-session="${ownId}"] [data-companion-thread-composer] textarea[data-composer]`;
    await setFieldValue(win, boxOf, 'Check the shared notes first.');
    await js(win, `${box}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
    if (!(await until(() => sent().some((t) => t.includes('shared notes')), 5_000))) return 'the reply in the thread was not sent';
    from(2 * 60_000);
    deps.live(ownId, [record('user', sent().find((t) => t.includes('shared notes'))!), say('Looking at the shared notes now.')]);
    deps.host(ownId, made.ownFolder, 'running');
    if (!(await waitInPage(win, `${pane}?.innerText.includes('Looking at the shared notes now.')`, 5_000))) return `the reply is not in the thread (${await text(pane)})`;

    // You are writing in the thread when it asks: the card is above the box, and the focus and your words stay.
    await setFieldValue(win, boxOf, 'And one more thing');
    await js(win, `${box}.focus(); window.__said = []; window.__saidWatch = new MutationObserver(() => { const now = ${chat}.querySelector('[data-announcer]')?.textContent.trim(); if (now) window.__said.push(now); }); window.__saidWatch.observe(${chat}.querySelector('[data-announcer]'), { childList: true, characterData: true, subtree: true })`);
    const ask = (question?: string) => deps.host(ownId, made.ownFolder, 'needs-you', question);
    ask();
    const inThread = `${pane}?.querySelector('[data-thread-ask] [data-permission-request]')`;
    const compact = `${chat}?.querySelector('[data-transcript] [data-ask-compact]')`;
    const inChat = `${chat}?.querySelector('[data-transcript] [data-ask-in-chat] [data-permission-request]')`;
    const cards = `${chat}?.querySelectorAll('[data-permission-request]').length`;
    const gone = `${cards} === 0 && !${compact} && !${chat}.querySelector('[data-ask-in-chat], [data-thread-ask]')`;
    if (!(await waitInPage(win, `!!${inThread} && !!${compact} && ${cards} === 1`, 8_000))) return `with its thread open, a permission shows ${String(await js(win, cards))} cards, Messages ends with ${await text(`${chat}?.querySelector('[data-transcript]')`)} and the thread reads ${await text(pane)}`;
    const over = `(() => { const card = ${inThread}.getBoundingClientRect(); const box = ${box}.getBoundingClientRect(); return card.height > 0 && card.bottom <= box.top; })()`;
    if (!(await waitInPage(win, over, 3_000))) return 'the card is not above the thread’s box';
    if (!(await js(win, `document.activeElement === ${box} && ${box}.value === 'And one more thing'`))) return 'the card took the focus or the words from the thread’s box';
    if (!(await waitInPage(win, `window.__said.length > 0`, 3_000))) return 'the card was not announced';
    const said = (await js(win, `window.__saidWatch.disconnect(), window.__said`)) as string[];
    if (said.length !== 1 || !said[0]!.includes('in its thread')) return `a screen reader hears ${JSON.stringify(said)}`;
    // What needs you counts once, and points to the thread.
    if (!(await waitInPage(win, `${frame}?.querySelector('[data-message-byline] [data-thread-state]')?.dataset.threadState === 'needs-you'`, 3_000))) return `the thread's message does not say it needs you (${await text(frame)})`;
    const count = `${chat}?.querySelector('[data-companion-tab="waiting"] [data-waiting-count]')?.dataset.waitingCount ?? '0'`;
    if (!(await waitInPage(win, `(${count}) === '1'`, 3_000))) return `Waiting on you counts ${String(await js(win, count))} for one request`;
    await deps.shotBoth('thread-ask');
    const was = (await js(win, `${pane}.style.width`)) as string;
    await js(win, `${pane}.style.setProperty('width', '400px')`);
    const fits = `(() => { const card = ${inThread}.getBoundingClientRect(); const pane = ${pane}.getBoundingClientRect(); return pane.width <= 401 && card.left >= pane.left && card.right <= pane.right && [...${inThread}.querySelectorAll('button')].every((b) => b.getBoundingClientRect().right <= pane.right); })()`;
    if (!(await waitInPage(win, fits, 3_000))) return 'in a thread of 400px the card runs past its edge';
    await deps.shotBoth('thread-ask-narrow');
    await js(win, `${pane}.style.setProperty('width', ${JSON.stringify(was)})`);

    // Answer here opens it in Messages too. What you type on one is on the other, and Allow in the thread settles both.
    await js(win, `${compact}.querySelector('[data-ask-here]').click()`);
    if (!(await waitInPage(win, `!!${inChat} && !${compact} && ${cards} === 2`, 3_000))) return 'Answer here did not open the card in Messages';
    const words = (card: string) => `${card}?.querySelector('input:not([type=checkbox]):not([type=radio]), textarea')`;
    await setFieldValue(win, `[data-current-session="${ownId}"] [data-ask-in-chat] [data-permission-request] :is(input, textarea)`, 'Use the old template');
    if (!(await waitInPage(win, `${words(inThread)}?.value === 'Use the old template'`, 3_000))) return 'what you typed on the card in Messages is not on the one in the thread';
    await deps.shotBoth('thread-ask-both');
    await js(win, `${inThread}.querySelector('[data-permission-allow]').click()`);
    if (!(await waitInPage(win, gone, 5_000))) return `Allow in the thread did not settle both cards (${String(await js(win, cards))} left)`;
    const kept = `${pane}?.querySelector('[data-kept-words]')`;
    if (!(await waitInPage(win, `${kept}?.innerText.includes('Use the old template')`, 3_000))) return 'the words you typed on the card are gone after Allow';
    await deps.shotBoth('thread-ask-kept');
    await js(win, `${kept}.querySelector('[data-kept-words-use]').click()`);
    if (!(await waitInPage(win, `${box}?.value.includes('And one more thing') && ${box}.value.includes('Use the old template') && !${kept}`, 3_000))) return `the words did not go into the thread’s box, which has ${JSON.stringify(await js(win, `${box}?.value`))}`;
    await setFieldValue(win, boxOf, '');

    // A question with choices, answered in Messages: both are settled.
    ask('Which template?');
    if (!(await waitInPage(win, `!!${inThread}?.querySelector('[data-question-option="Yes"]') && !!${compact}`, 5_000))) return `a question does not show in both places (${await text(pane)})`;
    await deps.shotBoth('thread-ask-question');
    await js(win, `${compact}.querySelector('[data-ask-here]').click()`);
    if (!(await waitInPage(win, `!!${inChat}?.querySelector('[data-question-option="Yes"]')`, 3_000))) return 'Answer here did not open the question in Messages';
    await js(win, `${inChat}.querySelector('[data-question-option="Yes"]').click()`);
    const send = `[...(${inChat}?.querySelectorAll('button') ?? [])].find((b) => b.innerText.trim() === 'Answer')`;
    if (!(await waitInPage(win, `${gone} || (!!${send} && !${send}.disabled)`, 3_000))) return 'the question in Messages cannot be sent after a pick';
    await js(win, `${send}?.click()`);
    if (!(await waitInPage(win, gone, 5_000))) return `an answer in Messages did not settle the question in both places (${await text(inChat)})`;

    // From the keyboard, with both cards open: Answer here has the focus on the one in Messages, and the keys answer it once.
    ask();
    if (!(await waitInPage(win, `!!${inThread} && !!${compact}`, 5_000))) return 'a second permission does not show in both places';
    await js(win, `${compact}.querySelector('[data-ask-here]').click()`);
    if (!(await waitInPage(win, `!!${inChat}?.contains(document.activeElement)`, 3_000))) return 'Answer here did not put the focus on the card in Messages';
    await js(win, `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ${process.platform === 'darwin' ? 'metaKey' : 'ctrlKey'}: true, bubbles: true, cancelable: true }))`);
    if (!(await waitInPage(win, gone, 5_000))) return 'the Allow keys on the card in Messages did not settle both cards';

    // With the thread closed, the whole card is in Messages, says which thread it is about and opens it.
    await js(win, `${pane}.querySelector('[data-companion-thread-close]').click()`);
    if (!(await waitInPage(win, `!${pane}`, 3_000))) return '✕ did not close the thread';
    const before = tools('start_orchestrator').length;
    from(60_000);
    deps.tool(ownId, 'start_orchestrator', { project: root, goal: 'Print a test label' });
    if (!(await waitInPage(win, `!!${inChat} && ${cards} === 1 && ${chat}.querySelector('[data-ask-thread]')?.innerText.includes('The parcel labels print')`, 8_000))) return `with the thread closed, the card in Messages does not name it (${await text(`${chat}?.querySelector('[data-transcript]')`)})`;
    await deps.shotBoth('thread-ask-closed');
    await js(win, `${chat}.querySelector('[data-ask-open-thread]').click()`);
    if (!(await waitInPage(win, `!!${inThread} && ${inThread}.contains(document.activeElement)`, 5_000))) return 'Open thread did not go to the card in the thread';
    // Two answers at once, one in each place: one goes.
    await js(win, `${compact}?.querySelector('[data-ask-here]').click()`);
    if (!(await waitInPage(win, `!!${inChat}`, 3_000))) return 'Answer here did not open the approval in Messages';
    await js(win, `(() => { const [a, b] = [${inThread}, ${inChat}].map((c) => c.querySelector('[data-permission-deny]')); a.click(); b.click(); })()`);
    if (!(await waitInPage(win, gone, 5_000))) return 'Deny did not settle the approval in both places';
    if (!(await until(() => tools('start_orchestrator').length > before, 5_000)) || tools('start_orchestrator').length !== before + 1) return `two answers at once reached the tool ${tools('start_orchestrator').length - before} times`;
    if (await js(win, `!!${chat}?.querySelector('[role=alert]')`)) return `after two answers at once, an error shows (${await text(`${chat}?.querySelector('[role=alert]')`)})`;

    // A turn that belongs to no thread: in Messages only, as it was.
    from(30_000);
    deps.live(ownId, [record('user', 'What is in the shared folder?')]);
    ask();
    const plain = `${chat}?.querySelector('[data-transcript] [data-permission-request], [data-permissions] [data-permission-request]')`;
    if (!(await waitInPage(win, `!!${plain} && ${cards} === 1 && !${chat}.querySelector('[data-ask-in-chat], [data-ask-compact], [data-thread-ask]')`, 8_000))) return `a request of no thread does not show in Messages only (${String(await js(win, cards))} cards, the thread reads ${await text(pane)})`;
    await deps.shot('thread-ask-none.png');
    return 'ok: a permission of an open thread is above its box and one line in Messages, said once, with the focus left alone; what you type on one is on the other, an answer in either settles both and keeps words that went with none; closed, the card names its thread and opens it; two answers at once send one; one of no thread stays in Messages';
  } finally {
    win.setContentSize(width, height);
    if (made.ownId) deps.host(made.ownId, made.ownFolder, 'idle');
    if (job) deps.host(job, made.root, 'closed');
    await removeCompanion(win, deps, made);
    await deps.home();
  }
}
