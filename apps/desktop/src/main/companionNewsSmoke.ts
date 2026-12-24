import type { BrowserWindow } from 'electron';
import { writeSessionUpdate } from '@seshboard/protocol/bridge';
import { companionRow, js, lines, makePersonal, removeCompanion, scrollExpr, setChatStyle, transcriptWriter, type Answered, type MadeCompanion } from './companionSmokeParts.ts';
import type { CompanionsSmoke } from './companionsSmoke.ts';
import { until, waitInPage } from './pageDriver.ts';

/**
 * companions: "Scout" in Detailed, with a finished session in a thread far above the end. A pill at the top of Messages
 * says so, without moving the conversation; × hides it until something newer comes in. A click shows the message and
 * opens its thread at the first new reply, and reading that takes the pill and the count away. Waiting on you counts its
 * rows, quiet for a look and in the attention colour for a question; a row goes to its message and thread. A question
 * further down has its own pill, and ⌥⇧↓ goes to it from any tab. In a narrow window the thread takes the place of
 * Messages, and ← comes back at the message.
 */
export async function runCompanionNewsStep(win: BrowserWindow, deps: CompanionsSmoke): Promise<string> {
  if (!process.env.SESHBOARD_SMOKE_DEMO) return 'ok: skipped, it starts sessions in a listed project, so only in the demo home (npm run smoke:demo)';
  const name = 'Scout';
  const row = companionRow(name);
  const made: MadeCompanion = { name, ownId: '', ownFolder: '', root: '', canvasDir: '' };
  const tools = (tool: string) => lines<Answered>(deps.logs.tools).filter((a) => a.sessionId === made.ownId && a.tool === tool);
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
    const view = `${chat}?.querySelector('[data-transcript]')`;
    const text = async (expression: string) => JSON.stringify(await js(win, `(${expression})?.innerText?.replace(/\\s+/g, ' ').slice(0, 300) ?? 'nothing'`));
    await waitInPage(win, `!!${chat}?.querySelector('[data-canvas-panel] [data-canvas-close]')`, 8_000);
    await js(win, `${chat}?.querySelector('[data-canvas-panel] [data-canvas-close]')?.click()`);

    // A request that started a session, then enough talk to put it out of sight.
    const { record, call, say, from } = transcriptWriter();
    from(50 * 60_000);
    deps.tool(ownId, 'start_session', { project: root, title: 'Plan the walk', prompt: 'Do it.' });
    if (!(await until(() => tools('start_session').length > 0, 8_000))) return 'start_session did not answer';
    const started = tools('start_session').at(-1)!.result;
    job = /as session (\S+?)[,.]/.exec(started.text)?.[1] ?? '';
    if (!job) return `start_session said: ${started.text}`;
    const request = record('user', 'Plan the walk along the coast.');
    const talk = Array.from({ length: 8 }, (_, i) => [record('user', `What else is there to see at stop ${i + 1}?`), say(['A lighthouse, a small harbour and a long beach.', 'The path goes up there, so bring water.', 'There is a café that opens at ten.'].join('\n\n'))]).flat();
    deps.live(ownId, [request, ...call('mcp__seshboard__start_session', { project: root, title: 'Plan the walk' }, started.text), say('On it.'), ...talk]);
    deps.host(ownId, made.ownFolder, 'idle');
    const foot = `${chat}?.querySelector('[data-message-of^="${request.uuid}"] [data-thread-foot]')`;
    if (!(await waitInPage(win, `(${scrollExpr(chat, 'top')}, !!${foot})`, 8_000))) return `the request has no thread (${await text(view)})`;
    const rootKey = (await js(win, `${foot}.dataset.threadFoot`)) as string;
    // The pill is a line of its own over the conversation: found by its side, with what it counts.
    const pill = (side: 'above' | 'below') => `${chat}?.querySelector('[data-news-pill="${side}"]')`;
    const pane = `${chat}?.querySelector('[data-companion-thread]')`;
    const inView = (what: string) => `(() => { const r = ${what}?.getBoundingClientRect(); const v = ${view}.getBoundingClientRect(); return !!r && r.height > 0 && r.top >= v.top - 1 && r.bottom <= v.bottom + 1; })()`;
    const atEnd = `${view}.scrollHeight - ${view}.scrollTop - ${view}.clientHeight <= 40`;
    if (!(await waitInPage(win, `(${scrollExpr(chat, 'end')}, ${atEnd})`, 5_000))) return 'the chat did not scroll to its end';
    if (await js(win, `!!${pill('above')} || !!${pill('below')}`)) return `with nothing new, a pill shows (${await text(`${pill('above')} ?? ${pill('below')}`)})`;

    // The session is done and Scout says so, in the thread that is out of sight.
    deps.host(job, root, 'idle');
    await deps.endTurn(job, 'The walk is planned.');
    await js(win, `window.__smoke.summaries.seed(${JSON.stringify([{ id: job, title: 'Plan the walk', cwd: root, unread: true, startedByCompanion: name }])})`);
    // The line over the message box that says the session works goes once the window hears it is done, which makes the
    // conversation taller: before that, its place says nothing about the pill.
    if (!(await waitInPage(win, `!${chat}.querySelector('[data-working-line]') && ${atEnd}`, 5_000))) return `the line that says the session works did not go (${await text(`${chat}?.querySelector('[data-working-line]')`)})`;
    const at = async () => (await js(win, `[${view}.scrollTop, ${view}.scrollHeight].join()`)) as string;
    const before = await at();
    from(0);
    // What Seshboard reports about the session, and what Scout says of it.
    const report = (did: string, words: string) => deps.live(ownId, [record('user', writeSessionUpdate({ sessionId: job, title: 'Plan the walk', end: 'finished', did: [did], need: null, pr: null })), say(words)]);
    report('Planned twelve kilometres.', 'The walk is ready for you: twelve kilometres, with a stop for lunch.');
    if (!(await waitInPage(win, `${pill('above')}?.dataset.newsFresh === '1' && ${pill('above')}.dataset.newsNeeds === '0' && ${pill('above')}.innerText.includes('1 thread with new replies')`, 8_000))) return `with a new reply in a thread out of sight, the pill reads ${await text(pill('above'))} and the chat ends with ${JSON.stringify(await js(win, `${view}.innerText.slice(-300)`))}`;
    if ((await at()) !== before) return `the pill or the new reply moved the conversation from ${before} to ${await at()}`;
    const covers = (await js(win, `(() => { const p = ${pill('above')}.getBoundingClientRect(); const v = ${view}.getBoundingClientRect(); return p.top >= v.top && p.bottom < v.top + 60 && p.left > v.left && p.right < v.right - 30; })()`)) as boolean;
    if (!covers) return 'the pill is not at the top of the conversation, clear of the outline';
    if (!(await waitInPage(win, `${chat}.querySelector('[data-news-said]')?.innerText === '1 thread with new replies, above'`, 3_000))) return `a screen reader hears ${await text(`${chat}.querySelector('[data-news-said]')`)}`;
    await deps.shotBoth('companion-news-pill');
    // Its session wants a look, which counts quietly.
    const count = `(() => { const e = ${chat}?.querySelector('[data-companion-tab="waiting"] [data-waiting-count]'); return e ? e.dataset.waitingCount + '/' + e.dataset.waitingNeeds : 'none'; })()`;
    if (!(await waitInPage(win, `${count} === '1/0'`, 5_000))) return `with one session to look at, Waiting on you counts ${String(await js(win, count))}`;

    // × hides it, until something newer comes in.
    await js(win, `${pill('above')}.querySelector('[data-news-hide]').click()`);
    if (!(await waitInPage(win, `!${pill('above')}`, 3_000))) return '× did not hide the pill';
    if ((await js(win, `!!${chat}.querySelector('[data-news-pill]')`)) || (await at()) !== before) return 'hiding the pill moved the conversation, or left another';
    report('Drew a map.', 'It also has a map now.');
    if (!(await waitInPage(win, `!!${pill('above')}`, 5_000))) return 'a newer reply did not bring the pill back';
    // In sight, it is gone; out of sight again, it is back.
    if (!(await waitInPage(win, `(${scrollExpr(chat, 'top')}, ${foot}?.querySelector('[data-thread-new]')?.dataset.threadNew === '2' && !${pill('above')} && !${pill('below')})`, 5_000))) return `with the thread in sight, the pill reads ${await text(`${pill('above')} ?? ${pill('below')}`)} and the thread ${await text(foot)}`;
    if (!(await waitInPage(win, `(${scrollExpr(chat, 'end')}, !!${pill('above')})`, 5_000))) return 'scrolled away from the thread, the pill did not come back';
    await js(win, `${pill('above')}.querySelector('[data-news-go]').click()`);
    if (!(await waitInPage(win, `${pane}?.dataset.companionThread === ${JSON.stringify(rootKey)} && !!${pane}.querySelector('[data-thread-new-divider]') && ${inView(foot)}`, 5_000))) return `the pill did not show the message with its thread at the first new reply (thread ${await text(pane)}, chat ${await text(view)})`;
    if (!(await waitInPage(win, `!${pill('above')} && !${pill('below')}`, 3_000))) return 'the pill still shows the thread that is open';
    await deps.shotBoth('companion-news-thread');
    if (!(await waitInPage(win, `!${foot}?.querySelector('[data-thread-new]')`, 6_000))) return 'reading the thread did not take its new count away';
    await js(win, `${pane}.querySelector('[data-companion-thread-close]').click()`);
    if (!(await waitInPage(win, `!${pane}`, 3_000))) return '✕ did not close the thread';
    await waitInPage(win, `(${scrollExpr(chat, 'end')}, ${atEnd})`, 3_000);
    if (await js(win, `!!${pill('above')} || !!${pill('below')}`)) return `after reading, the pill reads ${await text(`${pill('above')} ?? ${pill('below')}`)}`;

    // Waiting on you: a row still opens here, and its button goes to the message with its thread open.
    const tab = async (id: string) => {
      await js(win, `${chat}.querySelector('[data-companion-tab="${id}"]').click()`);
      return waitInPage(win, `${chat}.querySelector('[data-companion-tab="${id}"]').getAttribute('aria-selected') === 'true'`, 3_000);
    };
    if (!(await tab('waiting'))) return 'Waiting on you did not open';
    const go = `${chat}?.querySelector('[data-waiting-kind="look"] [data-waiting-jump]')`;
    if (!(await waitInPage(win, `${go}?.innerText.trim() === 'Go to thread'`, 3_000))) return `the session to look at has no Go to thread (${await text(`${chat}?.querySelector('[data-waiting-view]')`)})`;
    await deps.shotBoth('companion-news-waiting');
    await js(win, `${go}.click()`);
    if (!(await waitInPage(win, `${chat}.querySelector('[data-companion-tab="messages"]').getAttribute('aria-selected') === 'true' && ${pane}?.dataset.companionThread === ${JSON.stringify(rootKey)} && ${inView(foot)}`, 5_000))) return `Go to thread did not open Messages at the message with its thread (thread ${await text(pane)}, chat ${await text(view)})`;
    await js(win, `${pane}.querySelector('[data-companion-thread-close]').click()`);

    // A question at the end, while you read at the top: the pill below, which needs you. The key goes there from any tab.
    const question = { question: 'Shall I book the café?', choices: ['Book it', 'Not yet'] };
    if (!(await waitInPage(win, `(${scrollExpr(chat, 'top')}, ${view}.scrollTop === 0)`, 3_000))) return 'the chat did not scroll to its top';
    deps.tool(ownId, 'ask_user', question);
    if (!(await until(() => tools('ask_user').length > 0, 8_000))) return 'ask_user did not answer';
    from(-60_000);
    deps.live(ownId, [record('user', 'Anything else?'), say('One thing.'), ...call('mcp__seshboard__ask_user', question, tools('ask_user').at(-1)!.result.text)]);
    if (!(await waitInPage(win, `${pill('below')}?.dataset.newsNeeds === '1' && ${pill('below')}.innerText.includes('1 needs you') && !${pill('above')}`, 8_000))) return `with a question further down, the pill reads ${await text(pill('below'))}`;
    if ((await js(win, `${view}.scrollTop`)) !== 0) return 'the question moved the conversation';
    if (!(await waitInPage(win, `${count} === '2/1'`, 5_000))) return `with a question and a session to look at, Waiting on you counts ${String(await js(win, count))}`;
    const clear = `(() => { const p = ${pill('below')}.getBoundingClientRect(); const v = ${view}.getBoundingClientRect(); const latest = ${chat}.querySelector('[data-jump-to-latest]')?.getBoundingClientRect(); return p.bottom <= v.bottom && (!latest || p.bottom <= latest.top); })()`;
    if (!(await js(win, clear))) return 'the pill at the end covers Jump to latest or the message box';
    await deps.shotBoth('companion-news-below');
    if (!(await tab('overview'))) return 'Overview did not open';
    const key = `(document.activeElement?.blur(), window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', altKey: true, shiftKey: true, bubbles: true, cancelable: true })))`;
    await js(win, key);
    const asked = `${chat}?.querySelector('[data-message-frame="chat"] [data-question-ask]')`;
    if (!(await waitInPage(win, `${inView(asked)} && !${pill('below')}`, 5_000))) return `⌥⇧↓ in Overview did not go to the question (${await text(view)})`;

    // Narrow: the thread takes the place of Messages, and back there you are at its message.
    from(-120_000);
    report('Moved the end to the café.', 'It now ends at the café.');
    win.setContentSize(1000, 860);
    if (!(await waitInPage(win, `(${scrollExpr(chat, 'end')}, ${pill('above')}?.dataset.newsFresh === '1')`, 5_000))) return `in a narrow window the pill reads ${await text(pill('above'))}`;
    await deps.shotBoth('companion-news-narrow');
    await js(win, `${pill('above')}.querySelector('[data-news-go]').click()`);
    if (!(await waitInPage(win, `${pane}?.dataset.companionThreadMode === 'replace' && !!${pane}.querySelector('[data-thread-new-divider]')`, 5_000))) return `in a narrow window the pill did not open the thread (${await text(pane)})`;
    await js(win, `${pane}.querySelector('[data-companion-thread-back]').click()`);
    if (!(await waitInPage(win, `!${pane} && ${inView(foot)}`, 5_000))) return '← did not come back at the message of the thread';
    return 'ok: a pill says what is new out of sight, above or below, without moving the chat; × hides it until something newer; a click shows the message with its thread at the first new reply, and reading takes the pill and count away; Waiting on you counts its rows and goes to the thread; ⌥⇧↓ goes to a question from Overview; in a narrow window ← comes back at the message';
  } finally {
    win.setContentSize(width, height);
    await js(win, 'window.__smoke.summaries.clear()');
    if (job) deps.host(job, made.root, 'closed');
    await removeCompanion(win, deps, made);
    await deps.home();
  }
}
