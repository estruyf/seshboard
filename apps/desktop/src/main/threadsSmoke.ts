import type { BrowserWindow } from 'electron';
import { checkCompactedLine, SUMMARY } from './compactedSmoke.ts';
import { MOD_KEY_PROPERTY } from './smokeKeys.ts';
import { companionRow, hoverStaysClear, js, lines, makePersonal, removeCompanion, scrollExpr, setChatStyle, transcriptWriter, type Answered, type MadeCompanion, type Started } from './companionSmokeParts.ts';
import type { CompanionsSmoke } from './companionsSmoke.ts';
import { setFieldValue, settle, until, waitInPage } from './pageDriver.ts';

// The smoke step of a companion's Detailed chat: Messages with threads under the message that started the work, Waiting
// on you and Overview. Everything runs on stand-ins, as the companions steps do.

/** Puts the mouse in the middle of an element once the list around it holds still, and says where that is. */
async function pointAt(win: BrowserWindow, element: string): Promise<{ x: number; y: number }> {
  const middle = async () => (await js(win, `(() => { const e = ${element}; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`)) as { x: number; y: number };
  let at = await middle();
  for (let still = 0, tries = 0; still < 3 && tries < 30; tries++) {
    const before = at;
    await settle(win);
    at = await middle();
    still = at.x === before.x && at.y === before.y ? still + 1 : 0;
  }
  win.webContents.sendInputEvent({ type: 'mouseMove', ...at });
  return at;
}

/** A click of the mouse in the middle of an element, so what lies over it counts. */
async function clickOn(win: BrowserWindow, element: string): Promise<void> {
  const at = await pointAt(win, element);
  win.webContents.sendInputEvent({ type: 'mouseDown', ...at, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', ...at, button: 'left', clickCount: 1 });
}

/**
 * companions: "Mentor" in Detailed. Each message is a row with who wrote it, yours too, with no bubble. One request that
 * starts two sessions is one thread under that message, and all Messages keeps of it: where it stands on the line with
 * who wrote it, a chip per session, and "Mentor is replying…" until its first answer, which is the thread's first reply
 * and then what the line under the chips says, or what a session does while one works. A plain question after it is answered in Messages. What it
 * started, its replies, a reply of yours, the change of its canvas with Undo and the next step of a finished session
 * all show in it, not in Messages. What the canvas composes goes to the thread's box while one is open. A question is a
 * card in Messages; answered under Waiting on you it folds in both, and Later hides one until its time. Overview lists
 * its sessions and its canvas's last change. In Simple chat it is one stream, with the job lines under the same message.
 */
export async function runThreadsStep(win: BrowserWindow, deps: CompanionsSmoke): Promise<string> {
  if (!process.env.SESHBOARD_SMOKE_DEMO) return 'ok: skipped, it starts sessions in a listed project, so only in the demo home (npm run smoke:demo)';
  const name = 'Mentor';
  const row = companionRow(name);
  const beforeStarts = lines(deps.logs.starts).length;
  const made: MadeCompanion = { name, ownId: '', ownFolder: '', root: '', canvasDir: '' };
  const tools = (tool: string) => lines<Answered>(deps.logs.tools).filter((a) => a.sessionId === made.ownId && a.tool === tool);
  const sent = () => lines<Started>(deps.logs.starts).slice(beforeStarts).filter((l) => l.kind === 'send' && l.sessionId === made.ownId).map((l) => l.text ?? '');
  const [width, height] = win.getContentSize() as [number, number];
  const jobs: string[] = [];
  try {
    const own = await makePersonal(win, deps, made);
    if (typeof own === 'string') return own;
    const { ownId, root } = made;
    win.setContentSize(1500, height);
    await js(win, `${row}.click()`);
    // Its chat opens once its session is there, and would close Settings if that came later.
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${ownId}"]')`, 5_000))) return 'its row did not open its chat';
    const switched = await setChatStyle(win, deps, made, 'detailed');
    if (switched) return switched;
    const chat = `document.querySelector('[data-current-session="${ownId}"]')`;
    const has = (selector: string, within = chat) => `!!${within}?.querySelector(${JSON.stringify(selector)})`;
    const text = async (expression: string) => JSON.stringify(await js(win, `(${expression})?.innerText?.replace(/\\s+/g, ' ').slice(0, 300) ?? 'nothing'`));
    const tab = async (id: string) => {
      await js(win, `${chat}.querySelector('[data-companion-tab="${id}"]').click()`);
      return waitInPage(win, `${chat}.querySelector('[data-companion-tab="${id}"]').getAttribute('aria-selected') === 'true'`, 3_000);
    };
    const press = (target: string, key: string) => js(win, `${target}.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }))`);
    if (!(await waitInPage(win, `[...(${chat}?.querySelectorAll('[data-companion-tab]') ?? [])].map((t) => t.dataset.companionTab).join() === 'messages,waiting,overview'`, 5_000))) return 'a Detailed companion has no Messages, Waiting on you and Overview';
    if (await js(win, has('[data-companion-inbox], [data-companion-board], [data-companion-view-switch]'))) return 'the inbox or the board is still there';

    // Its canvas opens beside the chat here too.
    const panel = `${chat}?.querySelector('[data-canvas-panel="reading-list"]')`;
    if (!(await waitInPage(win, `!!${panel}?.querySelector('[data-its-canvas="${name}"]')`, 8_000))) return 'its canvas did not open beside its Detailed chat';
    if ((await js(win, `${panel}.dataset.canvasView`)) === 'trust') await js(win, `${panel}.querySelector('[data-canvas-trust]').click()`);
    if (!(await waitInPage(win, `${panel}?.dataset.canvasView === 'page'`, 20_000))) return 'its canvas did not start';

    // One request that starts two sessions: one thread, under your message.
    const { record, call, say, from } = transcriptWriter();
    from(20 * 60_000);
    const hello = record('user', 'What is on my reading list?');
    const list = say('Three books, all novels. Emma is the longest.');
    deps.live(ownId, [hello, list]);
    const titles = ['Plan the reading club', 'Write the club invitation'];
    const started: string[] = [];
    for (const title of titles) {
      deps.tool(ownId, 'start_session', { project: root, title, prompt: 'Do it.' });
      if (!(await until(() => tools('start_session').length > started.length, 8_000))) return `start_session did not answer for ${title}`;
      const answer = tools('start_session').at(-1)!.result;
      const id = /as session (\S+?)[,.]/.exec(answer.text)?.[1];
      if (answer.error || !id) return `start_session said: ${answer.text}`;
      started.push(answer.text);
      jobs.push(id);
    }
    const [plan, invitation] = jobs as [string, string];
    const request = record('user', 'Start a reading club: plan the evenings, and write the invitation.');
    const onIt = say('On it. Plan the reading club comes first, then Write the club invitation.');
    deps.host(ownId, made.ownFolder, 'running');
    deps.live(ownId, [request, ...titles.flatMap((title, i) => call('mcp__seshboard__start_session', { project: root, title }, started[i]!))]);
    const frame = (uuid: string, place = 'chat') => `${chat}?.querySelector('[data-message-frame="${place}"][data-message-of^="${uuid}"]')`;
    const foot = `${frame(request.uuid)}?.querySelector('[data-thread-foot]')`;
    const chips = `[...(${foot}?.querySelectorAll('[data-thread-started="2"] [data-session-chip]') ?? [])].map((c) => c.dataset.sessionChip).join()`;
    if (!(await waitInPage(win, `${chips} === '${jobs.join()}' && !/Started \\d+|Started a/.test(${foot}.innerText) && !!${foot}.querySelector('[data-thread-replies]')`, 8_000))) return `the request that started two sessions reads ${await text(frame(request.uuid))}, and the chat ${await text(`${chat}.querySelector('[data-transcript]')`)}`;
    const replies = `${foot}?.querySelector('[data-thread-replies]')`;
    if (!(await waitInPage(win, `!!${replies}?.dataset.threadReplying && ${replies}.innerText.includes('${name} is replying')`, 5_000))) return `while it writes its first answer, the replies button reads ${await text(replies)}`;
    await deps.shot('detailed-replying.png');
    deps.live(ownId, [onIt]);
    if (!(await waitInPage(win, `${replies}?.dataset.threadReplies === '1' && !${replies}.dataset.threadReplying && ${replies}.innerText.includes('1 reply')`, 5_000))) return `after its first answer, the replies button reads ${await text(replies)}`;
    deps.host(ownId, made.ownFolder, 'idle');
    // Where the request stands is on the line with your name, and under the chips what a session does now, or else what was said last.
    const standsAt = `${frame(request.uuid)}?.querySelector('[data-message-byline] [data-thread-state]')`;
    const preview = `${replies}?.querySelector('[data-thread-preview]')`;
    const stands = (state: string, word: string, kind: string, words: string) => waitInPage(win, `${standsAt}?.dataset.threadState === '${state}' && ${standsAt}.innerText.trim() === '${word}' && ${preview}?.dataset.threadPreview === '${kind}' && ${preview}.innerText.includes(${JSON.stringify(words)}) && ${replies}.getAttribute('aria-label').startsWith('1 reply, ') && ${replies}.getAttribute('aria-label').includes(${JSON.stringify(words)})`, 5_000);
    if (!(await stands('running', 'Working', 'live', 'Working'))) return `while its sessions work, the request reads ${await text(frame(request.uuid))}`;
    for (const id of jobs) deps.host(id, root, 'needs-you', 'Which evening?');
    if (!(await stands('needs-you', 'Needs you', 'said', 'On it. Plan the reading club comes first'))) return `with its sessions waiting on you, the request reads ${await text(frame(request.uuid))}`;
    const box0 = (await js(win, `(() => { const line = getComputedStyle(${replies}); return [line.borderTopWidth, line.backgroundColor].join(); })()`)) as string;
    if (box0 !== '0px,rgba(0, 0, 0, 0)') return `the replies line has a border or a background: ${box0}`;
    for (const id of jobs) deps.host(id, root, 'running');
    if (!(await stands('running', 'Working', 'live', 'Working'))) return `with its sessions at work again, the request reads ${await text(frame(request.uuid))}`;
    if (await js(win, `!!${chat}?.querySelector('[data-companion-thread]')`)) return 'the thread opened by itself';
    if (await js(win, `!!${frame(onIt.uuid)} || ${chat}.querySelector('[data-chat-list]').innerText.includes('On it.')`)) return 'its answer to the request shows in Messages, not only in the thread';
    // A plain question after it is answered in the chat.
    const asks = record('user', 'How is it going?');
    const going = say('Both are at work. Nothing waits on you.');
    deps.live(ownId, [asks, going]);
    if (!(await waitInPage(win, `!!${frame(asks.uuid)} && !!${frame(going.uuid)}`, 5_000))) return `a question that starts nothing is not answered in Messages, which reads ${await text(`${chat}?.querySelector('[data-chat-list]')`)}`;
    // Rows of a team chat: who wrote it over each message, all from one left edge, yours without a bubble.
    const rows = `[...${chat}.querySelectorAll('[data-chat-list] [data-message-row]')]`;
    const look = (await js(win, `(() => { const mine = ${frame(asks.uuid)}.querySelector('[data-prompt-bubble]'); return { by: ${rows}.map((r) => r.dataset.messageRow).join(), lefts: new Set(${rows}.map((r) => Math.round(r.getBoundingClientRect().left))).size, named: ${rows}.every((r) => /\\d/.test(r.querySelector('[data-message-byline]').innerText)), border: getComputedStyle(mine).borderTopWidth, wide: mine.getBoundingClientRect().width > 300 }; })()`)) as { by: string; lefts: number; named: boolean; border: string; wide: boolean };
    if (look.by !== 'you,companion,you,you,companion' || look.lefts !== 1 || !look.named || look.border !== '0px' || !look.wide) return `the messages are not rows of a team chat: ${JSON.stringify(look)}`;
    // Only the request has a state and room around it; with no request before it, no line.
    const plain = (await js(win, `(() => { const room = (e) => getComputedStyle(e).paddingTop; return { states: ${chat}.querySelectorAll('[data-chat-list] [data-thread-state]').length, request: room(${frame(request.uuid)}), other: room(${frame(asks.uuid)}), lines: ${chat}.querySelectorAll('[data-request-line]').length }; })()`)) as { states: number; request: string; other: string; lines: number };
    if (plain.states !== 1 || plain.request !== '14px' || plain.other !== '0px' || plain.lines !== 0) return `the request does not stand out from the plain messages: ${JSON.stringify(plain)}`;
    await deps.shotBoth('detailed-messages');
    // Claude Code compacts the chat: one line, not a message with your name.
    deps.live(ownId, [{ ...record('user', SUMMARY), isCompactSummary: true }]);
    const compacted = await checkCompactedLine(win, `${chat}?.querySelector('[data-chat-list]')`, () => deps.shotBoth('detailed-compacted'));
    if (compacted) return `in Messages, ${compacted}`;
    if ((await js(win, `${rows}.map((r) => r.dataset.messageRow).join()`)) !== look.by) return 'a compaction added a message to the chat';

    // Its thread: both sessions, and what is said there stays there.
    const rootKey = (await js(win, `${foot}.dataset.threadFoot`)) as string;
    const pane = `${chat}?.querySelector('[data-companion-thread]')`;
    // Everything under the message is one target, the sessions' names too. Each session has its own small button, inside no other.
    const parts = (await js(win, `(() => ({ nested: ${foot}.querySelectorAll('button button').length, names: ${foot}.querySelectorAll('button[data-session-chip]').length, open: [...${foot}.querySelectorAll('[data-open-session]')].map((b) => [b.dataset.openSession, b.dataset.tooltip, b.getAttribute('aria-label').startsWith('Open session: ')].join()).join('|') }))()`)) as { nested: number; names: number; open: string };
    if (parts.nested || parts.names || parts.open !== jobs.map((id) => `${id},Open session,true`).join('|')) return `the sessions under the request are not names with a button each: ${JSON.stringify(parts)}`;
    const named = `${foot}.querySelector('[data-session-chip="${invitation}"]')`;
    await pointAt(win, named);
    if (!(await waitInPage(win, `getComputedStyle(${foot}).backgroundColor !== 'rgba(0, 0, 0, 0)'`, 3_000))) return 'with the pointer on a session’s name, the lines under the message do not light up';
    await deps.shotBoth('detailed-thread-lines-hover');
    await clickOn(win, named);
    if (!(await waitInPage(win, `${pane}?.dataset.companionThread === ${JSON.stringify(rootKey)} && ${pane}.querySelectorAll('[data-started-list] [data-session-row]').length === 2`, 5_000))) return 'a click on a session’s name did not open its thread with both sessions';
    // Its first answer is the first reply, with its work folded under it.
    const answer = `${pane}?.querySelector('[data-thread-item]:not([data-thread-root])')`;
    if (!(await waitInPage(win, `!!${answer}?.querySelector('[data-message-of^="${onIt.uuid}"]') && ${answer}.querySelector('[data-message-steps]')?.innerText.includes('Show work')`, 3_000))) return `the first reply in the thread reads ${await text(answer)}`;
    if (!(await js(win, `!!${frame(request.uuid)}?.dataset.threadOpen`))) return 'the message of the open thread has no tint';
    if (!(await js(win, `${pane}.querySelector('[data-thread-root] [data-message-byline] [data-thread-state]')?.innerText.trim() === 'Working'`))) return 'the message at the top of the thread does not say where it stands';
    const box = `${pane}?.querySelector('[data-companion-thread-composer] textarea[data-composer]')`;
    if (!(await waitInPage(win, `!!${box}`, 3_000))) return 'the thread has no box';
    await setFieldValue(win, `[data-current-session="${ownId}"] [data-companion-thread-composer] textarea[data-composer]`, 'Put a book on the list for the first evening.');
    await press(box, 'Enter');
    if (!(await until(() => sent().some((t) => t.includes('Put a book on the list')), 5_000))) return `the reply in the thread was not sent (${JSON.stringify(sent())})`;
    const canvasCall = async (action: string, input?: unknown) => {
      const before = tools('canvas_action').length;
      deps.tool(ownId, 'canvas_action', { canvas: 'reading-list', action, ...(input ? { input } : {}) });
      return (await until(() => tools('canvas_action').length > before, 10_000)) ? tools('canvas_action').at(-1)!.result : null;
    };
    const add = { title: 'Project Hail Mary' };
    const added = await canvasCall('add_item', add);
    if (!added || added.error) return `add_item answered ${added?.text ?? 'nothing'}`;
    from(60_000);
    const reply = record('user', sent().find((t) => t.includes('Put a book on the list'))!);
    const listed = say('Project Hail Mary is on it, for the first evening.');
    deps.live(ownId, [reply, ...call('mcp__seshboard__canvas_action', { canvas: 'reading-list', action: 'add_item', input: add }, added.text), listed]);
    if (!(await waitInPage(win, `!!${frame(reply.uuid, 'thread')} && !!${frame(listed.uuid, 'thread')}`, 5_000))) return `the reply and its answer are not in the thread, which reads ${await text(pane)}`;
    if (await js(win, `!!${frame(reply.uuid)} || !!${frame(listed.uuid)}`)) return 'a reply in the thread shows in Messages too';
    const card = `${pane}?.querySelector('[data-canvas-change-card]')`;
    if (!(await waitInPage(win, `${card}?.innerText.includes('Added a book to Reading list')`, 5_000))) return `a canvas change in a thread shows no card (${await text(pane)})`;
    await deps.shotBoth('detailed-thread');
    // What you do with a message is over its top corner, clear of its "Ran …" line: also in a thread of 400px, narrower
    // than it goes by hand, and with the work unfolded.
    const work = `${answer}?.querySelector('[data-message-steps] [data-activity] > button')`;
    const wide = (await js(win, `${pane}.style.width`)) as string;
    await js(win, `(${pane}).style.setProperty('width', '400px')`);
    if (!(await waitInPage(win, `${pane}.offsetWidth === 400`, 3_000))) return 'the thread did not go to 400px';
    const folded = await hoverStaysClear(win, pane);
    if (folded) return `in a thread of 400px, ${folded}`;
    // The one with work under it, for the picture and for what its toolbar has: the one place for all of it.
    const at = (await js(win, `(() => { const e = ${work}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) }; })()`)) as { x: number; y: number };
    win.webContents.sendInputEvent({ type: 'mouseMove', ...at });
    if (!(await waitInPage(win, `getComputedStyle(${answer}.querySelector('[data-message-toolbar]')).opacity === '1' && ${work}.contains(document.elementFromPoint(${at.x}, ${at.y}))`, 3_000))) return 'with the pointer on its work, a reply shows no toolbar';
    await deps.shotBoth('detailed-thread-hover');
    const does = (await js(win, `[...${answer}.querySelectorAll('[data-message-toolbar] button')].map((b) => b.getAttribute('aria-label')).join()`)) as string;
    if (does !== 'Show work,Read this reply,Copy as Markdown,More') return `a reply's toolbar in the thread has ${does}`;
    await js(win, `${answer}.querySelector('[data-message-more]').click()`);
    if (!(await waitInPage(win, `['[data-message-copy-rich]', '[data-message-fork]', '[data-remember-message]'].every((one) => !!document.querySelector('[role=menu] ' + one))`, 3_000))) return 'a reply’s ⋯ has no Copy as rich text, Fork from here and Remember this';
    await deps.shot('detailed-thread-more.png');
    await js(win, `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    if (!(await waitInPage(win, `!document.querySelector('[role=menu]') && !!${pane}`, 3_000))) return 'Esc did not close only the menu of a reply';
    await js(win, `${work}.click()`);
    if (!(await waitInPage(win, `${work}?.getAttribute('aria-expanded') === 'true'`, 3_000))) return 'Show work did not open the work under a reply';
    const unfolded = await hoverStaysClear(win, pane);
    if (unfolded) return `with its work open, in a thread of 400px, ${unfolded}`;
    await js(win, `${work}.click()`);
    const inChat = await hoverStaysClear(win, `${chat}.querySelector('[data-chat-list]')`);
    if (inChat) return `in Messages, ${inChat}`;
    // With room for it, how long the turn took is after the time on the name line, once.
    const took = `${frame(going.uuid)}?.querySelector('[data-message-byline] [data-turn-took]')`;
    if (!(await waitInPage(win, `${took}?.offsetWidth > 0 && getComputedStyle(${took}).opacity === '1' && /\\d+s/.test(${took}.querySelector('[data-turn-duration]').innerText)`, 3_000))) return `on hover, the name line of an answer does not say how long it took: ${await text(frame(going.uuid))}`;
    await deps.shotBoth('detailed-messages-hover');
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
    await js(win, `(${pane}).style.setProperty('width', ${JSON.stringify(wide)})`);
    // No room for all three: the canvas is a button, and pressed it takes its place back, with the thread over Messages.
    // What it composes goes to the thread's box, not to the one of Messages.
    await js(win, `${chat}.querySelector('[data-its-canvas-button="reading-list"]').click()`);
    if (!(await waitInPage(win, `${panel}?.dataset.canvasView === 'page' && ${pane}?.dataset.companionThreadMode === 'replace'`, 10_000))) return `with a thread open, its button did not bring the canvas back beside it (${String(await js(win, `[${panel}?.dataset.canvasView, ${pane}?.dataset.companionThreadMode].join()`))})`;
    await deps.shot('detailed-thread-canvas.png');
    await canvasCall('ask');
    if (!(await waitInPage(win, `${box}.value.includes('Is Emma a long read?')`, 5_000))) return 'with a thread open, what the canvas composed did not reach the thread’s box';
    await setFieldValue(win, `[data-current-session="${ownId}"] [data-companion-thread-composer] textarea[data-composer]`, '');
    await js(win, `${panel}.querySelector('[data-canvas-close]').click()`);
    if (!(await waitInPage(win, `!${panel} && ${pane}?.dataset.companionThreadMode === 'beside'`, 5_000))) return 'without its canvas, the thread did not go back beside Messages';
    await js(win, `${card}.querySelector('[data-canvas-change-undo]').click()`);
    if (!(await waitInPage(win, `${card}?.dataset.canvasChangeState === 'undone'`, 8_000))) return 'Undo in the thread did not mark the card';
    if (((await canvasCall('list'))?.text ?? '').includes(add.title)) return 'after Undo in the thread, the book is still on the list';

    // A link in the thread opens as one in Messages does: in the chat's own browser, with the thread still open.
    const linked = say('The library has it: [its page](https://example.com/thread-book).');
    deps.live(ownId, [linked]);
    const threadLink = `${frame(linked.uuid, 'thread')}?.querySelector('a[href="https://example.com/thread-book"]')`;
    const threadLinks = await checkLinks(win, deps, chat, threadLink, 'https://example.com/thread-book', () => deps.shotBoth('detailed-thread-link'));
    if (threadLinks) return `in the thread, ${threadLinks}`;
    if (!(await waitInPage(win, `!!${pane}`, 3_000))) return 'the thread was gone once the browser beside it closed';

    // A session of the thread is done: its next step sits on the message about it. Its own conversation is behind its row.
    deps.host(invitation, root, 'idle');
    await deps.endTurn(invitation, 'The invitation is written.');
    // Not read yet: the stand-in's unread is the page's own.
    await js(win, `window.__smoke.summaries.seed(${JSON.stringify([{ id: invitation, title: titles[1], cwd: root, unread: true, startedByCompanion: name }])})`);
    from(30_000);
    const ready = say('Write the club invitation is ready for you: one page, friendly.');
    deps.live(ownId, [ready]);
    if (!(await waitInPage(win, has(`[data-job-review="${invitation}"]`, `${frame(ready.uuid, 'thread')}?.closest('[data-thread-item]')`), 8_000))) return `the message about the finished session has no next step (${await text(pane)})`;
    if (!(await js(win, has(`[data-session-chip="${invitation}"]`, frame(ready.uuid, 'thread'))))) return 'its message names the session, but not as a chip';
    await deps.shotBoth('detailed-thread-review');
    await js(win, `${pane}.querySelector('[data-started-list] [data-session-open="${plan}"]').click()`);
    if (!(await waitInPage(win, `${pane}?.querySelector('[data-thread-session]')?.dataset.threadSession === '${plan}'`, 3_000))) return 'a session in the Started list did not open its conversation in the thread';
    await deps.shot('detailed-thread-session.png');
    // Its links open beside this chat too, not in the browser of the session, which isn't on screen.
    deps.live(plan, [say('Dates: [the calendar](https://example.com/session-dates).')]);
    const sessionLinks = await checkLinks(win, deps, chat, `${pane}?.querySelector('[data-job-thread-session] a[href="https://example.com/session-dates"]')`, 'https://example.com/session-dates');
    if (sessionLinks) return `in a session shown in the thread, ${sessionLinks}`;
    await js(win, `${pane}.querySelector('[data-thread-session-back]').click()`);
    if (!(await waitInPage(win, `!${pane}?.querySelector('[data-thread-session]') && !!${pane}.querySelector('[data-thread-root]')`, 3_000))) return '← did not go back to the thread';
    // Side, Half and Full, as the other panels have them. Half is as wide as Messages, with its canvas beside it too.
    const size = (one: string) => `${pane}.querySelector('[data-panel-size="${one}"]')`;
    const widths = `(() => { const of = (e) => Math.round(e?.getBoundingClientRect().width ?? 0); return { chat: of(${chat}?.querySelector('[data-chat-column]')), thread: of(${pane}), canvas: of(${panel}), mode: ${pane}?.dataset.companionThreadMode ?? null, picked: ${pane}?.querySelector('[data-panel-size][aria-checked="true"]')?.dataset.panelSize ?? null }; })()`;
    const isHalf = `(({ chat, thread, mode, picked }) => mode === 'beside' && picked === 'half' && thread > 0 && Math.abs(chat - thread) <= 2)(${widths})`;
    const read = () => js(win, `JSON.stringify(${widths})`) as Promise<string>;
    await js(win, `${size('full')}.click()`);
    if (!(await waitInPage(win, `${pane}?.dataset.companionThreadMode === 'full'`, 3_000))) return 'Full did not fill the pane';
    await js(win, `${size('half')}.click()`);
    if (!(await waitInPage(win, isHalf, 3_000))) return `at Half, the thread is not as wide as Messages: ${await read()}`;
    await deps.shotBoth('detailed-thread-half');
    const [halfWide, halfHigh] = win.getContentSize() as [number, number];
    win.setContentSize(1900, halfHigh);
    await js(win, `${chat}.querySelector('[data-its-canvas-button="reading-list"]')?.click()`);
    if (!(await waitInPage(win, `${isHalf} && ${widths}.canvas > 0`, 10_000))) return `at Half beside its canvas, the thread is not as wide as Messages: ${await read()}`;
    await deps.shotBoth('detailed-thread-half-canvas');
    await js(win, `${panel}.querySelector('[data-canvas-close]').click()`);
    // The same three with the browser beside it, opened from a link in the thread.
    const web = `${chat}?.querySelector('[data-web-preview]')`;
    const besideWeb = (state: string) => waitInPage(win, `(${web}?.getBoundingClientRect().width ?? 0) > 200 && ${web}.getBoundingClientRect().left >= ${pane}.getBoundingClientRect().right - 1 && ${state}`, 5_000);
    deps.setBrowser(true);
    try {
      await waitInPage(win, `!!document.querySelector('[data-nav="browser"]')`, 3_000);
      await js(win, `${threadLink}.click()`);
      if (!(await besideWeb(isHalf))) return `at Half beside the browser, the thread is not as wide as Messages: ${await read()}`;
      await deps.shotBoth('detailed-thread-half-browser');
      await js(win, `${size('full')}.click()`);
      if (!(await besideWeb(`(({ chat, mode }) => mode === 'full' && chat === 0)(${widths})`))) return `Full beside the browser reads ${await read()}`;
      await js(win, `${size('side')}.click()`);
      if (!(await besideWeb(`(({ chat, thread, mode, picked }) => mode === 'beside' && picked === 'side' && chat >= 479 && thread > 0)(${widths})`))) return `Side beside the browser reads ${await read()}`;
      await js(win, `${size('half')}.click()`);
      if (!(await besideWeb(isHalf))) return `back at Half beside the browser: ${await read()}`;
      // Too narrow for all three: the thread takes the place of Messages, and gets its size back with the room.
      win.setContentSize(halfWide, halfHigh);
      if (!(await besideWeb(`${widths}.mode === 'replace'`))) return `without room for Messages, the thread and the browser: ${await read()}`;
      await js(win, `${web}.querySelector('[data-web-preview-close]').click()`);
      if (!(await waitInPage(win, `!${web} && ${isHalf}`, 5_000))) return `once the browser closed, the thread is not at Half: ${await read()}`;
    } finally {
      deps.setBrowser(false);
    }
    win.setContentSize(halfWide, halfHigh);
    // The next thread opens at the size you left this one at.
    await js(win, `${pane}.querySelector('[data-companion-thread-close]').click()`);
    if (!(await waitInPage(win, `!${pane}`, 3_000))) return '✕ did not close the thread at Half';
    await deps.home();
    await js(win, `${row}.click()`);
    if (!(await waitInPage(win, `!!${foot}?.querySelector('[data-thread-replies]')`, 5_000))) return 'its chat did not open again';
    await js(win, `${foot}.querySelector('[data-thread-replies]').click()`);
    if (!(await waitInPage(win, isHalf, 5_000))) return `a thread did not open at Half again: ${await read()}`;
    // Its edge makes it Side again, at the width you give it.
    const before = (JSON.parse(await read()) as { thread: number }).thread;
    await press(`${pane}.querySelector('[data-panel-resize]')`, 'ArrowRight');
    if (!(await waitInPage(win, `(({ thread, picked }) => picked === 'side' && thread < ${before})(${widths})`, 3_000))) return `← → on its edge did not make it Side at a width of its own: ${await read()}, from ${before}`;
    await js(win, `${pane}.querySelector('[data-companion-thread-close]').click()`);
    if (!(await waitInPage(win, `!${pane}`, 3_000))) return '✕ did not close the thread';
    if (!(await waitInPage(win, `/^\\d+ repl/.test(${foot}?.querySelector('[data-thread-replies]')?.innerText ?? '')`, 3_000))) return `the replies button reads ${await text(`${foot}?.querySelector('[data-thread-replies]')`)}`;
    // The small button at the end of its line opens the session itself, and no thread.
    await clickOn(win, `${foot}.querySelector('[data-open-session="${plan}"]')`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${plan}"]')`, 5_000))) return 'Open session on a session’s line did not open it';
    await js(win, `${row}.click()`);
    if (!(await waitInPage(win, `!!${foot} && !${pane}`, 8_000))) return 'Open session opened its thread too';

    // A question is a card in Messages; under Waiting on you a number and ⏎ answer it, and it folds in both.
    const ask = async (input: Record<string, unknown>) => {
      from(10_000);
      const { you, lead: _, ...question } = input;
      const before = tools('ask_user').length;
      deps.tool(ownId, 'ask_user', question);
      if (!(await until(() => tools('ask_user').length > before, 8_000))) return null;
      const mine = record('user', String(you));
      const words = say(String(input.lead));
      deps.live(ownId, [mine, words, ...call('mcp__seshboard__ask_user', question, tools('ask_user').at(-1)!.result.text)]);
      return words;
    };
    const first = await ask({ you: 'Do you need anything from me?', lead: 'One thing before I invite people: [the room](https://example.com/waiting-room).', question: 'Which evening suits you?', context: 'Most of them are free on both.', choices: ['Tuesday', 'Thursday'], details: ['The library is open late', 'Two of them can stay longer'], recommended: 1 });
    if (!first) return 'ask_user did not answer';
    const asked = `${chat}?.querySelector('[data-message-frame="chat"] [data-question-ask]')`;
    if (!(await waitInPage(win, `[...(${asked}?.querySelectorAll('[data-question-choice]') ?? [])].map((c) => c.dataset.questionChoice).join() === 'Tuesday,Thursday' && ${asked}.innerText.includes('Recommended') && ${asked}.innerText.includes('The library is open late')`, 8_000))) return `its question shows no card in Messages (${await text(asked)})`;
    const count = `${chat}?.querySelector('[data-companion-tab="waiting"] [data-waiting-count]')?.dataset.waitingCount ?? '0'`;
    if (!(await waitInPage(win, `(${count}) === '2'`, 3_000))) return `Waiting on you counts ${String(await js(win, count))}, not its question and its session to look at`;
    await deps.shotBoth('detailed-question');
    if (!(await tab('waiting'))) return 'Waiting on you did not open';
    const waiting = `${chat}?.querySelector('[data-waiting-view]')`;
    const open = `${waiting}?.querySelector('[data-waiting-section="call"] [data-waiting-open]')`;
    if (!(await waitInPage(win, `!!${open}?.querySelector('[data-question-ask]') && !!${waiting}.querySelector('[data-waiting-section="look"] [data-waiting-item]')`, 5_000))) return `Waiting on you does not open its question and list the session to look at (${await text(waiting)})`;
    await deps.shotBoth('detailed-waiting');
    const waitingLinks = await checkLinks(win, deps, chat, `${open}?.querySelector('[data-waiting-message] a[href="https://example.com/waiting-room"]')`, 'https://example.com/waiting-room');
    if (waitingLinks) return `under Waiting on you, ${waitingLinks}`;
    const waitingRow = `${open}.querySelector('[data-waiting-row]')`;
    await js(win, `${waitingRow}.focus()`);
    await press(waitingRow, '2');
    await waitInPage(win, `${open}.querySelector('[data-question-choice="Thursday"]').getAttribute('aria-checked') === 'true'`, 2_000);
    await press(waitingRow, 'Enter');
    if (!(await until(() => sent().some((t) => t.includes('Thursday')), 5_000))) return `2 and ⏎ under Waiting on you did not answer (${JSON.stringify(sent().slice(-2))})`;
    if (!(await tab('messages'))) return 'Messages did not open again';
    if (!(await waitInPage(win, `!${asked} && [...${chat}.querySelectorAll('[data-message-frame="chat"] [data-question-answered]')].some((e) => e.innerText.includes('You chose Thursday'))`, 5_000))) return `answered under Waiting on you, the card in Messages did not fold (${await text(`${frame(first.uuid)}`)})`;

    // Later hides one until its time, and the time brings it back at the top.
    if (!(await ask({ you: 'And for the evening itself?', lead: 'And the snacks.', question: 'Shall I order the snacks?', choices: ['Order them', 'We bring our own'] }))) return 'the second ask_user did not answer';
    if (!(await waitInPage(win, `!!${asked}`, 5_000))) return 'its second question shows no card';
    await js(win, `${asked}.focus()`);
    await press(asked, 'h');
    if (!(await waitInPage(win, `!!document.querySelector('[data-later-menu] [data-later-choice="hour"]')`, 3_000))) return 'H did not offer the times of Later';
    await deps.shot('detailed-later-menu.png');
    await js(win, `document.querySelector('[data-later-menu] [data-later-choice="hour"]').click()`);
    if (!(await waitInPage(win, `(${count}) === '1'`, 5_000))) return 'a question put off still counts under Waiting on you';
    if (!(await tab('waiting'))) return 'Waiting on you did not open again';
    if (!(await waitInPage(win, `!${waiting}.querySelector('[data-waiting-kind="question"]') && ${waiting}.querySelector('[data-waiting-later-list]')?.dataset.waitingLaterList === '1'`, 3_000))) return `a question put off still waits (${await text(waiting)})`;
    await js(win, `${waiting}.querySelector('[data-waiting-later-list]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-later-list] [data-later-group="upcoming"] [data-later-item]')`, 3_000))) return 'Later does not list it under Upcoming';
    await deps.shotBoth('detailed-later');
    await js(win, `document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    // Two hours on, in this window's own clock: the chat reads the time again when it opens.
    await js(win, `(() => { const now = Date.now.bind(Date); window.__smokeNow = Date.now; Date.now = () => now() + 7_200_000; })()`);
    try {
      await deps.home();
      await js(win, `${row}.click()`);
      if (!(await waitInPage(win, `(${count}) === '2' && !!${waiting}?.querySelector('[data-waiting-section="call"] [data-waiting-kind="question"] [data-waiting-back]')`, 8_000))) return `once its time has passed, it does not wait again (${await text(waiting)})`;
    } finally {
      await js(win, `(() => { Date.now = window.__smokeNow; delete window.__smokeNow; })()`);
    }

    // Overview: its sessions, and its canvas with its last change.
    if (!(await tab('overview'))) return 'Overview did not open';
    const card2 = (id: string) => `${chat}?.querySelector('[data-overview-card="${id}"]')`;
    if (!(await waitInPage(win, `${card2('sessions')}?.querySelectorAll('[data-session-row]').length === 2 && ${card2('canvas')}?.innerText.includes('Last changed by ${name}') && ${card2('canvas')}.innerText.includes('Added a book')`, 5_000))) return `Overview reads ${await text(`${chat}?.querySelector('[data-overview]')`)}`;
    await deps.shotBoth('detailed-overview');

    // Narrow: the canvas goes behind its button and a thread takes the place of Messages.
    if (!(await tab('messages'))) return 'Messages did not open after Overview';
    win.setContentSize(1000, height);
    if (!(await waitInPage(win, has('[data-its-canvas-button="reading-list"]'), 5_000))) return 'with no room, the header has no button for its canvas';
    await js(win, `${foot}.querySelector('[data-thread-replies]').click()`);
    if (!(await waitInPage(win, `${pane}?.dataset.companionThreadMode === 'replace' && !!${pane}.querySelector('[data-companion-thread-back]')`, 5_000))) return 'in a narrow window the thread did not take the place of Messages';
    if (await js(win, `!!${pane}.querySelector('[data-panel-size], [data-panel-size-menu]')`)) return 'in a narrow window the thread has sizes it can’t take';
    await deps.shotBoth('detailed-narrow');
    await js(win, `${pane}.querySelector('[data-companion-thread-back]').click()`);
    if (!(await waitInPage(win, `!${pane} && ${frame(request.uuid)}?.offsetWidth > 0`, 3_000))) return '← did not go back to Messages';
    win.setContentSize(1500, height);

    // The same conversation in Simple chat: one stream, with the jobs' lines under the message the thread hangs off.
    const simple = await setChatStyle(win, deps, made, 'simple');
    if (simple) return simple;
    const order = `(() => { const all = [...${chat}.querySelectorAll('[data-simple-bubble], [data-simple-job]')]; const at = (test) => all.findIndex(test); const said = (words) => at((e) => e.dataset.simpleBubble !== undefined && e.innerText.includes(words)); return [said('Start a reading club'), at((e) => e.dataset.simpleJob === '${plan}'), at((e) => e.dataset.simpleJob === '${invitation}'), said('Put a book on the list'), said('Project Hail Mary is on it')]; })()`;
    // Only the rows near the view are in the page: your reply and the answer to it at its end, then your request, its two jobs and that reply at its top.
    const inOrder = (rows: string) => `(${rows}).every((at, i, all) => at >= 0 && (i === 0 || at > all[i - 1]))`;
    if (!(await waitInPage(win, `(${scrollExpr(chat, 'end')}, ${inOrder(`${order}.slice(3)`)})`, 5_000))) return `at the end of Simple chat, the request, its two jobs, your reply and the answer come at ${JSON.stringify(await js(win, order))}`;
    if (!(await waitInPage(win, `(${scrollExpr(chat, 'top')}, ${inOrder(`${order}.slice(0, 4)`)})`, 5_000))) return `at the top of Simple chat, the request, its two jobs, your reply and the answer come at ${JSON.stringify(await js(win, order))}`;
    if (await js(win, has('[data-companion-tab], [data-thread-foot], [data-companion-thread]'))) return 'Simple chat still shows tabs or threads';
    await deps.shot('detailed-as-simple.png');
    return 'ok: messages are rows with who wrote them; one request with two sessions is one thread under its message, opened by a click on a session’s name while the button after it opens the session, with its first answer in it and nothing else of it in Messages; a plain question is answered in Messages; a reply, a canvas change with Undo and a session’s next step stay in it; the thread has Side, Half and Full, and the next one opens at the size you left; a question answered under Waiting on you folds in Messages, Later hides one until its time, Overview lists its sessions and canvas, and Simple chat shows the same as one stream';
  } finally {
    win.setContentSize(width, height);
    await js(win, 'window.__smoke.summaries.clear()');
    for (const id of jobs) deps.host(id, made.root, 'closed');
    await removeCompanion(win, deps, made);
    await deps.home();
  }
}

/**
 * A link outside the message list follows the browser setting, as one in it does. On: a click opens it in the chat's
 * Browser panel, ⌘-click leaves it to the system browser, and a right-click offers both. Off: a click leaves it to the
 * system browser and no panel opens. Leaves the browser off, as a scripted run starts. Null, or what went wrong.
 */
export async function checkLinks(win: BrowserWindow, deps: CompanionsSmoke, chat: string, link: string, url: string, shot?: () => Promise<void>): Promise<string | null> {
  const web = `${chat}?.querySelector('[data-web-preview]')`;
  const click = (type: string, init = '') => js(win, `${link}.dispatchEvent(new MouseEvent('${type}', { bubbles: true, cancelable: true, view: window, clientX: 200, clientY: 200${init} }))`);
  const wentOut = async (from: number) => (await until(() => deps.outside.length > from, 3_000)) && deps.outside.at(-1) === url;
  if (!(await waitInPage(win, `!!${link}`, 5_000))) return `there is no link to ${url}`;
  try {
    deps.setBrowser(true);
    await waitInPage(win, `!!document.querySelector('[data-nav="browser"]')`, 3_000);
    let before = deps.outside.length;
    await click('click');
    if (!(await waitInPage(win, `${web}?.querySelector('[data-browser-address]')?.value.includes(${JSON.stringify(url.replace('https://', ''))})`, 5_000))) return `with the browser on, a link did not open in the chat's browser (sent out: ${JSON.stringify(deps.outside.slice(before))})`;
    if (deps.outside.length > before) return 'with the browser on, a link also went to the system browser';
    await shot?.();
    await js(win, `${web}.querySelector('[data-web-preview-close]').click()`);
    if (!(await waitInPage(win, `!${web} && !!${link}`, 3_000))) return 'the browser beside the chat did not close, or the link was gone after it';
    await click('contextmenu');
    if (!(await waitInPage(win, `['[data-open-link-browser-menu]', '[data-open-link-external-menu]', '[data-copy-link-menu]'].every((one) => !!document.querySelector('[role=menu] ' + one))`, 3_000))) return 'a right-click on a link does not offer both browsers and Copy link';
    await js(win, `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    if (!(await waitInPage(win, `!document.querySelector('[role=menu]')`, 3_000))) return 'Esc did not close the menu of a link';
    await click('click', `, ${MOD_KEY_PROPERTY}: true`);
    if (!(await wentOut(before))) return 'with the browser on, ⌘-click did not go to the system browser';
    deps.setBrowser(false);
    if (!(await waitInPage(win, `!document.querySelector('[data-nav="browser"]')`, 3_000))) return 'the browser did not turn off';
    before = deps.outside.length;
    await click('click');
    if (!(await wentOut(before))) return 'with the browser off, a link did not go to the system browser';
    if (await js(win, `!!${web}`)) return 'with the browser off, a link opened a panel';
    return null;
  } finally {
    deps.setBrowser(false);
  }
}
