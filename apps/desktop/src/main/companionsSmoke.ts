import type { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { blockedResult, toCallToolResult } from '@seshboard/protocol/bridge';
import { setFieldValue, settle, until, waitInPage } from './pageDriver.ts';
import { MOD_MODIFIER } from './smokeKeys.ts';

// The smoke step of companions (#424). Everything runs on stand-ins: the companion's own session and the session it
// starts are the engine's stand-in hosts (`stubQueueStarts`), so no prompt reaches an agent.

const js = (win: BrowserWindow, code: string) => win.webContents.executeJavaScript(code);

/** What the step needs from main. */
export interface CompanionsSmoke {
  shot(name: string): Promise<void>;
  /** Runs a palette command by its title; true once it ran. */
  paletteCommand(title: string, id: string): Promise<boolean>;
  /** One event a companion wakes on happens now (the engine's `smokeCompanionEvent`). */
  fireEvent(companionId: string, event: string): void;
  /** One of the companion's tools, called as its MCP server would (the engine's `smokeSessionTool`). */
  tool(sessionId: string, tool: string, args: Record<string, unknown>): void;
  /** Where the engine writes what the stand-ins got (`smoke-orchestrator.jsonl`) and the tools answered (`smoke-session-tools.jsonl`). */
  logs: { starts: string; tools: string };
  /** A throwaway git repository, added as a project in the engine only; `remove` takes both away. */
  project(): { path: string; remove(): void };
  /** Messages in a stand-in's conversation, as its agent would have written them (the engine's `smokeLive`). */
  live(sessionId: string, messages: Array<{ type: 'user' | 'assistant'; uuid: string; content: unknown; timestamp: string }>): void;
  /** Ends a stand-in's turn with a reply, as its agent would (the engine's `smokePipelineTurn`). */
  endTurn(sessionId: string, reply: string): Promise<void>;
  /** A stand-in session's state (the engine's `smokeQueueHost`). */
  host(sessionId: string, cwd: string, state: 'running' | 'needs-you' | 'idle' | 'closed', question?: string): void;
  /** The session the next steps work in, opened again at the end. */
  home(): Promise<void>;
  /** Sets preferences (the companions card in the sidebar, Do not disturb). */
  setPrefs(patch: { companionsIntro?: 'ask' | 'done'; notificationsPausedUntil?: number | null }): void;
  /** A picture in light and in dark (`<name>-light.png`, `<name>-dark.png`). */
  shotBoth(name: string): Promise<void>;
  /** Emulates the system's Reduce motion, or stops. */
  reducedMotion(on: boolean): Promise<void>;
  /** A line for the run's log (what a step had to work around). */
  note?(text: string): void;
  /** Opens a `seshboard://` link as macOS hands one over (main's `openDeepLink`). */
  openLink(url: string): void;
  /**
   * Opens Quick start, checks that `name` is under Companions (after Actions), picks it as the token and goes back with
   * ⌫, then picks it again and opens it with ⌘↩ (nothing typed), or with `send` sends that text with ↩: 'ok: …' once it
   * did, or what went wrong.
   */
  quickStartCompanion(name: string, options?: { send?: string }): Promise<string>;
  /** A Mistral Vibe profile on a throwaway folder (the demo's made-up Vibe), or null where there is none. */
  vibeProfile(): { remove(): void } | null;
}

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

/**
 * companions: New companion… from the palette creates "Smokey" with all projects; its row shows at the top of the
 * sidebar and its stand-in session got its role. Its start_session asks on a card in its session that names the
 * project; Allow starts a stand-in there, whose header says "Started by Smokey", and Open there leads back. Its jobs'
 * overview, threads and tray follow (`runCompanionReplies`). The companion stays for the next step
 * (`runCompanionsWorkStep`), which ends with Delete… from its row's menu: run both with `--only "companions:"`.
 */
export async function runCompanionsStep(win: BrowserWindow, deps: CompanionsSmoke): Promise<string> {
  const project = deps.project();
  const name = 'Smokey';
  const row = `document.querySelector('[data-sidebar-companions] [data-companion-row="${name}"]')`;
  const beforeStarts = lines(deps.logs.starts).length;
  const beforeTools = lines(deps.logs.tools).length;
  let ownId = '';
  let ownFolder = '';
  let workerId = '';
  let orchestratorId = '';
  let allowedId = '';
  // Its view (#424): a second orchestrator Allowed on the inline card, and a session outside its world that asks.
  const viewIds: string[] = [];
  let vibeId = '';
  let vibeFolder = '';
  // Set once the companion is handed to the next step, which closes it.
  let handed: CompanionRun | null = null;
  try {
    // The card about companions in the sidebar (shown until a companion exists): its action opens New companion.
    deps.setPrefs({ companionsIntro: 'ask' });
    const intro = `document.querySelector('[data-companions-intro]')`;
    if (!(await waitInPage(win, `!!${intro}`, 5_000))) return 'no card about companions in the sidebar';
    await deps.shot('companions-intro.png');
    await js(win, `${intro}.querySelector('[data-companions-intro-open]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-dialog] [data-companion-name]') && !${intro}`, 3_000))) return 'the companions card did not open New companion and go';
    await js(win, `[...document.querySelectorAll('[data-companion-dialog] button')].find((b) => b.innerText.trim() === 'Cancel')?.click()`);
    if (!(await waitInPage(win, `!document.querySelector('[data-companion-dialog]')`, 3_000))) return 'Cancel did not close New companion';
    if (!(await deps.paletteCommand('New companion', 'new-companion'))) return 'the palette did not run New companion…';
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-dialog] [data-companion-name]')`, 3_000))) return 'New companion did not open its dialog';
    const suggested = (await js(win, `document.querySelector('[data-companion-dialog] [data-companion-name]').value`)) as string;
    if (!suggested) return 'New companion suggested no name';
    // Step 1, Who: a bad name holds up Next.
    const dialogStep = (n: number) => waitInPage(win, `document.querySelector('[data-companion-dialog]')?.dataset.companionStep === '${n}'`, 3_000);
    const clickNext = () => js(win, `document.querySelector('[data-companion-dialog] [data-companion-next]').click()`);
    if (!(await dialogStep(1))) return 'New companion did not open on its first step';
    await setFieldValue(win, '[data-companion-dialog] [data-companion-name]', 'Big Smokey');
    if (!(await waitInPage(win, `document.querySelector('[data-companion-dialog] [data-companion-next]').disabled`, 2_000))) return 'a name with a space did not disable Next';
    await setFieldValue(win, '[data-companion-dialog] [data-companion-name]', name);
    await setFieldValue(win, '[data-companion-dialog] [data-companion-persona]', 'A patient senior engineer who likes small steps.');
    if (!(await js(win, `!document.querySelector('[data-companion-dialog] [data-companion-back]') && document.querySelector('[data-companion-dialog] [data-companion-steps]')?.innerText.replace(/\\s+/g, ' ').includes('Name › 2 Projects › 3 Look › 4 How much on its own › 5 How it works for you')`))) return `step 1 has Back, or its steps are not Name, Projects, Look, How much on its own, How it works for you (${String(await js(win, `document.querySelector('[data-companion-dialog] [data-companion-steps]')?.innerText`))})`;
    await deps.shotBoth('companion-new-who');
    await clickNext();
    // Step 2, Projects: the projects, the reach, the agent and its instructions.
    if (!(await dialogStep(2))) return 'Next did not go to step 2 (Projects)';
    await setFieldValue(win, '[data-companion-dialog] [data-companion-instructions]', 'Keep pull requests small.');
    // Only the ones I pick: a dropdown with a search field, its picks summed up on the button. Then back to All.
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-projects="pick"]').click()`);
    const picker = `document.querySelector('[data-companion-dialog] [data-companion-project-picker]')`;
    if (!(await waitInPage(win, `!!${picker}`, 3_000))) return 'Only the ones I pick shows no project picker';
    if (!(await js(win, `document.querySelector('[data-companion-dialog] [data-companion-next]').disabled`))) return 'Next is not held up with no project picked';
    await js(win, `${picker}.click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-project-multi-search]')`, 3_000))) return 'the project picker has no search field';
    // The search finds a project by its name: the last one listed, which then is the first left.
    const rows = `[...document.querySelectorAll('[data-prompt-project]')]`;
    const listed = (await js(win, `${rows}.map((r) => [r.dataset.promptProject, r.dataset.promptProjectName])`)) as Array<[string, string]>;
    if (listed.length < 2) return `the project picker lists ${listed.length} projects`;
    const [pickedRoot, projectName] = listed.at(-1)!;
    await setFieldValue(win, '[data-project-multi-search]', projectName);
    if (!(await waitInPage(win, `${rows}.length < ${listed.length} && ${rows}[0].dataset.promptProject === ${JSON.stringify(pickedRoot)}`, 3_000))) return `searching the picker for ${projectName} left ${String(await js(win, `JSON.stringify(${rows}.map((r) => r.innerText.trim()))`))}`;
    await js(win, `${rows}[0].click()`);
    if (!(await waitInPage(win, `${picker}.innerText.includes(${JSON.stringify(projectName)})`, 3_000))) return `the picker's button says ${JSON.stringify(await js(win, `${picker}.innerText`))} after a pick`;
    await js(win, `document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await waitInPage(win, `!document.querySelector('[data-project-multi-search]')`, 2_000);
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-dialog]')`, 1_000))) return 'Escape in the project picker closed New companion';
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-projects="all"]').click()`);
    // Reach: Its projects by default; Anywhere shows its warning. Back to Its projects, which the steps after expect.
    const dialogReach = `document.querySelector('[data-companion-dialog] [data-companion-reach]')?.dataset.companionReach`;
    if (!(await js(win, `${dialogReach} === 'projects' && !document.querySelector('[data-companion-dialog] [data-companion-reach-warning]')`))) return 'New companion’s Reach is not Its projects by default';
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-reach-choice="anywhere"]').click()`);
    if (!(await waitInPage(win, `${dialogReach} === 'anywhere' && !!document.querySelector('[data-companion-dialog] [data-companion-reach-warning]')`, 3_000))) return 'Anywhere on this computer in New companion shows no warning';
    // Its projects and these folders: the list of folders, empty, with Add folder….
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-reach-choice="folders"]').click()`);
    if (!(await waitInPage(win, `${dialogReach} === 'folders' && document.querySelector('[data-companion-dialog] [data-companion-reach-folders]')?.dataset.companionReachFolders === '0' && !!document.querySelector('[data-companion-dialog] [data-companion-reach-add-folder]')`, 3_000))) return 'Its projects and these folders in New companion shows no list of folders with Add folder…';
    await deps.shotBoth('companion-new-reach-folders');
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-reach-choice="projects"]').click()`);
    if (!(await waitInPage(win, `${dialogReach} === 'projects'`, 3_000))) return 'New companion’s Reach did not go back to Its projects';
    await deps.shotBoth('companion-new-where');
    // Back keeps what step 1 holds.
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-back]').click()`);
    if (!(await dialogStep(1)) || (await js(win, `document.querySelector('[data-companion-dialog] [data-companion-name]').value`)) !== name) return 'Back did not go to step 1 with its name kept';
    await clickNext();
    if (!(await dialogStep(2))) return 'Next did not go back to step 2';
    await clickNext();
    // Step 3, Look: its face and how it writes.
    if (!(await dialogStep(3)) || !(await js(win, `!!document.querySelector('[data-companion-dialog] [data-companion-voice]')`))) return 'Next did not go to step 3 (Look) with its voice';
    await clickNext();
    // Step 4, How much on its own: three presets, Ask me every time picked, and what always asks.
    if (!(await dialogStep(4))) return 'Next did not go to step 4 (How much on its own)';
    const presets = (await js(win, `[...document.querySelectorAll('[data-companion-dialog] [data-companion-preset]')].map((r) => r.dataset.companionPreset + ':' + r.getAttribute('aria-checked'))`)) as string[];
    if (presets.join() !== 'ask:true,sessions:false,automation:false') return `step 4's presets are ${presets.join()}`;
    if (!(await js(win, `document.querySelector('[data-companion-dialog] [data-companion-autonomy-limits]')?.innerText.includes('always ask')`))) return 'step 4 does not say what always asks';
    if (await js(win, `(() => { const d = document.querySelector('[data-companion-dialog] form'); return d.scrollWidth > d.clientWidth + 1; })()`)) return 'step 4 scrolls sideways';
    // A preset picked, then back to Ask: the later steps count on a card for each start.
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-preset="sessions"]').click()`);
    if (!(await waitInPage(win, `document.querySelector('[data-companion-dialog] [data-companion-preset="sessions"]').getAttribute('aria-checked') === 'true'`, 2_000))) return 'picking Start and steer sessions did not take';
    await deps.shotBoth('companion-new-how');
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-preset="ask"]').click()`);
    await deps.shot('companion-new.png');
    await clickNext();
    // Step 5, How it works for you: Check in by default with the brief's days and time; On demand hides the brief.
    // Smokey works On demand, so the steps after this one see no brief or events of its own.
    if (!(await dialogStep(5))) return 'Next did not go to step 5 (How it works for you)';
    const wizardWork = `document.querySelector('[data-companion-dialog] [data-companion-wizard-work]')?.dataset.companionWizardWork`;
    if (!(await js(win, `${wizardWork} === 'check-in' && !!document.querySelector('[data-companion-dialog] [data-companion-wizard-brief] [data-companion-wizard-brief-time]') && document.querySelector('[data-companion-dialog] [data-companion-save]')?.innerText.trim() === 'Create ${name}'`))) return 'step 5 is not Check in by default with the brief and Create <name>';
    await deps.shotBoth('companion-new-work');
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-wizard-mode="on-demand"]').click()`);
    if (!(await waitInPage(win, `${wizardWork} === 'on-demand' && !document.querySelector('[data-companion-dialog] [data-companion-wizard-brief]')`, 2_000))) return 'On demand in step 5 did not hide the brief';
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-save]').click()`);
    if (!(await waitInPage(win, `!document.querySelector('[data-companion-dialog]') && !!${row}`, 8_000))) return 'Create did not close the dialog and show the companion in the sidebar';
    const own = await until(() => lines<{ kind: string; sessionId: string; appendSystem?: string }>(deps.logs.starts).slice(beforeStarts).some((l) => l.kind === 'companion'), 5_000);
    if (!own) return 'the companion’s session did not start';
    const started = lines<{ kind: string; sessionId: string; cwd: string; appendSystem?: string }>(deps.logs.starts).slice(beforeStarts).find((l) => l.kind === 'companion')!;
    ownId = started.sessionId;
    ownFolder = started.cwd;
    if (!started.appendSystem?.includes(`You are ${name}`) || !started.appendSystem.includes('Keep pull requests small.') || !started.appendSystem.includes(project.path)) return 'the companion’s session did not get its role, instructions and projects';
    if (!started.appendSystem.includes('Your persona, from the user: A patient senior engineer who likes small steps.')) return 'the companion’s session did not get its persona';
    // Its own session sits in its row, not in the list.
    if (await js(win, `!!document.querySelector('[data-session-list] [data-session-id="${ownId}"]')`)) return 'the companion’s own session shows in the session list too';
    await js(win, `${row}.click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${ownId}"]')`, 5_000))) return 'its row did not open its session';
    // Its header names the companion with its mark, never its folder's id.
    const header = `document.querySelector('[data-current-session="${ownId}"] [data-session-meta]')`;
    const folderId = ownFolder.split(/[\\/]/).filter(Boolean).at(-1)!;
    // Its header: the title and its line (agent, state, its name), no icon; its face is on its page below.
    if (!(await waitInPage(win, `${header}?.innerText.includes(${JSON.stringify(name)})`, 5_000))) return `its session's header does not name it (${JSON.stringify(await js(win, `${header}?.innerText`))})`;
    if (await js(win, `!!document.querySelector('[data-current-session="${ownId}"] [data-session-header-icon]')`)) return 'its session header still shows an icon';
    await deps.shot('companion-header.png');
    // Its message box names the companion.
    if (!(await waitInPage(win, `(document.querySelector('[data-current-session="${ownId}"] textarea[data-composer]')?.placeholder ?? '').startsWith('Message ${name}')`, 3_000))) return `its message box says ${JSON.stringify(await js(win, `document.querySelector('[data-current-session="${ownId}"] textarea[data-composer]')?.placeholder`))}`;
    if (await js(win, `document.querySelector('[data-current-session="${ownId}"]').innerText.includes(${JSON.stringify(folderId)})`)) return 'its session shows its folder’s id';
    await deps.shot('companion-row.png');
    // Its face in the sidebar: a playful face by default, asleep while nothing runs; on its page the 96px one.
    if (!(await waitInPage(win, `${row}?.querySelector('[data-companion-avatar="face"]') && ${row}.dataset.companionFace === 'idle'`, 3_000))) return `its sidebar row has no face asleep (${String(await js(win, `${row}?.dataset.companionFace`))})`;
    // Lively (the default): the row's face plays the idle loop too, as on its page. With Reduce motion on (as on the
    // macOS and Windows runners) faces stay still, so there is no loop to see.
    const reduced = await js(win, "matchMedia('(prefers-reduced-motion: reduce)').matches");
    if (!reduced && !(await waitInPage(win, `!!${row}?.querySelector('[data-companion-avatar="face"].companion-loop-idle.companion-loop-small')`, 3_000))) return `its sidebar row's face does not breathe (${String(await js(win, `${row}?.querySelector('[data-companion-avatar]')?.className`))})`;
    if (!(await js(win, `!!document.querySelector('[data-current-session="${ownId}"] [data-companion-page-avatar] [data-avatar-size="96"]')`))) return 'its page has no 96px face';
    await deps.shotBoth('companion-faces');

    // Its agent asks to start a session in the project: a card in its session, and its face asks. With reduced motion
    // the change plays no hop; the peek shows from another session, stays away under Do not disturb, and opens it.
    await deps.reducedMotion(true);
    // The page hears the change on its own time: a blink under way when it did ends first.
    await waitInPage(win, `!document.querySelector('.companion-hop, .companion-blink, .companion-stretch, .companion-away')`, 2_000);
    await js(win, `window.__companionHops = 0; window.__companionHopWatch?.disconnect(); window.__companionHopWatch = new MutationObserver(() => { const hit = document.querySelector('.companion-hop, .companion-blink, .companion-stretch, .companion-away'); if (hit) { window.__companionHops++; window.__companionHop = hit.className + ' ' + (hit.getAttribute('data-avatar-size') ?? '') + ' reduced=' + matchMedia('(prefers-reduced-motion: reduce)').matches; } }); window.__companionHopWatch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true })`);
    deps.tool(ownId, 'start_session', { project: project.path, title: 'Fix the smoke redirect', prompt: 'Fix it and run the tests.' });
    const card = `document.querySelector('[data-current-session="${ownId}"] [data-permission-request]')`;
    if (!(await waitInPage(win, `${card}?.innerText.includes('Fix the smoke redirect')`, 8_000))) return 'start_session raised no card in the companion’s session';
    if (!(await waitInPage(win, `${row}?.dataset.companionFace === 'question' && !!${row}.querySelector('[data-avatar-badge]')`, 3_000))) return `its face does not ask with the badge (${String(await js(win, `${row}?.dataset.companionFace`))})`;
    // Around its face, the attention ring; with Reduce motion on (here) it stays, still.
    if (!(await waitInPage(win, `!!${row}?.querySelector('[data-companion-ring="needs-you"]') && !${row}.querySelector('[data-companion-ring-pulse], .companion-ring-spin')`, 3_000))) return `its face has no still needs-you ring with Reduce motion (${String(await js(win, `${row}?.querySelector('[data-companion-indicator]')?.outerHTML.slice(0, 300) ?? 'none'`))})`;
    // The section folds like the list's: folded, its heading counts the companions and marks the one that needs you,
    // and the + stays. ← and → on the heading close and open it.
    const section = `document.querySelector('[data-sidebar-companions]')`;
    const foldToggle = `${section}.querySelector('[data-companions-toggle]')`;
    if (!(await js(win, `${foldToggle}?.getAttribute('aria-expanded') === 'true'`))) return 'the Companions heading has no open fold';
    await js(win, `${foldToggle}.click()`);
    if (!(await waitInPage(win, `${foldToggle}.getAttribute('aria-expanded') === 'false' && !${row} && !!${section}.querySelector('[data-companions-mark="needs-you"]') && !!${section}.querySelector('[data-companion-new]')`, 3_000)))
      return `folded, Companions does not hide its rows and mark the one that needs you (${String(await js(win, `${section}.innerText`))})`;
    // The + hides until the pointer or focus is on the heading.
    const plusShown = `getComputedStyle(${section}.querySelector('[data-companion-new-reveal]')).opacity === '1'`;
    await js(win, `document.activeElement?.blur()`);
    if (!(await waitInPage(win, `!(${plusShown})`, 2_000))) return 'the Companions heading shows its + without hover or focus';
    await js(win, `${foldToggle}.focus()`);
    if (!(await waitInPage(win, plusShown, 2_000))) return 'the Companions heading hides its + while it has focus';
    await deps.shot('companions-folded.png');
    await js(win, `${foldToggle}.focus(); ${foldToggle}.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
    if (!(await waitInPage(win, `${foldToggle}.getAttribute('aria-expanded') === 'true' && !!${row} && !${section}.querySelector('[data-companions-summary]')`, 3_000))) return '→ on the Companions heading did not open it';
    const hopsReduced = (await js(win, `window.__companionHops`)) as number;
    await deps.reducedMotion(false);
    if (hopsReduced > 0) return `with reduced motion its face still got an animation class (${String(await js(win, 'window.__companionHop'))})`;
    await deps.home();
    const peek = `document.querySelector('[data-companion-peek="${name}"]')`;
    if (!(await waitInPage(win, `${peek}?.querySelector('[data-companion-peek-text]')?.innerText.includes('Fix the smoke redirect')`, 5_000))) return `no peek with its question from another session (${String(await js(win, `${peek}?.innerText ?? null`))})`;
    // It never covers the message box, its send button or its tray; it names the companion and the project, and shows
    // its whole body.
    await new Promise((r) => setTimeout(r, 500)); // the peek follows the box's place every 400ms: let it settle.
    const overlap = (await js(win, `(() => {
      const parts = [...${peek}.querySelectorAll('[role=status], [data-companion-peek-body]')].map((e) => e.getBoundingClientRect());
      const others = [...document.querySelectorAll('[data-composer-area], [data-composer-root], [data-composer-chips], [data-composer-root] button')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
      const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return parts.some((p) => others.some((o) => hit(p, o)));
    })()`)) as boolean;
    if (overlap) return 'the peek covers the message box or its tray';
    const peekText = (await js(win, `${peek}.querySelector('[data-companion-peek-text]').innerText`)) as string;
    if (!peekText.startsWith(`${name} wants to start a session in `)) return `the peek's question reads ${JSON.stringify(peekText)}, not as ${name}`;
    if (!(await js(win, `(() => { const body = ${peek}.querySelector('[data-companion-peek-body]').getBoundingClientRect(); const face = ${peek}.querySelector('[data-companion-avatar]').getBoundingClientRect(); return face.top >= body.top - 1 && face.bottom <= body.bottom + 1 && face.bottom <= innerHeight; })()`))) return `the peek cuts off the companion's body (${String(await js(win, `JSON.stringify([${peek}.querySelector('[data-companion-peek-body]').getBoundingClientRect(), ${peek}.querySelector('[data-companion-avatar]').getBoundingClientRect()])`))})`;
    // The whole peek shows, in a large window and in the smallest one, with the question on three lines at most.
    const inside = `(() => { const r = ${peek}?.querySelector('[role=status]')?.getBoundingClientRect(); const o = ${peek}?.getBoundingClientRect(); const t = ${peek}?.querySelector('[data-companion-peek-text]'); return !!r && !!o && o.left >= 0 && o.top >= 0 && o.right <= innerWidth && r.bottom <= innerHeight && t.clientHeight <= 3 * parseFloat(getComputedStyle(t).lineHeight) + 1; })()`;
    const [startW = 1280, startH = 820] = win.getContentSize();
    for (const [w, h] of [[900, 560], [startW, startH]] as const) {
      win.setContentSize(w, h);
      if (!(await waitInPage(win, `innerWidth === ${w} && ${inside}`, 3_000))) return `the peek runs past the window at ${w}×${h} (${String(await js(win, `JSON.stringify(${peek}?.getBoundingClientRect())`))})`;
    }
    await deps.shotBoth('companion-peek');
    // Over Settings, the session's message box stays behind the sheet: the peek takes the window's bottom right corner,
    // never a spot above that hidden box, over the settings' content.
    await js(win, "document.querySelector('[data-open-settings]').click()");
    if (!(await waitInPage(win, "!!document.querySelector('[data-settings]')", 3_000))) return 'Settings did not open over the session';
    const cornered = `(() => { const o = ${peek}?.getBoundingClientRect(); return !!o && Math.abs(innerHeight - 8 - o.bottom) <= 1 && Math.abs(innerWidth - o.right - 24) <= 1; })()`;
    if (!(await waitInPage(win, cornered, 3_000))) return `over Settings the peek is not in the window's corner (${String(await js(win, `JSON.stringify(${peek}?.getBoundingClientRect())`))}, ${String(await js(win, 'innerWidth + "×" + innerHeight'))})`;
    await deps.shotBoth('companion-peek-settings');
    await js(win, "document.querySelector('[data-close-settings]').click()");
    if (!(await waitInPage(win, "!document.querySelector('[data-settings]')", 3_000))) return 'Settings did not close';
    deps.setPrefs({ notificationsPausedUntil: Date.now() + 10 * 60_000 });
    if (!(await waitInPage(win, `!${peek}`, 3_000))) {
      deps.setPrefs({ notificationsPausedUntil: null });
      return 'the peek stayed under Do not disturb';
    }
    deps.setPrefs({ notificationsPausedUntil: null });
    if (!(await waitInPage(win, `!!${peek}`, 3_000))) return 'the peek did not come back after Do not disturb';
    await js(win, `${peek}.querySelector('[data-companion-peek-open]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${ownId}"]') && !${peek}`, 5_000))) return 'Show the question did not open its session';
    await js(win, `window.__companionHops = 0`);
    // The card is in the conversation now (#424), drawn once the chat has loaded.
    if (!(await waitInPage(win, `!!${card}?.querySelector('[data-permission-allow]')`, 5_000))) return 'its question did not show as a card in its chat';
    await js(win, `${card}.querySelector('[data-permission-allow]').click()`);
    const answered = await until(() => lines<{ sessionId: string; tool: string; result: { text: string } }>(deps.logs.tools).slice(beforeTools).some((a) => a.sessionId === ownId && a.tool === 'start_session'), 8_000);
    if (!answered) return 'start_session did not answer after Allow';
    const answer = lines<{ sessionId: string; tool: string; result: { text: string; error?: boolean } }>(deps.logs.tools).slice(beforeTools).find((a) => a.sessionId === ownId && a.tool === 'start_session')!.result;
    workerId = /as session (\S+),/.exec(answer.text)?.[1] ?? '';
    if (answer.error || !workerId) return `start_session said: ${answer.text}`;
    if (!(await waitInPage(win, `!!document.querySelector('[data-session-list] [data-session-id="${workerId}"]')`, 5_000))) return 'the started session did not show in the list';
    // Its row shows the companion's head, and its menu opens the companion. Once indexed it has Mark as read and
    // unread too, as any session (`runCompanionAttention`).
    const workerRow = `document.querySelector('[data-session-list] [data-session-id="${workerId}"]')`;
    if (!(await waitInPage(win, `!!${workerRow}.querySelector('[data-row-companion]')`, 5_000))) return 'the started session’s row does not show its companion';
    await js(win, `(() => { const r = ${workerRow}.getBoundingClientRect(); ${workerRow}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 40, clientY: r.top + 20 })); })()`);
    if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-open-companion]')`, 3_000))) return 'the started session’s menu has no Open <companion>';
    await js(win, `document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    if (!(await waitInPage(win, `!document.querySelector('[role=menu]')`, 2_000))) return 'the session menu did not close on Escape';
    await js(win, `document.querySelector('[data-session-list] [data-session-id="${workerId}"]').click()`);
    const bar = `document.querySelector('[data-current-session="${workerId}"] [data-started-by-companion="${name}"]')`;
    if (!(await waitInPage(win, `!!${bar}`, 5_000))) return 'the started session does not say Started by the companion';
    if (!(await waitInPage(win, `${row}?.innerText.includes('1 working')`, 5_000))) return `the companion’s row did not count its working session (${String(await js(win, `${row}?.innerText`))})`;
    if (!(await waitInPage(win, `!!${row}?.querySelector('[data-companion-ring="working"]')`, 5_000))) return `its face has no working ring (${String(await js(win, `${row}?.querySelector('[data-companion-indicator]')?.dataset.companionIndicator ?? 'none'`))})`;
    await deps.shot('companion-started-by.png');
    // `@` at the start of another session's box offers the companion; picking it puts its name there. Nothing is sent:
    // the session is a stand-in, and a slip would send the text to an agent (the address itself is unit tested).
    const box = `[data-current-session="${workerId}"] textarea[data-composer]`;
    await js(win, `document.querySelector('${box}').focus()`);
    await setFieldValue(win, box, '@Smo');
    const option = `document.querySelector('[data-companion-option="${name}"]')`;
    if (!(await waitInPage(win, `!!${option}`, 5_000))) return 'the @ list did not offer the companion';
    await js(win, `${option}.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))`);
    if (!(await waitInPage(win, `document.querySelector('${box}').value === '@${name} '`, 3_000))) return `picking the companion put ${JSON.stringify(await js(win, `document.querySelector('${box}').value`))} in the box`;
    // Sent, it goes to the companion's stand-in, not this session's: your question shows here at once, and the
    // companion's answer comes back under it, in its box, when its turn ends.
    const sendsToWorker = () => lines<{ kind: string; sessionId: string }>(deps.logs.starts).filter((l) => l.kind === 'send' && l.sessionId === workerId).length;
    const workerSends = sendsToWorker();
    const ownSends = lines<{ kind: string; sessionId: string }>(deps.logs.starts).filter((l) => l.kind === 'send' && l.sessionId === ownId).length;
    await setFieldValue(win, box, `@${name} Is the smoke build green?`);
    await js(win, `document.querySelector('[data-current-session="${workerId}"] [data-composer-submit]').click()`);
    const asked = `document.querySelector('[data-current-session="${workerId}"] [data-companion-ask]')`;
    if (!(await waitInPage(win, `!!${asked} && ${asked}.innerText.includes('Is the smoke build green?')`, 5_000))) return 'your @ question did not show in the session';
    if (!(await until(() => lines<{ kind: string; sessionId: string; text?: string }>(deps.logs.starts).filter((l) => l.kind === 'send' && l.sessionId === ownId).length > ownSends, 5_000))) return 'the @ question did not reach the companion';
    const reply = `document.querySelector('[data-current-session="${workerId}"] [data-companion-reply]')`;
    if (!(await waitInPage(win, `${reply}?.getAttribute('data-companion-reply') === 'working' && ${reply}.innerText.includes('is on it')`, 5_000))) return `no "is on it" under the question (${String(await js(win, `${reply}?.innerText ?? 'no box'`))})`;
    await deps.endTurn(ownId, 'Yes, **all green**.');
    const answeredBox = `${reply}?.getAttribute('data-companion-reply') === 'answered' && ${reply}.innerText.includes('all green')`;
    if (!(await waitInPage(win, answeredBox, 5_000))) return `the companion's answer did not come back in its box (${String(await js(win, `${reply}?.innerText ?? 'no box'`))})`;
    if (!(await js(win, `!!${reply}.querySelector('[data-companion-avatar][data-avatar-size="24"]') && getComputedStyle(${reply}).getPropertyValue('--companion').trim() !== ''`))) return 'its box has no 24px face or no --companion colour';
    if (sendsToWorker() !== workerSends) return "the @ question went to the session's own agent too";
    await deps.shotBoth('companion-ask');
    await js(win, `${bar}.querySelector('[data-started-by-companion-open]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${ownId}"]')`, 5_000))) return 'Open in "Started by" did not open the companion';

    // Its Activity, above its chat: the session it started, working.
    const activity = `document.querySelector('[data-current-session="${ownId}"] [data-companion-activity="${name}"]')`;
    if (!(await waitInPage(win, `!!${activity}?.querySelector('[data-companion-activity-row="${workerId}"][data-activity-state="working"]') && ${activity}.querySelector('[data-companion-activity-line]').innerText.includes('1 working')`, 5_000))) {
      return `its Activity did not show the session it started as working (${String(await js(win, `${activity}?.innerText ?? 'no activity'`))})`;
    }
    // Look now: a stand-in look leaves two suggestions; Never puts one away for good, Start sends the other to it.
    await js(win, `${activity}.querySelector('[data-companion-look-now]').click()`);
    if (!(await waitInPage(win, `${activity}.querySelectorAll('[data-companion-suggestion]').length === 2 && ${activity}.querySelector('[data-companion-look-line]').innerText.includes('1K tokens')`, 8_000))) {
      return `Look now left no two suggestions with the look's tokens (${String(await js(win, `${activity}?.querySelector('[data-companion-suggestions]')?.innerText ?? 'none'`))})`;
    }
    await deps.shot('companion-activity.png');
    await js(win, `${activity}.querySelector('[data-companion-suggestion] [data-companion-suggestion-never]').click()`);
    if (!(await waitInPage(win, `${activity}.querySelectorAll('[data-companion-suggestion]').length === 1`, 5_000))) return 'Never did not put the suggestion away';
    const sendsBefore = lines<{ kind: string; sessionId: string }>(deps.logs.starts).filter((l) => l.kind === 'send' && l.sessionId === ownId).length;
    await js(win, `${activity}.querySelector('[data-companion-suggestion] [data-companion-suggestion-start]').click()`);
    const startedIt = await until(() => lines<{ kind: string; sessionId: string; text?: string }>(deps.logs.starts).filter((l) => l.kind === 'send' && l.sessionId === ownId).length > sendsBefore, 5_000);
    if (!startedIt || !lines<{ kind: string; sessionId: string; text?: string }>(deps.logs.starts).filter((l) => l.kind === 'send' && l.sessionId === ownId).at(-1)!.text?.includes('Start this, which you suggested')) return 'Start did not send the suggestion to the companion';
    if (!(await waitInPage(win, `${activity}.querySelectorAll('[data-companion-suggestion]').length === 0`, 5_000))) return 'the started suggestion stayed';

    // start_orchestrator: a card by default (its rule is Ask), then an orchestrator in the project.
    deps.tool(ownId, 'start_orchestrator', { project: project.path, goal: 'Fix the three smoke bugs' });
    const orchestratorCard = `document.querySelector('[data-current-session="${ownId}"] [data-approval-card="run"]')`;
    if (!(await waitInPage(win, `!!${orchestratorCard}`, 8_000))) return 'start_orchestrator raised no card';
    await js(win, `${orchestratorCard}.querySelector('[data-permission-allow]').click()`);
    const orchestrated = await until(() => lines<{ sessionId: string; tool: string; result: { text: string } }>(deps.logs.tools).slice(beforeTools).some((a) => a.sessionId === ownId && a.tool === 'start_orchestrator'), 8_000);
    if (!orchestrated) return 'start_orchestrator did not answer after Allow';
    const orchestratorText = lines<{ sessionId: string; tool: string; result: { text: string } }>(deps.logs.tools).slice(beforeTools).find((a) => a.sessionId === ownId && a.tool === 'start_orchestrator')!.result.text;
    orchestratorId = /as session (\S+)\./.exec(orchestratorText)?.[1] ?? '';
    if (!orchestratorId) return `start_orchestrator said: ${orchestratorText}`;
    if (!(await waitInPage(win, `!!${activity}?.querySelector('[data-companion-activity-row="${orchestratorId}"]')`, 5_000))) return 'the orchestrator did not show in its Activity';
    const filtered = await activityFilterAndWidth(win, deps, activity, ownId, workerId, project.path);
    if (filtered) return filtered;

    // Settings › Companions from Edit…: a rule that allows starting sessions, then a start goes without a card.
    await js(win, `${row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
    if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-companion-edit]')`, 2_000))) return 'its row has no Edit… in its menu';
    await js(win, `document.querySelector('[role=menu] [data-companion-edit]').click()`);
    const settingsCard = `document.querySelector('[data-settings-page="companions"] [data-companion-settings]')`;
    if (!(await waitInPage(win, `!!${settingsCard}`, 5_000))) return 'Edit… did not open Settings › Companions';
    if (!(await js(win, `${settingsCard}.querySelector('[data-companion-work]')?.dataset.companionWork === 'on-demand' && ${settingsCard}.querySelector('[data-companion-work-details]')?.dataset.companionWorkDetails === 'off'`))) return 'a new companion does not work On demand, with what is below greyed out, in Settings';
    // Look: Plain initial and back, its header avatar following.
    await js(win, `${settingsCard}.querySelector('[data-companion-look-segments] [data-companion-appearance="initial"]').click()`);
    if (!(await waitInPage(win, `!!${settingsCard}.querySelector('[data-companion-avatar="initial"]') && !${settingsCard}.querySelector('[data-companion-body]')`, 3_000))) return 'Plain initial did not show the initial or still offers a body';
    await js(win, `${settingsCard}.querySelector('[data-companion-look-segments] [data-companion-appearance="face"]').click()`);
    if (!(await waitInPage(win, `!!${settingsCard}.querySelector('[data-companion-avatar="face"]') && !!${settingsCard}.querySelector('[data-companion-body]')`, 3_000))) return 'Playful face did not come back with its body';
    // No rules yet: the hint near the top, and Ask me every time picked over the Rules.
    if (!(await waitInPage(win, `!!${settingsCard}.querySelector('[data-companion-rules-hint]') && ${settingsCard}.querySelector('[data-companion-autonomy]')?.dataset.companionAutonomy === 'ask' && !${settingsCard}.querySelector('[data-companion-autonomy][aria-busy]')`, 3_000))) return 'a companion with no rules shows no hint, or its preset is not Ask me every time';
    await deps.shotBoth('companion-settings-hint');
    // + Add rule opens the form under the exceptions; its defaults are Allow · Start sessions in all projects.
    await js(win, `${settingsCard}.querySelector('[data-companion-rule-new-open]').click()`);
    if (!(await waitInPage(win, `!!${settingsCard}.querySelector('[data-companion-rule-add]')`, 3_000))) return '+ Add rule did not open its form';
    await js(win, `${settingsCard}.querySelector('[data-companion-rule-add]').click()`);
    if (!(await waitInPage(win, `!!${settingsCard}.querySelector('[data-companion-rule="start_session:all"]') && ${settingsCard}.querySelector('[data-companion-rule-exceptions]')?.dataset.companionRuleExceptions === '1'`, 3_000))) return 'Add rule did not add Allow · Start sessions in all projects as the one rule that differs from the preset';
    // One Allow is no preset: Ask me every time stays picked, the rule shows as an exception, and the hint goes.
    if (!(await waitInPage(win, `${settingsCard}.querySelector('[data-companion-autonomy]')?.dataset.companionAutonomy === 'ask' && !!${settingsCard}.querySelector('[data-companion-autonomy-custom]') && !${settingsCard}.querySelector('[data-companion-rules-hint]')`, 3_000))) return 'one Allow rule did not show as an exception to Ask me every time, or the hint stayed';
    const startsBefore = lines<{ sessionId: string; tool: string }>(deps.logs.tools).slice(beforeTools).filter((a) => a.sessionId === ownId && a.tool === 'start_session').length;
    // Its other jobs work while this one starts, so it gets a lane of its own (a finished job gives its lane back).
    for (const id of [workerId, orchestratorId]) deps.host(id, project.path, 'running');
    deps.tool(ownId, 'start_session', { project: project.path, title: 'Allowed by a rule', prompt: 'Go.' });
    const allowedStart = await until(() => lines<{ sessionId: string; tool: string }>(deps.logs.tools).slice(beforeTools).filter((a) => a.sessionId === ownId && a.tool === 'start_session').length > startsBefore, 8_000);
    if (!allowedStart) return 'start_session did not go through without a card under its Allow rule';
    const second = lines<{ sessionId: string; tool: string; result: { text: string } }>(deps.logs.tools).slice(beforeTools).filter((a) => a.sessionId === ownId && a.tool === 'start_session')[startsBefore]!.result.text;
    allowedId = /as session (\S+),/.exec(second)?.[1] ?? '';
    for (const id of [workerId, orchestratorId]) deps.host(id, project.path, 'idle');
    if (!second.startsWith('The user allowed it. Started')) return `start_session under the rule said: ${second}`;
    if (!(await waitInPage(win, `${settingsCard}.querySelector('[data-companion-rule="start_session:all"] [data-companion-rule-applied]')?.innerText.startsWith('Applied')`, 3_000))) return 'the rule does not say when it applied';
    if (!(await js(win, `!!${settingsCard}.querySelector('[data-companion-avatar][data-avatar-size="64"]')`))) return 'Settings › Companions has no 64px face';
    if (await js(win, `[...${settingsCard}.querySelectorAll('[role=combobox]')].some((b) => !b.classList.contains('field'))`)) return 'a select in Settings › Companions has no field box';
    await deps.shotBoth('companion-settings');
    // Show on the rail: its face under Sessions on the rail; its menu there unpins it.
    await js(win, `${settingsCard}.querySelector('[data-companion-settings-rail-switch]').click()`);
    const onRail = `document.querySelector('[data-nav-rail] [data-nav-companion="${name}"]')`;
    if (!(await waitInPage(win, `!!${onRail}?.querySelector('[data-companion-avatar][data-avatar-size="32"]') && ${onRail}.getAttribute('aria-label').startsWith('${name}, ') && ${settingsCard}.querySelector('[data-companion-settings-rail-switch]')?.dataset.companionSettingsRailSwitch === 'on'`, 3_000))) return 'Show on the rail did not pin its face to the rail';
    // On the rail its ring is the row's, and its label and tooltip say its state ("Smokey, working, 1 session running").
    const railState = (await js(win, `[${onRail}.querySelector('[data-companion-indicator]')?.dataset.companionIndicator, ${row}?.querySelector('[data-companion-indicator]')?.dataset.companionIndicator, ${onRail}.getAttribute('aria-label'), ${onRail}.dataset.tooltip]`)) as [string, string, string, string];
    if (!railState[0] || railState[0] !== railState[1] || railState[2].replace(/, /g, ' · ') !== railState[3]) return `its face on the rail does not say its state as its row does (${JSON.stringify(railState)})`;
    // Its face on the rail plays its state's loop, as in the sidebar (not with Reduce motion on, as on the runners).
    if (!reduced && !(await waitInPage(win, `!!${onRail}?.querySelector('[data-companion-avatar].companion-loop.companion-loop-small')`, 3_000))) return `its face on the rail does not move with its state (${String(await js(win, `${onRail}?.querySelector('[data-companion-avatar]')?.className`))})`;
    // It starts right under Sessions; ⌥↑ moves it above Sessions, as any item.
    const railOrder = `[...document.querySelectorAll('[data-nav-rail] [data-nav-item], [data-nav-rail] [data-nav-companion-slot]')].map((b) => b.dataset.navItem ?? 'companion')`;
    const sessionsAt = `${railOrder}.indexOf('sessions')`;
    if (!(await js(win, `${railOrder}[${sessionsAt} + 1] === 'companion'`))) return `its face is not under Sessions on the rail: ${String(await js(win, `JSON.stringify(${railOrder})`))}`;
    await js(win, `${onRail}.focus(); ${onRail}.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', altKey: true, bubbles: true }))`);
    if (!(await waitInPage(win, `${railOrder}[${sessionsAt} - 1] === 'companion'`, 3_000))) return `⌥↑ did not move its face above Sessions: ${String(await js(win, `JSON.stringify(${railOrder})`))}`;
    // Its chat open with the panel on the sessions list: only its face is selected on the rail, not Sessions too.
    const sessionsItem = `document.querySelector('[data-nav-rail] [data-nav-item="sessions"]')`;
    // Home puts the panel on the sessions list; Sessions opens the panel if it is closed. Then Sessions is the selected one.
    await js(win, `document.querySelector('[data-nav-rail] [data-go-home]').click()`);
    if (await waitInPage(win, `document.querySelector('[data-sidebar]')?.dataset.sidebarState !== 'open'`, 1_000)) await js(win, `${sessionsItem}.click()`);
    if (!(await waitInPage(win, `${sessionsItem}?.dataset.selected === 'true'`, 3_000))) return `Sessions is not selected with the panel on the sessions list (panel ${String(await js(win, `document.querySelector('[data-sidebar]')?.dataset.sidebarState`))})`;
    await js(win, `${onRail}.click()`);
    if (!(await waitInPage(win, `${onRail}?.dataset.selected === 'true' && !!document.querySelector('[data-current-session="${ownId}"]')`, 5_000))) return 'a click on its face did not open its chat and select the face';
    if (await js(win, `${sessionsItem}.dataset.selected === 'true' || document.querySelectorAll('[data-nav-rail] [data-nav-current]').length !== 1`)) return 'Sessions is selected on the rail too while the companion’s chat is open';
    await deps.shot('companion-rail-selected');
    const inView = await companionViewChecks(win, deps, { name, ownId, project: project.path, beforeTools, ids: viewIds, onRail });
    if (inView) return inView;
    // Back to Settings › Companions, through its row's Edit…, for the rest of the step.
    await js(win, `${row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
    if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-companion-edit]')`, 2_000))) return 'its row has no Edit… after its chat opened from the rail';
    await js(win, `document.querySelector('[role=menu] [data-companion-edit]').click()`);
    if (!(await waitInPage(win, `!!${settingsCard} && !!${onRail}`, 5_000))) return 'Edit… did not open Settings › Companions again';
    await js(win, `${onRail}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 160 }))`);
    if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-nav-companion-unpin]')`, 2_000))) return 'its face on the rail has no Unpin from rail';
    await js(win, `document.querySelector('[role=menu] [data-nav-companion-unpin]').click()`);
    if (!(await waitInPage(win, `!${onRail} && ${settingsCard}.querySelector('[data-companion-settings-rail-switch]')?.dataset.companionSettingsRailSwitch === 'off'`, 3_000))) return 'Unpin from rail did not take its face off the rail';
    // Deleting automation always asks: picking it leaves Block as the rule to set, with no Allow.
    await js(win, `${settingsCard}.querySelector('[data-companion-rule-new-open]').click()`);
    if (!(await waitInPage(win, `!!${settingsCard}.querySelector('[data-companion-rule-tool]')`, 3_000))) return '+ Add rule did not open its form again';
    await js(win, `${settingsCard}.querySelector('[data-companion-rule-tool]').click()`);
    if (!(await waitInPage(win, `[...document.querySelectorAll('[role=listbox] [role=option]')].some((o) => o.innerText.startsWith('Delete automation'))`, 3_000))) return 'the rule’s tool list has no Delete automation';
    await js(win, `[...document.querySelectorAll('[role=listbox] [role=option]')].find((o) => o.innerText.startsWith('Delete automation')).click()`);
    if (!(await waitInPage(win, `${settingsCard}.querySelector('[data-companion-rule-new-choice]')?.dataset.companionRuleNewChoice === 'block'`, 3_000))) return 'picking Delete automation did not set the rule to Block';
    await js(win, `${settingsCard}.querySelector('[data-companion-rule-new-choice]').click()`);
    if (!(await waitInPage(win, `document.querySelectorAll('[role=listbox] [role=option]').length === 2`, 3_000))) return 'the choices for Delete automation are not Ask and Block only';
    if (await js(win, `[...document.querySelectorAll('[role=listbox] [role=option]')].some((o) => o.innerText.trim() === 'Allow')`)) return 'Delete automation offers Allow';
    await js(win, `document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await waitInPage(win, `!document.querySelector('[role=listbox]')`, 2_000);
    // How much on its own: Start and steer sessions sets its three Allows (shell commands too); Also run automation never allows what always asks.
    const ruleKeys = `[...${settingsCard}.querySelectorAll('[data-companion-rule]')].map((r) => r.dataset.companionRule).sort().join()`;
    const presetAllows = `[...${settingsCard}.querySelectorAll('[data-companion-rule-preset]')].filter((r) => r.innerText.includes('Allow')).map((r) => r.dataset.companionRulePreset).sort().join()`;
    await js(win, `${settingsCard}.querySelector('[data-companion-settings-preset="sessions"]').click()`);
    if (!(await waitInPage(win, `${ruleKeys} === '' && ${settingsCard}.querySelector('[data-companion-autonomy]')?.dataset.companionAutonomy === 'sessions' && !${settingsCard}.querySelector('[data-companion-autonomy][aria-busy]')`, 5_000))) return `Start and steer sessions left the rules that differ ${String(await js(win, ruleKeys))}`;
    // ▸ n rules come from the preset: its three Allows, read-only, each with Change.
    await js(win, `${settingsCard}.querySelector('[data-companion-rule-preset-toggle]').click()`);
    if (!(await waitInPage(win, `${presetAllows} === 'message_session,run_commands,start_session'`, 3_000))) return `the rules from Start and steer sessions are ${String(await js(win, presetAllows))}`;
    await deps.shotBoth('companion-settings-presets');
    await js(win, `${settingsCard}.querySelector('[data-companion-settings-preset="automation"]').click()`);
    if (!(await waitInPage(win, `${settingsCard}.querySelector('[data-companion-autonomy]')?.dataset.companionAutonomy === 'automation' && !${settingsCard}.querySelector('[data-companion-autonomy][aria-busy]')`, 5_000))) return 'Also run automation did not take';
    if (!(await waitInPage(win, `${ruleKeys} === '' && !${presetAllows}.includes('delete') && !${presetAllows}.includes('clean_worktrees') && ${presetAllows}.includes('run_pipeline')`, 3_000))) return 'Also run automation allowed deleting or cleaning up worktrees, or left a rule that differs';
    await js(win, `${settingsCard}.querySelector('[data-companion-settings-preset="ask"]').click()`);
    if (!(await waitInPage(win, `${ruleKeys} === '' && ${settingsCard}.querySelector('[data-companion-autonomy]')?.dataset.companionAutonomy === 'ask' && !${settingsCard}.querySelector('[data-companion-autonomy][aria-busy]')`, 5_000))) return 'Ask me every time did not remove the rules';
    // The hint is back with no rules; Dismiss puts it away.
    if (!(await waitInPage(win, `!!${settingsCard}.querySelector('[data-companion-rules-hint]')`, 3_000))) return 'the hint did not come back with no rules';
    await js(win, `${settingsCard}.querySelector('[data-companion-rules-hint] [aria-label="Dismiss"]').click()`);
    if (!(await waitInPage(win, `!${settingsCard}.querySelector('[data-companion-rules-hint]')`, 3_000))) return 'Dismiss did not put the hint away';
    // Reach: Its projects by default; Anywhere warns before Save and shows its badge after, then back to Its projects
    // (the same role text as before, so its chat does not restart for the steps after this one).
    // The choices are off while a change is saved, a moment longer than the new reach takes to show: a click then does nothing.
    const reachSaved = () => waitInPage(win, `!${settingsCard}.querySelector('[data-companion-settings-reach-choice="projects"]')?.disabled && !document.querySelector('[data-companion-reach-confirm]')`, 5_000);
    const reachOf = `${settingsCard}.querySelector('[data-companion-settings-reach]')?.dataset.companionSettingsReach`;
    if (!(await js(win, `${reachOf} === 'projects' && !${settingsCard}.querySelector('[data-companion-settings-reach-badge]')`))) return 'a new companion’s reach is not Its projects';
    // Reach applies at once, above Rules; Anywhere asks first in a dialog. No unsaved bar for it.
    if (!(await js(win, `(() => { const sections = [...${settingsCard}.querySelectorAll('[data-companion-section], [data-companion-look], [data-companion-rules]')]; const reach = sections.findIndex((e) => e.dataset.companionSection === 'reach'); const rules = sections.findIndex((e) => e.hasAttribute('data-companion-rules')); return reach !== -1 && reach < rules; })()`))) return 'Reach is not its own section above Rules';
    await js(win, `${settingsCard}.querySelector('[data-companion-settings-reach-choice="anywhere"]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-reach-confirm]')`, 3_000))) return 'Anywhere on this computer did not ask first';
    await deps.shotBoth('companion-settings-reach-confirm');
    await js(win, `document.querySelector('[data-companion-reach-confirm] [data-confirm]').click()`);
    if (!(await waitInPage(win, `${reachOf} === 'anywhere' && !!${settingsCard}.querySelector('[data-companion-settings-reach-warning]') && !!${settingsCard}.querySelector('[data-companion-settings-reach-badge]') && ${settingsCard}.querySelector('[data-companion-rules] p')?.innerText.includes('Its reach is Anywhere') && !${settingsCard}.querySelector('[data-companion-settings-unsaved]')`, 5_000))) return 'Reach anywhere did not apply at once with its warning, badge and Rules text';
    if (!(await reachSaved())) return 'the Reach choices stayed off after a change';
    await js(win, `${settingsCard}.querySelector('[data-companion-settings-reach-choice="projects"]').click()`);
    if (!(await waitInPage(win, `${reachOf} === 'projects' && !${settingsCard}.querySelector('[data-companion-settings-reach-badge]') && !${settingsCard}.querySelector('[data-companion-settings-reach-warning]')`, 5_000))) return 'back to Its projects, the Anywhere badge or warning stayed';
    // A General change shows the unsaved bar with Save, in view at the bottom; Discard puts it back.
    if (await js(win, `!!${settingsCard}.querySelector('[data-companion-settings-unsaved]')`)) return 'the unsaved bar shows with nothing changed';
    await js(win, `${settingsCard}.querySelector('[data-companion-settings-edit-instructions]')?.click()`);
    if (!(await waitInPage(win, `!!${settingsCard}.querySelector('[data-companion-settings-instructions]')`, 3_000))) return 'Edit instructions did not open its field';
    await setFieldValue(win, `[data-companion-settings="${String(await js(win, `${settingsCard}.dataset.companionSettings`))}"] [data-companion-settings-instructions]`, 'Keep pull requests small. Changed.');
    const unsavedBar = `${settingsCard}.querySelector('[data-companion-settings-unsaved]')`;
    if (!(await waitInPage(win, `!!${unsavedBar}?.querySelector('[data-companion-settings-save]:not([disabled])') && (() => { const r = ${unsavedBar}.getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0; })()`, 3_000))) return 'a changed field shows no unsaved bar with Save in view';
    await deps.shotBoth('companion-settings-unsaved');
    await js(win, `${unsavedBar}.querySelector('[data-companion-settings-discard]').click()`);
    if (!(await waitInPage(win, `!${unsavedBar} && ${settingsCard}.querySelector('[data-companion-settings-instructions]').value === 'Keep pull requests small.'`, 3_000))) return 'Discard did not put the field back and hide the bar';
    await js(win, `document.querySelector('[data-close-settings]')?.click()`);
    await waitInPage(win, `!document.querySelector('[data-settings]')`, 3_000);

    // Always allow a folder: its chat's card for a call outside its projects offers the folder (the engine's stand-in
    // card), and the click adds it to its folders, its reach becoming Its projects and these folders. Then back to Its
    // projects with no folders, so the role text is as before for the steps after this one.
    await js(win, `${row}.click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${ownId}"]')`, 5_000))) return 'its row did not open its chat again';
    deps.host(ownId, ownFolder, 'needs-you');
    const folderButton = `document.querySelector('[data-current-session="${ownId}"] [data-permission-always-folder]')`;
    if (!(await waitInPage(win, `!!${folderButton}`, 5_000))) return 'a call outside its projects shows no Always allow folder on its card';
    const offered = (await js(win, `${folderButton}.dataset.permissionAlwaysFolder`)) as string;
    if (!(await js(win, `${folderButton}.innerText.startsWith('Always allow ')`))) return `the folder button says ${JSON.stringify(await js(win, `${folderButton}.innerText`))}`;
    await deps.shotBoth('companion-always-folder');
    await js(win, `${folderButton}.click()`);
    if (!(await waitInPage(win, `!${folderButton}`, 5_000))) return 'Always allow the folder did not answer its card';
    // Its stand-in card is answered; the stand-in idles, as its chat would after the call.
    deps.host(ownId, ownFolder, 'idle');
    await js(win, `${row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
    if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-companion-edit]')`, 2_000))) return 'its row has no Edit… in its menu, after Always allow';
    await js(win, `document.querySelector('[role=menu] [data-companion-edit]').click()`);
    if (!(await waitInPage(win, `${reachOf} === 'folders' && !!${settingsCard}.querySelector('[data-companion-settings-reach-folder="' + CSS.escape(${JSON.stringify(offered)}) + '"]')`, 5_000))) return `Always allow did not add ${offered} with the reach Its projects and these folders (${String(await js(win, `${reachOf}`))})`;
    await js(win, `${settingsCard}.querySelector('[data-companion-settings-reach]').scrollIntoView({ block: 'center' })`);
    await deps.shotBoth('companion-settings-folders');
    await js(win, `${settingsCard}.querySelector('[data-companion-settings-reach-folder] button').click()`);
    if (!(await waitInPage(win, `${reachOf} === 'folders' && !${settingsCard}.querySelector('[data-companion-settings-reach-folder]') && !${settingsCard}.querySelector('[data-companion-settings-reach-add-folder]').disabled`, 5_000))) return 'removing its folder did not apply';
    if (!(await reachSaved())) return 'the Reach choices stayed off after a change';
    await js(win, `${settingsCard}.querySelector('[data-companion-settings-reach-choice="projects"]').click()`);
    if (!(await waitInPage(win, `${reachOf} === 'projects'`, 5_000))) return 'going back to Its projects did not apply';
    await js(win, `document.querySelector('[data-close-settings]')?.click()`);
    await waitInPage(win, `!document.querySelector('[data-settings]')`, 3_000);

    // Replies (#424, board 10): two session updates arrive, a reply quotes the first, a quote jumps back, To the session
    // goes to the second session only, and the chips filter the chat to one job.
    const replies = await runCompanionReplies(win, deps, { name, row, ownId, ownFolder, projectPath: project.path, first: workerId, second: allowedId, third: orchestratorId });
    if (!replies.startsWith('ok')) return replies;

    handed = { project, name, row, beforeStarts, ownId, ownFolder, workerId, orchestratorId, allowedId, viewIds, vibeId: '', vibeFolder: '' };
    pendingCompanion = handed;
    return `ok: the sidebar card opened New companion; its chat's header named it without an icon and its box said Message Smokey; its face slept, asked with the badge (no animation with reduced motion), peeked from another session, hid under Do not disturb and opened its question; Look went to Plain initial and back; the project picker searched and picked; New companion's five steps (Name, Projects with its Reach and warning, Look, How much on its own, How it works for you with Check in and the brief by default) created Smokey with its role and persona, Back kept its name and step 4 offered three presets; its row opened its session; start_session asked on a card and started a session that says Started by Smokey, counted on its row; @ in that session offered Smokey, and @Smokey there showed the question, "is on it", then its answer in its 24px box in its colour, with no prompt to that session's agent; Open led back; its Activity showed it working; Look now left two suggestions, Never and Start answered them; start_orchestrator asked and started one; Show on the rail pinned its face under the rail's Companions item and its menu there unpinned it; Settings showed the no-rules hint and Ask me every time, an added Allow rule showed Custom, the next start had no card, and the rule said when it applied; the presets set and removed their rules, never Allow on what always asks, and Dismiss put the hint away; Reach Anywhere warned, showed its badge once saved, and went back to Its projects; Delete automation offered no Allow; ${replies.slice(4)}`;
  } finally {
    if (!handed) await closeCompanionRun(win, deps, { project, name, row, beforeStarts, ownId, ownFolder, workerId, orchestratorId, allowedId, viewIds, vibeId, vibeFolder });
  }
}

/** What the first companions step leaves for the second: the companion, its project, and the sessions it started. */
interface CompanionRun {
  project: { path: string; remove(): void };
  name: string;
  row: string;
  beforeStarts: number;
  ownId: string;
  ownFolder: string;
  workerId: string;
  orchestratorId: string;
  allowedId: string;
  viewIds: string[];
  vibeId: string;
  vibeFolder: string;
}

/** The companion `runCompanionsStep` left for `runCompanionsWorkStep`, until that step (or `finishCompanionsSteps`) closes it. */
let pendingCompanion: CompanionRun | null = null;

/** Closes what a companions step started: the stand-ins, a dialog a failure left open, and its project. */
async function closeCompanionRun(win: BrowserWindow, deps: CompanionsSmoke, run: CompanionRun): Promise<void> {
  for (const id of [run.workerId, run.orchestratorId, run.allowedId, ...run.viewIds].filter(Boolean)) deps.host(id, run.project.path, 'closed');
  if (run.ownId) deps.host(run.ownId, run.ownFolder, 'closed');
  if (run.vibeId) deps.host(run.vibeId, run.vibeFolder, 'closed');
  // A dialog left open by a failure: its Cancel.
  await js(win, `[...document.querySelectorAll('[data-companion-dialog] button, [data-companion-delete-confirm] button')].find((b) => b.innerText.trim() === 'Cancel')?.click()`).catch(() => {});
  run.project.remove();
  await deps.home();
}

/** Closes the companion the first step left when the second did not run (`--only` picked the first alone). */
export async function finishCompanionsSteps(win: BrowserWindow, deps: CompanionsSmoke): Promise<void> {
  const run = pendingCompanion;
  pendingCompanion = null;
  if (run) await closeCompanionRun(win, deps, run);
}

/**
 * The companion `runCompanionsStep` made, second part: a finished job in Waiting for you, its links and Quick start,
 * how it works for you (sources, duties, the brief, events), Delete… from its row's menu, and a companion on Vibe.
 * Needs the first step's companion: run both with `--only "companions:"`.
 */
export async function runCompanionsWorkStep(win: BrowserWindow, deps: CompanionsSmoke): Promise<string> {
  const run = pendingCompanion;
  pendingCompanion = null;
  if (!run) return 'failed: needs the companion of the step before it (run both with --only "companions:")';
  const { project, name, row, beforeStarts, ownId, ownFolder, workerId } = run;
  try {
    // A finished job waits in Waiting for you with its companion's face, Mark as read and unread work on it, its
    // companion's reply shows on the companion's row, and the session's question is named there.
    const quiet = await runCompanionAttention(win, deps, { name, row, workerId, ownId, ownFolder, projectPath: project.path });
    if (!quiet.startsWith('ok')) return quiet;

    // A seshboard://companion link and Quick start open it as its rail face does.
    const linked = await companionLinkChecks(win, deps, { name, ownId });
    if (linked) return linked;

    // How it works for you, a source, a duty from one sentence, the brief, an event's Do it and On demand (#424 boards
    // 11 to 23), last, so its cards don't move what the chat's earlier checks look at.
    const worked = await companionWorkChecks(win, deps, { name, row, ownId, projectPath: project.path });
    if (!worked.startsWith('ok')) return worked;

    // Delete… from its menu, after a confirmation.
    await js(win, `${row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
    if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-companion-delete]')`, 2_000))) return 'its row has no Delete… in its menu';
    await js(win, `document.querySelector('[role=menu] [data-companion-delete]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-delete-confirm]')`, 2_000))) return 'Delete… did not ask first';
    await js(win, `document.querySelector('[data-companion-delete-confirm] [data-confirm]').click()`);
    if (!(await waitInPage(win, `!document.querySelector('[data-sidebar-companions]')`, 5_000))) return 'the companion did not go after Delete';
    const onVibe = await runVibeCompanion(win, deps, beforeStarts, (id, folder) => ((run.vibeId = id), (run.vibeFolder = folder)));
    if (!onVibe.startsWith('ok')) return onVibe;
    return `ok: ${quiet.slice(4)}; ${worked.slice(4)}; Delete took it away; ${onVibe.slice(4)}`;
  } finally {
    await closeCompanionRun(win, deps, run);
  }
}

/**
 * `seshboard://companion?name=…&message=…` (its name in other case) opens its view with the message in its box, never
 * sent; an unknown name says why. Quick start lists it under Companions, after Actions, and picking it opens its view
 * in the main window. Leaves the view and empties the box after.
 */
async function companionLinkChecks(win: BrowserWindow, deps: CompanionsSmoke, ctx: { name: string; ownId: string }): Promise<string | null> {
  const { name, ownId } = ctx;
  const panel = `document.querySelector('[data-companion-panel="${name}"]')`;
  const box = `document.querySelector('[data-current-session="${ownId}"] textarea[data-composer]')`;
  const leave = async () => {
    await js(win, `${panel}?.querySelector('[data-companion-view-leave]')?.click()`);
    return waitInPage(win, `!${panel}`, 3_000);
  };
  await deps.home();
  const message = 'Hello from a link';
  deps.openLink(`seshboard://companion?name=${name.toLowerCase()}&message=${encodeURIComponent(message)}`);
  if (!(await waitInPage(win, `!!${panel} && ${box}?.value === ${JSON.stringify(message)}`, 8_000))) return `the companion link did not open its view with the message in its box (${String(await js(win, `${box}?.value`))})`;
  // The cursor in its box, at the end of the message, so you can go on typing.
  if (!(await waitInPage(win, `document.activeElement === ${box} && ${box}.selectionStart === ${message.length}`, 3_000))) return `the companion link did not put the cursor at the end of its box (focus on ${String(await js(win, 'document.activeElement?.tagName'))})`;
  await setFieldValue(win, `[data-current-session="${ownId}"] textarea[data-composer]`, '');
  if (!(await leave())) return 'Leave did not close the view a link opened';
  // Without a message too, from the rail's face and from a link.
  deps.openLink(`seshboard://companion?name=${name}`);
  if (!(await waitInPage(win, `!!${panel} && document.activeElement === ${box}`, 8_000))) return 'a companion link without a message did not put the cursor in its box';
  if (!(await leave())) return 'Leave did not close the view a link opened';
  deps.openLink('seshboard://companion?name=NoSuchSmokeCompanion');
  if (!(await waitInPage(win, "document.querySelector('[data-link-error]')?.innerText.includes('NoSuchSmokeCompanion')", 5_000))) return 'a link to an unknown companion showed no error';
  await js(win, "document.querySelector('[data-link-error] button')?.click()");
  // Send from Quick start: the message reaches its chat as yours (the stand-in logs it), and the main window stays put.
  const sent = 'Hello from Quick start';
  const sendsBefore = lines<{ kind: string; sessionId: string }>(deps.logs.starts).filter((l) => l.kind === 'send' && l.sessionId === ownId).length;
  const sending = await deps.quickStartCompanion(name, { send: sent });
  if (!sending.startsWith('ok')) return sending;
  const reached = await until(() => lines<{ kind: string; sessionId: string; text?: string }>(deps.logs.starts).filter((l) => l.kind === 'send' && l.sessionId === ownId).slice(sendsBefore).some((l) => l.text === sent), 5_000);
  if (!reached) return 'Send in Quick start did not reach the companion’s chat';
  if (await js(win, `!!${panel}`)) return 'Send in Quick start opened the companion; only Send and open does';
  // Send and open with nothing typed only opens it, with the cursor in its box.
  const picked = await deps.quickStartCompanion(name);
  if (!picked.startsWith('ok')) return picked;
  if (!(await waitInPage(win, `!!${panel}`, 8_000))) return 'Send and open with nothing typed in Quick start did not open its view';
  if (!(await waitInPage(win, `document.activeElement === ${box}`, 5_000))) return `opening the companion from Quick start did not put the cursor in its box (focus on ${String(await js(win, 'document.activeElement?.outerHTML.slice(0, 80)'))})`;
  if (!(await leave())) return 'Leave did not close the view Quick start opened';
  return null;
}

/**
 * The tools rail in its chat: Terminal, without Changes. It reaches all projects, so Terminal asks for one first, in
 * the panel; the pick opens a shell there, and the header's switcher names it. Closes the shell after. Then a project's
 * canvas, in the demo home only.
 */
async function companionToolsChecks(win: BrowserWindow, deps: CompanionsSmoke, ownId: string, project: string): Promise<string | null> {
  const chat = `document.querySelector('[data-current-session="${ownId}"]')`;
  if (!(await waitInPage(win, `!!${chat}?.querySelector('[data-tool-rail] [data-toggle-terminal]')`, 5_000))) return 'its chat has no tools rail with Terminal';
  if (await js(win, `!!${chat}.querySelector('[data-tool-rail] [data-toggle-changes]')`)) return 'its chat’s rail offers Changes';
  await js(win, `${chat}.querySelector('[data-tool-rail] [data-toggle-terminal]').click()`);
  const picker = `${chat}.querySelector('[data-terminal-panel] [data-companion-tool-picker="terminal"]')`;
  if (!(await waitInPage(win, `!!${picker}?.querySelector('[data-companion-tool-picker-option]') && !${chat}.querySelector('[data-terminal-tab]')`, 5_000))) return 'Terminal in its chat did not ask for a project first';
  await deps.shot('companion-tools-picker.png');
  const options = `[...${picker}.querySelectorAll('[data-companion-tool-picker-option]')]`;
  if (await js(win, `${options}.some((o) => o.innerText.trim() === 'Notes')`)) return 'Terminal offers its notes folder as a project';
  // The smoke's own project when listed, else the first one offered.
  const option = `(${options}.find((o) => o.dataset.companionToolPickerOption === ${JSON.stringify(project)}) ?? ${options}[0])`;
  const root = (await js(win, `${option}.dataset.companionToolPickerOption`)) as string;
  await js(win, `${option}.click()`);
  const tab = `${chat}.querySelector('[data-terminal-panel] [data-terminal-tab="shell"]')`;
  if (!(await waitInPage(win, `!!${tab} && !${picker} && ${chat}.querySelector('[data-terminal-panel] [data-companion-tool-place="terminal"]')?.dataset.value === ${JSON.stringify(root)}`, 8_000))) return `picking ${root} did not open a shell there with the switcher on it`;
  await deps.shot('companion-tools-terminal.png');
  await js(win, `${tab}.querySelector('[data-terminal-tab-close]').click()`);
  if (!(await waitInPage(win, `!${chat}.querySelector('[data-terminal-panel]')`, 5_000))) return 'closing its shell did not hide the terminal';
  // A canvas of the project picked (a made-up one, so only in the demo home, removed after): on its chat's rail, named
  // with its project, and it opens on that project (its trust question shows that project's canvas folder). Not run:
  // closed at the question.
  if (!process.env.SESHBOARD_SMOKE_DEMO) return null;
  const dir = join(root, '.seshboard', 'canvases', 'smoke-companion-canvas');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'canvas.mjs'), 'export default {};\n');
  try {
    const button = `${chat}.querySelector('[data-tool-rail] [data-rail-tool="canvas:smoke-companion-canvas"]')`;
    // The window reads its projects' canvases again when it comes to the front.
    await js(win, "window.dispatchEvent(new Event('focus'))");
    if (!(await waitInPage(win, `!!${button}`, 8_000))) return 'a canvas of a project it reaches has no button on its chat’s rail';
    const label = (await js(win, `${button}.getAttribute('aria-label')`)) as string;
    if (!label.startsWith('Smoke companion canvas · ')) return `the canvas’s button does not name its project (${label})`;
    await js(win, `${button}.click()`);
    const panel = `${chat}.querySelector('[data-canvas-panel="smoke-companion-canvas"]')`;
    if (!(await waitInPage(win, `${panel}?.dataset.canvasView === 'trust' && ${panel}.querySelector('[data-canvas-dir]')?.innerText.trim() === ${JSON.stringify(dir)}`, 8_000))) return `the canvas did not open on its project (${String(await js(win, `${panel}?.dataset.canvasView + ' ' + (${panel}?.querySelector('[data-canvas-dir]')?.innerText ?? '')`))})`;
    await deps.shot('companion-tools-canvas.png');
    await js(win, `${panel}.querySelector('[data-canvas-close]')?.click() ?? ${button}.click()`);
    if (!(await waitInPage(win, `!${panel}`, 5_000))) return 'the canvas’s panel did not close';
  } finally {
    rmSync(join(root, '.seshboard', 'canvases', 'smoke-companion-canvas'), { recursive: true, force: true });
  }
  return null;
}

/**
 * A companion's view (#424, boards 8 to 10), entered by the click on its face on the rail just before: its panel and
 * its chat's header, the rail's counts still shown. Its question Allowed on the inline card folds to one line. A session
 * outside its world that asks shows on the title bar's chip, whose item leaves the view and opens it. Back in the view,
 * Esc puts back what was there before.
 */
async function companionViewChecks(win: BrowserWindow, deps: CompanionsSmoke, ctx: { name: string; ownId: string; project: string; beforeTools: number; ids: string[]; onRail: string }): Promise<string | null> {
  const { name, ownId, project } = ctx;
  const nav = `document.querySelector('[data-nav-rail]')`;
  const panel = `document.querySelector('[data-companion-panel="${name}"]')`;
  if (!(await waitInPage(win, `!!${panel}?.querySelector('[data-companion-panel-open-chat][data-selected]') && !!document.querySelector('[data-current-session="${ownId}"] [data-companion-chat-header="${name}"]')`, 5_000))) return 'a click on its face did not open its view (its panel and its chat header)';
  if (!(await js(win, `!!${nav}.dataset.companionView && !!${panel}.querySelector('[data-companion-panel-group="needs-you"]') && !!${panel}.querySelector('[data-companion-view-leave]')`))) return 'its panel has no Needs you or no Leave';
  // The chat's header has no face of its own: the panel and the rail show it.
  if (!(await js(win, `!document.querySelector('[data-current-session="${ownId}"] [data-session-header] [data-companion-avatar], [data-current-session="${ownId}"] [data-companion-chat-head]')`))) return 'its chat header still shows its face';
  // No separate Chat row: its header in the panel is the way to its chat.
  if (!(await js(win, `!${panel}.querySelector('[data-companion-panel-chat]') && ${panel}.querySelector('[data-companion-panel-open-chat]')?.getAttribute('aria-current') === 'page'`))) return 'the panel still has a Chat row, or its header is not the current chat';
  const toolsChecked = await companionToolsChecks(win, deps, ownId, project);
  if (toolsChecked) return toolsChecked;
  // Its question, inline in its chat: Allow folds it to one line.
  const startsBefore = lines<{ sessionId: string; tool: string }>(deps.logs.tools).slice(ctx.beforeTools).filter((a) => a.sessionId === ownId && a.tool === 'start_orchestrator').length;
  deps.tool(ownId, 'start_orchestrator', { project, goal: 'A second smoke run' });
  const inline = `document.querySelector('[data-current-session="${ownId}"] [data-companion-question]')`;
  if (!(await waitInPage(win, `!!${inline}?.querySelector('[data-permission-allow]') && ${inline}.getAttribute('role') === 'group' && !document.querySelector('[data-current-session="${ownId}"] [data-permissions]')`, 8_000))) return 'its question did not show as one inline card in its chat';
  await js(win, `${inline}.querySelector('[data-permission-allow]').click()`);
  if (!(await waitInPage(win, `!${inline} && !!document.querySelector('[data-current-session="${ownId}"] [data-companion-question-answered="allowed"]')`, 8_000))) return 'Allow on the inline card did not fold it to one line';
  const started = lines<{ sessionId: string; tool: string; result: { text: string } }>(deps.logs.tools).slice(ctx.beforeTools).filter((a) => a.sessionId === ownId && a.tool === 'start_orchestrator')[startsBefore];
  const second = started ? (/as session (\S+)\./.exec(started.result.text)?.[1] ?? '') : '';
  if (second) ctx.ids.push(second);
  await deps.shotBoth('companion-view');
  // A job in the panel opens its thread beside the chat (board 14), its row selected; the thread's ↗ opens the session
  // in the view: the header is no longer current, and a click on it goes back to the chat.
  const firstRow = `${panel}.querySelector('[data-companion-panel-session] [data-session-id]')`;
  if (!(await waitInPage(win, `!!${firstRow}`, 3_000))) return 'its panel listed none of the sessions it started';
  const rowJob = (await js(win, `${firstRow}.closest('[data-companion-panel-session]').dataset.companionPanelSession`)) as string;
  await js(win, `${firstRow}.click()`);
  const thread = `document.querySelector('[data-current-session="${ownId}"] [data-companion-thread="${rowJob}"]')`;
  if (!(await waitInPage(win, `!!${thread} && !!${panel}.querySelector('[data-companion-panel-session="${rowJob}"] [aria-current="true"], [data-companion-panel-session="${rowJob}"] [data-selected="true"]')`, 5_000))) return `a job in the panel did not open its thread with its row selected (thread: ${String(await js(win, `!!${thread}`))})`;
  await js(win, `${thread}.querySelector('[data-companion-thread-open]').click()`);
  if (!(await waitInPage(win, `!document.querySelector('[data-current-session="${ownId}"]') && !${panel}.querySelector('[data-companion-panel-open-chat]')?.hasAttribute('aria-current')`, 5_000))) return 'the thread’s ↗ did not open the session in the view';
  await js(win, `${panel}.querySelector('[data-companion-panel-open-chat]').click()`);
  if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${ownId}"] [data-companion-chat-header]') && !!${panel}.querySelector('[data-companion-panel-open-chat][data-selected]')`, 5_000))) return 'a click on its header did not go back to its chat';
  // The thread is still open beside it: × closes it.
  await js(win, `document.querySelector('[data-current-session="${ownId}"] [data-companion-thread] [data-companion-thread-close], [data-current-session="${ownId}"] [data-companion-thread] [data-companion-thread-back]')?.click()`);
  if (!(await waitInPage(win, `!document.querySelector('[data-current-session="${ownId}"] [data-companion-thread]')`, 3_000))) return '× did not close the job’s thread';
  // A session outside its world asks (seeded in the window): the chip says so, and its item leaves the view and opens it.
  const otherId = randomUUID();
  if (!(await js(win, `window.__smoke.summaries.seed(${JSON.stringify([{ id: otherId, title: 'Waiting elsewhere', cwd: project, unread: false, startedByCompanion: null }])})`))) return 'no listed session to copy a summary from';
  await js(win, `window.__smoke.summaries.ask(${JSON.stringify(otherId)}, 'Which redirect?', true)`);
  try {
  const chip = `document.querySelector('[data-title-bar] [data-companion-elsewhere]')`;
  if (!(await waitInPage(win, `!!${chip}`, 8_000))) return 'no chip for a session waiting outside the view';
  // The rail keeps its counts in the view: Sessions counts that session on its badge, next to the chip.
  if (!(await waitInPage(win, `Number(${nav}.querySelector('[data-needs-you-pill]')?.dataset.needsYouPill ?? 0) >= 1`, 3_000))) return `the rail hid its Sessions count in the view (${String(await js(win, `${nav}.querySelector('[data-nav-item="sessions"]')?.getAttribute('aria-label')`))})`;
  // The list closes like the app's other popovers: on Esc and on a click outside, with the focus back on the chip.
  const list = `document.querySelector('[data-companion-elsewhere-list]')`;
  await js(win, `${chip}.focus(), ${chip}.click()`);
  if (!(await waitInPage(win, `!!${list}`, 3_000))) return 'the chip did not open its list';
  await js(win, `${list}.querySelector('[data-companion-view-hold]')?.focus()`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  if (!(await waitInPage(win, `!${list} && document.activeElement === ${chip} && !!${nav}.dataset.companionView`, 3_000))) return `Esc did not close the waiting elsewhere list and give the focus back to its chip (open: ${String(await js(win, `!!${list}`))}, in view: ${String(await js(win, `!!${nav}.dataset.companionView`))})`;
  await js(win, `${chip}.click()`);
  if (!(await waitInPage(win, `!!${list}`, 3_000))) return 'the chip did not open its list again';
  const outside = (await js(win, `(() => { const r = document.querySelector('[data-current-session="${ownId}"]')?.getBoundingClientRect(); return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null; })()`)) as { x: number; y: number } | null;
  if (!outside) return 'no chat to click outside the list';
  win.webContents.sendInputEvent({ type: 'mouseDown', x: outside.x, y: outside.y, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', x: outside.x, y: outside.y, button: 'left', clickCount: 1 });
  if (!(await waitInPage(win, `!${list}`, 3_000))) return `a click outside did not close the waiting elsewhere list (open: ${String(await js(win, `!!${list}`))})`;
  await js(win, `${chip}.click()`);
  const item = `document.querySelector('[data-companion-elsewhere-list] [data-companion-elsewhere-item="${otherId}"]')`;
  if (!(await waitInPage(win, `${item}?.dataset.elsewhereState === 'question' && !!document.querySelector('[data-companion-elsewhere-list] [data-companion-view-hold="questions"][aria-checked="true"]')`, 3_000))) return 'the chip did not list the waiting session as a question, with Hold everything but questions';
  await deps.shot('companion-elsewhere.png');
  await js(win, `${item}.click()`);
  if (!(await waitInPage(win, `!${nav}.dataset.companionView && !!document.querySelector('[data-current-session="${otherId}"]') && !${panel}`, 5_000))) return 'its item did not leave the view and open the session';
  // Back in the view, Esc puts back what was there: that session, with the sessions in the panel.
  await js(win, `${ctx.onRail}.click()`);
  if (!(await waitInPage(win, `!!${nav}.dataset.companionView && !!${panel}`, 5_000))) return 'a second click on its face did not open its view';
  await js(win, `document.activeElement?.blur()`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  if (!(await waitInPage(win, `!${nav}.dataset.companionView && !${panel} && !!document.querySelector('[data-current-session="${otherId}"]') && !!document.querySelector('[data-session-list]')?.offsetParent`, 5_000))) return 'Esc did not leave its view and put back the session open before';
  // Its Settings from the view's ⋯ menu: ⌘F puts the keyboard in Settings' search, and Sessions on the rail closes
  // Settings with the view, as it does from a session. The view is entered from Settings (where its settings live),
  // so what the view puts back on leaving is Settings.
  // Back and forward show only sessions this computer lists: the stand-in chat's summary is seeded, as the engine sends it.
  await js(win, `window.__smoke.summaries.seed(${JSON.stringify([{ id: ownId, title: name, cwd: project, unread: false, startedByCompanion: null }])})`);
  await js(win, `document.querySelector('[data-open-settings]').click()`);
  if (!(await waitInPage(win, `!!document.querySelector('[data-settings-search]')`, 5_000))) return 'Settings did not open from the rail';
  await js(win, `${ctx.onRail}.click()`);
  if (!(await waitInPage(win, `!!${nav}.dataset.companionView && !!${panel}?.querySelector('[data-companion-panel-menu]')`, 5_000))) return 'a third click on its face did not open its view';
  // A place left at once is only passed through (`PASSING_MS`): stay a moment, so Back below has its steps.
  const stay = () => new Promise((resolve) => setTimeout(resolve, 700));
  await stay();
  await js(win, `${panel}.querySelector('[data-companion-panel-menu]').click()`);
  if (!(await waitInPage(win, `!!document.querySelector('[data-companion-view-settings]')`, 3_000))) return 'its ⋯ menu has no Settings';
  await js(win, `document.querySelector('[data-companion-view-settings]').click()`);
  if (!(await waitInPage(win, `!!document.querySelector('[data-settings-search]') && !!${nav}.dataset.companionView`, 5_000))) return 'Settings from its ⋯ menu did not open over its view';
  await js(win, `document.activeElement?.blur()`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F', modifiers: [MOD_MODIFIER] });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F', modifiers: [MOD_MODIFIER] });
  if (!(await waitInPage(win, `document.activeElement === document.querySelector('[data-settings-search]')`, 2_000))) return `⌘F in Settings over its view did not put the keyboard in Settings' search (focus on ${String(await js(win, `document.activeElement?.outerHTML.slice(0, 120)`))})`;
  await stay();
  await js(win, `${nav}.querySelector('[data-nav="sessions"]').click()`);
  if (!(await waitInPage(win, `!document.querySelector('[data-settings-search]') && !${nav}.dataset.companionView && !${panel} && !!document.querySelector('[data-current-session="${otherId}"]')`, 5_000))) return `Sessions on the rail did not close Settings opened from its view (Settings open: ${String(await js(win, `!!document.querySelector('[data-settings-search]')`))}, in view: ${String(await js(win, `!!${nav}.dataset.companionView`))})`;
  // Back goes to Settings, then to its chat in its view; Forward comes back to Settings.
  const back = `document.querySelector('[data-title-back]')`;
  await js(win, `${back}.click()`);
  if (!(await waitInPage(win, `!!document.querySelector('[data-settings-search]')`, 3_000))) return 'Back after Sessions did not show Settings again';
  await js(win, `${back}.click()`);
  if (!(await waitInPage(win, `!document.querySelector('[data-settings-search]') && !!${nav}.dataset.companionView && !!document.querySelector('[data-current-session="${ownId}"] [data-companion-chat-header]')`, 3_000))) return `Back from Settings did not go back to its chat in its view (Settings open: ${String(await js(win, `!!document.querySelector('[data-settings-search]')`))}, in view: ${String(await js(win, `!!${nav}.dataset.companionView`))})`;
  await js(win, `document.querySelector('[data-title-forward]')?.click()`);
  if (!(await waitInPage(win, `!!document.querySelector('[data-settings-search]')`, 3_000))) return 'Forward did not show Settings again';
  await js(win, `${back}.click()`);
  if (!(await waitInPage(win, `!document.querySelector('[data-settings-search]') && !!${nav}.dataset.companionView`, 3_000))) return 'Back did not go back to its view a second time';
  // Home on the rail closes Settings opened from the view too.
  await js(win, `${panel}.querySelector('[data-companion-panel-menu]').click()`);
  if (!(await waitInPage(win, `!!document.querySelector('[data-companion-view-settings]')`, 3_000))) return 'its ⋯ menu has no Settings the second time';
  await js(win, `document.querySelector('[data-companion-view-settings]').click()`);
  if (!(await waitInPage(win, `!!document.querySelector('[data-settings-search]')`, 5_000))) return 'Settings from its ⋯ menu did not open the second time';
  await js(win, `${nav}.querySelector('[data-nav="home"]').click()`);
  if (!(await waitInPage(win, `!document.querySelector('[data-settings-search]') && !${nav}.dataset.companionView`, 5_000))) return `Home on the rail did not close Settings opened from its view (Settings open: ${String(await js(win, `!!document.querySelector('[data-settings-search]')`))}, in view: ${String(await js(win, `!!${nav}.dataset.companionView`))})`;
  return null;
  } finally {
    await js(win, 'window.__smoke.summaries.clear()');
  }
}

/**
 * A session a companion started finishes its turn: it waits for no review of its own (no review mark on its row, not in
 * Waiting for you), while the companion's reply marks the companion's row (a blue dot, "New reply"). Then the session
 * asks for something: the companion's row names it, and a click opens it. The engine indexes only real transcripts, so the stand-ins' summaries are
 * seeded in the window as the engine sends them (its rule is unit tested in `sessions.test.ts`).
 */
async function runCompanionAttention(win: BrowserWindow, deps: CompanionsSmoke, ids: { name: string; row: string; workerId: string; ownId: string; ownFolder: string; projectPath: string }): Promise<string> {
  const { name, row, workerId, ownId } = ids;
  // Away from the companion's chat, so its reply is not read at once.
  await deps.home();
  await deps.endTurn(workerId, 'Widened the settings pages.');
  const seeded = await js(win, `window.__smoke.summaries.seed(${JSON.stringify([
    { id: workerId, title: 'Widen settings pages', cwd: ids.projectPath, unread: true, startedByCompanion: name },
    { id: ownId, title: name, cwd: ids.ownFolder, unread: true, startedByCompanion: null },
  ])})`);
  if (!seeded) return 'no listed session to copy a summary from';
  try {
    const workerRow = `document.querySelector('[data-session-list] [data-session-id="${workerId}"]')`;
    if (!(await waitInPage(win, `${workerRow}?.dataset.indexed === 'true'`, 5_000))) return 'the started session’s summary did not reach its row';
    if (!(await waitInPage(win, `!!${row}?.dataset.companionUnread`, 5_000))) return `the companion’s row shows no new reply (${String(await js(win, `${row}?.innerText`))})`;
    // Its finished turn waits for a review in Waiting for you, with its companion's face on the row.
    if (!(await waitInPage(win, `${workerRow}?.dataset.attention === 'review' && !!${workerRow}.querySelector('[data-row-companion]')`, 5_000))) return `the finished job does not wait in Waiting for you with its companion’s face (${String(await js(win, `${workerRow}?.dataset.attention ?? 'no wait'`))})`;
    // Mark as read takes it out; Mark as unread puts it back.
    const menuEntry = async (entry: string) => {
      await js(win, `(() => { const r = ${workerRow}.getBoundingClientRect(); ${workerRow}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 40, clientY: r.top + 10 })); })()`);
      if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [${entry}]')`, 3_000))) return false;
      await js(win, `document.querySelector('[role=menu] [${entry}]').click()`);
      return true;
    };
    if (!(await menuEntry('data-mark-read'))) return 'the finished job’s menu has no Mark as read';
    if (!(await waitInPage(win, `!${workerRow}?.dataset.attention`, 3_000))) return 'Mark as read left the job waiting';
    if (!(await menuEntry('data-mark-unread'))) return 'the read job’s menu has no Mark as unread';
    if (!(await waitInPage(win, `${workerRow}?.dataset.attention === 'review'`, 3_000))) return 'Mark as unread did not put the job back in Waiting for you';
    if (!(await js(win, `${row}.innerText.includes('New reply') && !!${row}.querySelector('[data-companion-unread-dot]')`))) return `the companion’s row does not say New reply (${String(await js(win, `${row}.innerText`))})`;
    await deps.shotBoth('companion-new-reply');
    // The session asks a question (the engine's stand-in, so an answer reaches it as a real one would): the
    // companion's row names it.
    deps.host(workerId, ids.projectPath, 'needs-you', 'Widen the dialogs too?');
    const needs = `document.querySelector('[data-sidebar-companions] [data-companion-needs="${workerId}"]')`;
    if (!(await waitInPage(win, `!!${needs}`, 8_000))) return 'the companion’s row does not name its session that needs you';
    if (!(await js(win, `${needs}.innerText.endsWith('needs you')`))) return `its line reads ${JSON.stringify(await js(win, `${needs}.innerText`))}`;
    await deps.shotBoth('companion-needs-you');
    const answered = await answerFromThread(win, deps, { name, ownId, workerId, needs });
    // Allowed, the stand-in works again: back to idle for the steps after.
    deps.host(workerId, ids.projectPath, 'idle');
    if (answered) return answered;
    if (!(await waitInPage(win, `!${needs}`, 5_000))) return 'the line stayed after the question went';
    return `ok: the session ${name} started finished and waited in Waiting for you with ${name}’s face, Mark as read and unread worked on it, ${name}’s row said New reply, and named the session when it asked for something; the line opened its thread at the question, focused, the job card said "Asks: …" with Answer and no To review buttons, which opened the thread at it again, Yes answered the session from there and the card folded to "Answered · hh:mm"`;
  } finally {
    await js(win, 'window.__smoke.summaries.clear()');
  }
}

/**
 * A companion's running jobs keep their order while they work, like the sidebar's Working: three jobs run, the last row
 * gets new output (a message in its conversation and a new turn, which moves its last activity), and neither the
 * panel's Running rows nor the job tray's Working cards move. Leaves the three idle again.
 */
async function runJobOrder(win: BrowserWindow, deps: CompanionsSmoke, ids: { panel: string; chat: string; ownFolder: string; jobs: string[] }): Promise<string> {
  const { panel, chat, ownFolder, jobs } = ids;
  const running = `[...(${panel}?.querySelectorAll('[data-companion-panel-section="running"]') ?? [])].map((r) => r.dataset.companionPanelSession)`;
  const chips = `[...(${chat}?.querySelectorAll('[data-job-tray-list="running"] [data-job-tray-card]') ?? [])].map((c) => c.dataset.jobTrayCard)`;
  const want = JSON.stringify(jobs);
  const both = `JSON.stringify({ running: ${running}, chips: ${chips} })`;
  try {
    for (const id of jobs) deps.host(id, ownFolder, 'running');
    // Working in the job tray, open.
    await waitInPage(win, `!!${chat}?.querySelector('[data-job-tray-tab="running"]')`, 3_000);
    await js(win, `(() => { const t = ${chat}.querySelector('[data-job-tray-tab="running"]'); if (t.getAttribute('aria-selected') !== 'true' || t.getAttribute('aria-expanded') !== 'true') t.click(); })()`);
    // All three in Running, and as cards under Working in the tray.
    if (!(await waitInPage(win, `(() => { const r = ${running}; const c = ${chips}; return ${want}.every((id) => r.includes(id)) && c.length > 0; })()`, 5_000))) return `three running jobs did not show in the panel and the tray’s Working (${String(await js(win, both))})`;
    const before = (await js(win, both)) as string;
    const { running: rowsBefore, chips: chipsBefore } = JSON.parse(before) as { running: string[]; chips: string[] };
    // The tray's cards follow the panel: the same jobs in the same order.
    if (JSON.stringify(chipsBefore) !== JSON.stringify(rowsBefore.filter((id) => chipsBefore.includes(id)))) return `the tray’s Working cards are not in the panel’s order (${before})`;
    // New output on the last row (the one started first): by its last activity it would jump to the top.
    const last = rowsBefore.at(-1)!;
    deps.live(last, [{ type: 'assistant', uuid: randomUUID(), content: [{ type: 'text', text: 'Still on it: two more files.' }], timestamp: new Date().toISOString() }]);
    deps.host(last, ownFolder, 'running');
    await settle(win);
    // Showing that nothing moved: a short wait is the point here.
    await new Promise((resolve) => setTimeout(resolve, 500));
    const after = (await js(win, both)) as string;
    if (after !== before) return `new output on a running job moved the order (before ${before}, after ${after})`;
    return `ok: three running jobs kept their order in the panel and the tray’s Working (${rowsBefore.length} rows, ${chipsBefore.length} cards) when the last row got new output`;
  } finally {
    for (const id of jobs) deps.host(id, ownFolder, 'idle');
  }
}

/**
 * A job's question where the companion flags it: the sidebar's "needs you" line opens the companion's view with the
 * job's thread, its question card at the foot and focused, not the session. Closed, the job's card in the overview
 * says what it asks with Answer, which opens the thread at the card again. Yes and Send answer the session (the
 * stand-in works again), and the card folds to one line. Null once all of it held, else what went wrong.
 */
async function answerFromThread(win: BrowserWindow, deps: CompanionsSmoke, ids: { name: string; ownId: string; workerId: string; needs: string }): Promise<string | null> {
  const { ownId, workerId, needs } = ids;
  const chat = `document.querySelector('[data-current-session="${ownId}"]')`;
  const thread = `${chat}?.querySelector('[data-companion-thread="${workerId}"]')`;
  const question = `${thread}?.querySelector('[data-job-question]')`;
  await js(win, `${needs}.click()`);
  if (!(await waitInPage(win, `!!${question} && ${question}.innerText.includes('Widen the dialogs too?')`, 8_000)))
    return `the line did not open the job's thread at its question (open: ${String(await js(win, `[...document.querySelectorAll('[data-current-session]')].map((e) => e.dataset.currentSession).join(', ')`))}, thread: ${String(await js(win, `!!${thread}`))})`;
  if (!(await waitInPage(win, `!!document.activeElement?.closest('[data-job-question]')`, 3_000))) return `the question card did not take focus (${String(await js(win, `document.activeElement?.outerHTML.slice(0, 120)`))})`;
  await deps.shotBoth('companion-job-question');
  // The session's own view keeps its card: the job's session is not what opened.
  if (await js(win, `!!document.querySelector('[data-current-session="${workerId}"]')`)) return 'the line opened the session instead of the thread';
  // The overview's job card: what it asks, and Answer back to the thread.
  await js(win, `${thread}.querySelector('[data-companion-thread-close], [data-companion-thread-back]')?.click()`);
  const card = `${chat}?.querySelector('[data-companion-job-card="${workerId}"]')`;
  const wrap = `${chat}?.querySelector('[data-job-card-wrap="${workerId}"]')`;
  if (!(await waitInPage(win, atTop(chat, `!${thread} && ${card}?.querySelector('[data-job-card-line]')?.innerText === 'Asks: Widen the dialogs too?' && !!${wrap}?.querySelector('[data-job-card-answer-open]')`), 5_000)))
    return `the job card does not say what it asks with Answer (${JSON.stringify(await js(win, `${card}?.querySelector('[data-job-card-line]')?.innerText ?? 'no card'`))})`;
  // A job that asks you shows its answer, never To review's buttons as well.
  if (await js(win, `!!${wrap}.querySelector('[data-job-review]')`)) return 'the job card shows To review’s buttons beside its Answer';
  // The chat holds the companion's words now (board 16): the card can be above what the list renders.
  await waitInPage(win, atTop(chat, `!!${wrap}`), 3_000);
  await js(win, `${card}.scrollIntoView({ block: 'center' })`);
  await deps.shotBoth('companion-job-card-asks');
  // In a narrow card (a 300px frame, with Reply shown over its top edge), nothing runs past its edge.
  await js(win, `(() => { const w = ${wrap}; w.style.width = '300px'; w.querySelector('[data-job-reply-toolbar]')?.style.setProperty('opacity', '1'); })()`);
  await settle(win);
  const overflow = (await js(win, `(() => { const w = ${wrap}.getBoundingClientRect(); return [...${wrap}.querySelectorAll('button, [data-job-card-answer]')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > w.right + 1 || r.left < w.left - 1); }).map((el) => el.outerHTML.slice(0, 60)); })()`)) as string[];
  await deps.shotBoth('companion-job-card-asks-narrow');
  await js(win, `(() => { const w = ${wrap}; w.style.width = ''; w.querySelector('[data-job-reply-toolbar]')?.style.removeProperty('opacity'); })()`);
  if (overflow.length) return `in a narrow card, these run past its edge: ${JSON.stringify(overflow)}`;
  await js(win, `${wrap}.querySelector('[data-job-card-answer-open]').click()`);
  if (!(await waitInPage(win, `!!${question} && !!document.activeElement?.closest('[data-job-question]')`, 5_000))) return 'Answer on the job card did not open its thread at the focused question';
  // Answer from the thread: the session's own call, so the stand-in works again and its request goes everywhere.
  await js(win, `${question}.querySelector('[data-question-option="Yes"]').click()`);
  await waitInPage(win, `!${question} || !${question}.querySelector('button[type="submit"]')?.disabled`, 2_000);
  await js(win, `${question}?.querySelector('button[type="submit"]')?.click()`);
  if (!(await waitInPage(win, `!${question} && /^Answered · \\d\\d:\\d\\d$/.test(${thread}?.querySelector('[data-companion-question-answered]')?.innerText.trim() ?? '')`, 5_000)))
    return `answering in the thread did not fold the card to one line (${JSON.stringify(await js(win, `${thread}?.querySelector('[data-job-question], [data-companion-question-answered]')?.innerText ?? 'none'`))})`;
  if (!(await waitInPage(win, `!${chat}?.querySelector('[data-job-card-wrap="${workerId}"]')`, 5_000))) return 'the job card kept its Answer after the question was answered';
  await js(win, `${thread}?.querySelector('[data-companion-thread-close], [data-companion-thread-back]')?.click()`);
  return null;
}

/**
 * Replies and threads in a companion's chat (#424, boards 10, 14 and 15). Its started sessions end their turns, so
 * session updates go to its stand-in. The stand-in writes no transcript, so the step puts in its conversation what its
 * agent would have (three start_session calls under one message, the updates as they were sent, its answers). The
 * overview shows the three jobs as cards with their own lanes and none of their updates. A new report updates its card in
 * place with NEW and a NEW dot in the job tray, with nothing at the bottom; the card opens its thread, which shows
 * the session itself and where it started, and its NEW goes (board 16). The thread's box sends to the session by default (the
 * companion gets no turn, and reads it with its next message); Ask instead sends to the companion about the job. Reply on
 * a job's card writes about that job in the overview's box and sends it once, to the overview with its job tag. A
 * message naming two jobs stays in the overview with two job chips in its header. The job tray above the box (board 17)
 * holds the companion's question asked twice as one card, keeps its height across states, and sends the answer. Its
 * panel row moves to Done today.
 */
async function runCompanionReplies(win: BrowserWindow, deps: CompanionsSmoke, ids: { name: string; row: string; ownId: string; ownFolder: string; projectPath: string; first: string; second: string; third: string }): Promise<string> {
  const { name, row, ownId, first, second, third } = ids;
  if (!first || !second || !third) return 'replies need three sessions the companion started';
  type Sent = { kind: string; sessionId: string; text?: string; from?: string };
  const sends = () => lines<Sent>(deps.logs.starts).filter((l) => l.kind === 'send');
  const before = sends().length;
  await deps.home();
  await deps.endTurn(first, 'Fixed the redirect.');
  await deps.endTurn(second, 'Done by the rule.');
  const updateFor = (id: string) => sends().slice(before).find((l) => l.sessionId === ownId && l.text?.startsWith('Session update') && l.text.includes(`(${id})`))?.text;
  if (!(await until(() => !!updateFor(first) && !!updateFor(second), 8_000))) return `two session updates did not reach the companion (${JSON.stringify(sends().slice(before).map((l) => l.sessionId))})`;

  // What its agent would have written in its conversation: the stand-in writes none, so the step puts it there.
  let at = Date.now() - 60_000;
  const record = (type: 'user' | 'assistant', content: unknown) => ({ type, uuid: randomUUID(), content, timestamp: new Date((at += 1_000)).toISOString() });
  const startCall = (id: string, title: string) => {
    const call = `toolu_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
    return [record('assistant', [{ type: 'tool_use', id: call, name: 'mcp__seshboard__start_session', input: { title } }]), record('user', [{ type: 'tool_result', tool_use_id: call, content: `The user allowed it. Started "${title}" in the project as session ${id}, in its own worktree.` }])];
  };
  const opening = record('user', 'Fix the smoke redirect, start whatever the rule allows, and a second run.');
  const records = [opening, ...startCall(first, 'Fix the smoke redirect'), ...startCall(second, 'Allowed by a rule'), ...startCall(third, 'A second smoke run'), record('assistant', [{ type: 'text', text: 'Started all three.' }])];
  const first1 = record('user', updateFor(first));
  records.push(first1, record('assistant', [{ type: 'text', text: 'The redirect fix is done.' }]));
  const second1 = record('user', updateFor(second));
  records.push(second1, record('assistant', [{ type: 'text', text: 'The second one finished too.' }]));
  deps.live(ownId, records);
  // The first job's own conversation, as its agent would have written it: its thread shows the session itself (board 16).
  // One of its calls was stopped, with scripts in pages off: the thread has the card, as the session itself does.
  deps.live(first, [
    record('user', 'Fix the smoke redirect.'),
    record('assistant', [{ type: 'text', text: 'I fixed the redirect in sso/redirect.ts.' }]),
    record('assistant', [{ type: 'tool_use', id: 'toolu_smoke_stopped', name: 'mcp__browser__evaluate', input: { script: 'document.title' } }]),
    record('user', [{ type: 'tool_result', tool_use_id: 'toolu_smoke_stopped', content: toCallToolResult(blockedResult('scripts-off')).content, is_error: true }]),
  ]);
  const chat = `document.querySelector('[data-current-session="${ownId}"]')`;
  const card = (id: string) => `${chat}?.querySelector('[data-transcript] [data-companion-job-card="${id}"]')`;
  const thread = (id: string) => `${chat}?.querySelector('[data-companion-thread="${id}"]')`;
  const box = `[data-current-session="${ownId}"] textarea[data-composer]`;
  const threadBox = `[data-current-session="${ownId}"] [data-companion-thread] textarea[data-composer]`;
  const closeThread = async () => {
    await js(win, `${chat}.querySelector('[data-companion-thread] [data-companion-thread-close], [data-companion-thread] [data-companion-thread-back]')?.click()`);
    return waitInPage(win, `!${chat}.querySelector('[data-companion-thread]')`, 3_000);
  };
  try {
    const openChat = async () => {
      await deps.home();
      await js(win, `${row}.click()`);
      // From the top: the chat's own cards (its brief) can push the job cards above what the list renders.
      return waitInPage(win, atTop(chat, `!!${card(first)} && !!${card(second)} && !!${card(third)}`), 8_000);
    };
    if (!(await openChat()) && !(await openChat())) return `the companion’s overview did not show three job cards (${String(await js(win, `JSON.stringify({ cards: [...(${chat}?.querySelectorAll('[data-companion-job-card]') ?? [])].map((c) => c.dataset.companionJobCard), want: [${JSON.stringify(first)}, ${JSON.stringify(second)}, ${JSON.stringify(third)}] })`))})`;
    // The cards stack under the message that started them, each in its own lane; their updates are not in the overview.
    // A card can re-render between the wait above and this read (on a slow runner), so wait for all three lanes. From the
    // top: the chat's own cards (its brief) can push the job cards above what the list renders.
    const lanesOf = `[${JSON.stringify(first)}, ${JSON.stringify(second)}, ${JSON.stringify(third)}].map((id) => ${chat}?.querySelector('[data-transcript] [data-companion-job-card="' + id + '"]')?.dataset.lane ?? '')`;
    await waitInPage(win, atTop(chat, `${lanesOf}.every(Boolean)`), 3_000);
    const lanes = (await js(win, atTop(chat, lanesOf))) as string[];
    if (new Set(lanes).size !== 3) return `the three job cards do not have three lanes (${lanes.join(', ')})`;
    if (await js(win, `!!${chat}.querySelector('[data-transcript] [data-session-update]')`)) return 'a job’s session update shows in the overview';
    // The overview keeps the companion's words now (board 16), so the start can be above what the list renders.
    await scrollChat(win, chat, 'top');
    if (!(await waitInPage(win, `(() => { const items = [...${chat}.querySelectorAll('[data-transcript] [data-transcript-item]')]; const start = items.findIndex((i) => i.querySelector('[data-message-key="${opening.uuid}"]')); return start >= 0 && [1, 2, 3].every((n) => !!items[start + n]?.querySelector('[data-companion-job-card]')); })()`, 3_000))) return `the three cards do not stack under the message that started them (${String(await js(win, `[...${chat}.querySelectorAll('[data-transcript] [data-transcript-item]')].map((i) => i.dataset.itemKind + (i.querySelector('[data-companion-job-card]') ? ':card' : '') + (i.querySelector('[data-message-key="${opening.uuid}"]') ? ':opening' : '') + ':' + i.innerText.slice(0, 30).replace(/\\s+/g, ' ')).join(' | ')`))})`;
    await deps.shotBoth('companion-overview');
    // Back to the end, where the list follows what comes in.
    await scrollChat(win, chat, 'end');

    // A report lands for the first job: its card updates in place (count, NEW), nothing comes in between at the bottom
    // (the job tray shows the progress), and its state in the job tray gets a NEW dot (board 17), where "Since you looked" was.
    const placeOf = `[...${chat}.querySelectorAll('[data-transcript] [data-transcript-item]')].findIndex((i) => i.querySelector('[data-companion-job-card="${first}"]'))`;
    const lastOf = `(() => { const last = [...${chat}.querySelectorAll('[data-transcript] [data-transcript-item]')].at(-1); return (last?.dataset.itemKind ?? '') + ':' + (last?.querySelector('[data-message-key]')?.dataset.messageKey ?? last?.innerText.slice(0, 40) ?? ''); })()`;
    const placeBefore = (await js(win, placeOf)) as number;
    const lastBefore = (await js(win, lastOf)) as string;
    const countBefore = Number(await js(win, `${card(first)}.dataset.jobCardCount`));
    const report = record('user', updateFor(first)!.replace('Fixed the redirect.', 'Added the expired-token case.'));
    // A report comes with its turn's end, which leaves the session unread: a session already read has no news.
    await js(win, `window.__smoke.summaries.seed(${JSON.stringify([{ id: first, title: 'Fix the smoke redirect', cwd: ids.projectPath, unread: true, startedByCompanion: name }])})`);
    at = Math.max(at, Date.now());
    deps.live(ownId, [{ ...report, timestamp: new Date((at += 1_000)).toISOString() }]);
    const updated = `Number(${card(first)}?.dataset.jobCardCount) === ${countBefore + 1} && ${placeOf} === ${placeBefore} && ${card(first)}?.dataset.jobCardNew === 'true' && ${lastOf} === ${JSON.stringify(lastBefore)} && !!${chat}.querySelector('[data-job-tray] [data-job-tray-tab-new]') && !${chat}.querySelector('[data-since-you-looked]')`;
    if (!(await waitInPage(win, updated, 5_000))) return `a new report did not update its card in place with NEW, with nothing at the bottom and a NEW dot in the job tray (${String(await js(win, `JSON.stringify({ count: ${card(first)}?.dataset.jobCardCount, before: ${countBefore}, place: ${placeOf}, placeBefore: ${placeBefore}, fresh: ${card(first)}?.dataset.jobCardNew ?? null, last: ${lastOf}, lastBefore: ${JSON.stringify(lastBefore)}, dots: [...${chat}.querySelectorAll('[data-job-tray-tab-new]')].map((c) => c.closest('[data-job-tray-tab]')?.dataset.jobTrayTab), since: !!${chat}.querySelector('[data-since-you-looked]') })`))})`;
    const trayPlaced = await trayPlace(win, deps, chat);
    if (trayPlaced) return trayPlaced;
    await deps.shotBoth('companion-report-back');
    // Its card opens its thread, which is the session itself (board 16): its own messages, with its agent's head, and
    // the line where it started. Its NEW goes, on the card and in the tray.
    await js(win, `${card(first)}.click()`);
    const sessionShown = `!!${thread(first)}?.querySelector('[data-job-thread-session="${first}"] [data-job-thread-agent]') && ${thread(first)}.querySelector('[data-job-thread-session="${first}"]').innerText.includes('I fixed the redirect in sso/redirect.ts.') && !${thread(first)}.querySelector('[data-session-update]')`;
    if (!(await waitInPage(win, `${sessionShown} && ${card(first)}?.dataset.jobCardNew !== 'true' && !${chat}.querySelector('[data-job-tray-card="${first}"] [data-job-tray-new]')`, 5_000))) return `the card did not open its thread on the session’s own messages, or kept NEW (${String(await js(win, `JSON.stringify({ thread: !!${thread(first)}, body: ${thread(first)}?.querySelector('[data-job-thread-session]')?.innerText.slice(0, 200) ?? null, fresh: ${card(first)}?.dataset.jobCardNew ?? null })`))})`;
    // Read in its thread, as the engine would answer for a real turn's end (the stand-in's unread is the page's own).
    await js(win, `window.__smoke.summaries.seed(${JSON.stringify([{ id: first, title: 'Fix the smoke redirect', cwd: ids.projectPath, unread: false, startedByCompanion: name }])})`);
    const startedLine = `${thread(first)}?.querySelector('[data-job-thread-started="${opening.uuid}"]')`;
    if (!(await waitInPage(win, `(${startedLine}?.innerText ?? '').includes('Started by ${name} from your message:') && (${startedLine}?.innerText ?? '').includes('Fix the smoke redirect, start') && !!${startedLine}?.querySelector('[data-job-thread-see]')`, 3_000))) return `the thread has no "Started by ${name} from your message" line with See (${String(await js(win, `${thread(first)}?.querySelector('[data-job-thread-started]')?.outerHTML.slice(0, 300) ?? 'none'`))})`;
    if (!(await waitInPage(win, `!!${thread(first)}?.querySelector('[data-blocked-card="scripts-off"] [data-blocked-switch]')`, 3_000))) return 'the thread has no card for the call Seshboard stopped';
    await deps.shotBoth('companion-thread');
    // At 1280px: the thread sits beside the overview only with 1000px for both, counting a panel the rail opened.
    const room = `(() => { const s = ${chat}; const col = s.querySelector('[data-chat-column]'); const t = s.querySelector('[data-companion-thread]'); const body = col.parentElement; const parts = [...body.children].flatMap((el) => (getComputedStyle(el).display === 'contents' ? [...el.children] : [el])); const beside = parts.filter((el) => el !== col && el !== t).reduce((w, el) => w + el.getBoundingClientRect().width, 0); return { mode: t?.dataset.companionThreadMode ?? null, room: Math.round(body.getBoundingClientRect().width - beside), beside: Math.round(beside), overflow: body.scrollWidth > body.clientWidth + 1, rail: !!s.querySelector('[data-tool-rail]') }; })()`;
    const [, height] = win.getContentSize() as [number, number];
    win.setContentSize(1280, height);
    await settle(win);
    type Room = { mode: string | null; room: number; beside: number; overflow: boolean; rail: boolean };
    const fits = (r: Room) => r.mode === (r.room >= 1000 ? 'beside' : 'replace') && !r.overflow && r.rail;
    let r = (await js(win, room)) as Room;
    if (!(await waitInPage(win, `(() => { const r = ${room}; return r.mode === (r.room >= 1000 ? 'beside' : 'replace') && !r.overflow; })()`, 3_000)) || !fits((r = (await js(win, room)) as Room))) return `at 1280px with no panel open, the thread is ${String(r.mode)} with ${r.room}px of room (rail: ${String(r.rail)}, overflow: ${String(r.overflow)})`;
    await js(win, `document.querySelector('[data-tool-rail] [data-rail-tool="ask"]')?.click()`);
    if (!(await waitInPage(win, `(() => { const r = ${room}; return r.beside > 0 && r.mode === (r.room >= 1000 ? 'beside' : 'replace') && !r.overflow; })()`, 3_000))) {
      r = (await js(win, room)) as Room;
      return `at 1280px with the rail's Ask panel open, the thread is ${String(r.mode)} with ${r.room}px of room beside ${r.beside}px (overflow: ${String(r.overflow)})`;
    }
    await deps.shotBoth('companion-thread-with-panel');
    await js(win, `document.querySelector('[data-tool-rail] [data-rail-tool="ask"]')?.click()`);
    await waitInPage(win, `${room}.beside === 0`, 3_000);

    // The thread's box sends to the session by default: your words go to it as your prompt, and the companion gets no
    // turn for them.
    const toOwn = () => sends().filter((l) => l.sessionId === ownId).length;
    const relaysTo = (id: string) => sends().filter((l) => l.sessionId === id && l.from === 'relay');
    const target = (which: 'session' | 'companion') => `${thread(first)}?.querySelector('[data-job-thread-target="${which}"]')`;
    if (!(await waitInPage(win, `${target('session')}?.getAttribute('aria-checked') === 'true' && document.querySelector('${threadBox}')?.placeholder === 'Message the session' && (${thread(first)}?.querySelector('[data-job-thread-sees]')?.innerText ?? '') === '${name} sees what you send here' && !${thread(first)}?.querySelector('[data-companion-thread-also-post]')`, 3_000))) return `the thread’s box does not send to the session by default (${String(await js(win, `JSON.stringify({ placeholder: document.querySelector('${threadBox}')?.placeholder ?? null, checked: ${target('session')}?.getAttribute('aria-checked') ?? null })`))})`;
    const ownBeforeThread = toOwn();
    const relaysBefore = relaysTo(first).length;
    await setFieldValue(win, threadBox, 'Keep the test small.');
    await js(win, `${chat}.querySelector('[data-companion-thread] [data-composer-submit]').click()`);
    if (!(await until(() => relaysTo(first).length > relaysBefore, 5_000))) return 'the thread’s message did not reach the session';
    if (relaysTo(first).at(-1)!.text !== 'Keep the test small.') return `the session got ${JSON.stringify(relaysTo(first).at(-1)!.text)}, not your words`;
    if (toOwn() !== ownBeforeThread) return 'a message to the session also gave the companion a turn';
    // In the session, as your prompt there, with "You, from this thread".
    at = Math.max(at, Date.now());
    deps.live(first, [record('user', 'Keep the test small.')]);
    if (!(await waitInPage(win, `!!${thread(first)}?.querySelector('[data-job-thread-from-thread]')`, 5_000))) return 'the prompt sent from the thread does not say "You, from this thread"';
    // A pasted picture goes with your words to the session (board 16).
    const pastePicture = `(() => { const b = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); const dt = new DataTransfer(); dt.items.add(new File([u], 'dot.png', { type: 'image/png' })); const box = document.querySelector('${threadBox}'); box.focus(); box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`;
    await js(win, pastePicture);
    if (!(await waitInPage(win, `!!${thread(first)}?.querySelector('[data-companion-thread-composer] [data-attachment-thumb]')`, 3_000))) return 'a picture pasted in the thread’s box shows no preview';
    const relaysBeforePicture = relaysTo(first).length;
    await setFieldValue(win, threadBox, 'Like this one.');
    await js(win, `${chat}.querySelector('[data-companion-thread] [data-composer-submit]').click()`);
    if (!(await until(() => relaysTo(first).length > relaysBeforePicture, 5_000))) return 'the picture and its words did not reach the session';
    if ((relaysTo(first).at(-1) as Sent & { attachments?: number }).attachments !== 1) return `the session got ${String((relaysTo(first).at(-1) as Sent & { attachments?: number }).attachments)} pictures, not the one pasted`;
    // ⌘⇧↩ sends to the other target once: to the companion, about the job, while the switch stays on The session.
    const ownBeforeOther = toOwn();
    const relaysBeforeOther = relaysTo(first).length;
    // The box empties a moment after the picture went: typed sooner, the question would go with it.
    const submit = `document.querySelector('[data-companion-thread] [data-composer-submit]')`;
    if (!(await waitInPage(win, `document.querySelector('${threadBox}')?.value === '' && !${thread(first)}?.querySelector('[data-attachment-thumb]')`, 3_000))) return 'the thread’s box did not empty after the picture went';
    await setFieldValue(win, threadBox, 'Quick question about this job.');
    if (!(await waitInPage(win, `${submit} && !${submit}.disabled`, 3_000))) return 'the thread’s box does not send a typed question';
    const mod = process.platform === 'darwin' ? 'metaKey' : 'ctrlKey';
    await js(win, `document.querySelector('${threadBox}').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ${mod}: true, shiftKey: true, bubbles: true, cancelable: true }))`);
    if (!(await until(() => toOwn() > ownBeforeOther, 5_000))) return '⌘⇧↩ in the thread did not send to the companion';
    const other = sends().filter((l) => l.sessionId === ownId).at(-1)!.text ?? '';
    if (!other.split('\n')[0]!.endsWith(`<!-- reply-to job=${first} -->`) || !other.includes('\n\nQuick question about this job.')) return `⌘⇧↩ did not send a message about the job (${JSON.stringify(other.slice(0, 200))})`;
    if (relaysTo(first).length !== relaysBeforeOther) return '⌘⇧↩ also sent to the session';
    // The companion's next message says what you told the session since its last turn.
    if (!other.includes('<system-reminder>') || !other.includes('Keep the test small.') || !other.includes('Like this one.')) return `the companion’s next message does not say what you told the session (${JSON.stringify(other.slice(-300))})`;
    if (!(await waitInPage(win, `${target('session')}?.getAttribute('aria-checked') === 'true' && document.querySelector('${threadBox}')?.value === ''`, 3_000))) return 'after ⌘⇧↩ the switch no longer says The session';
    // Reply on the session's final message: quoted in the box, to the session.
    at = Math.max(at, Date.now());
    deps.live(first, [record('assistant', [{ type: 'text', text: 'Kept it small: one test for the redirect.' }])]);
    if (!(await waitInPage(win, `!!${thread(first)}?.querySelector('[data-job-thread-reply]')`, 5_000))) return 'the session’s final message in the thread has no Reply';
    await js(win, `${thread(first)}.querySelector('[data-job-thread-reply]').click()`);
    if (!(await waitInPage(win, `(document.querySelector('${threadBox}')?.value ?? '').startsWith('> Kept it small: one test for the redirect.') && ${target('session')}?.getAttribute('aria-checked') === 'true'`, 3_000))) return `Reply on the session’s final message did not quote it in the box, to the session (${String(await js(win, `JSON.stringify(document.querySelector('${threadBox}')?.value ?? null)`))})`;
    await setFieldValue(win, threadBox, '');
    // The thread's box is the chat's composer: what you typed stays as the job's draft when the thread closes.
    if (await js(win, `!!${thread(first)}.querySelector('[data-composer-chips], [data-model-chip]')`)) return 'the thread’s message box shows the session’s option chips';
    await setFieldValue(win, threadBox, 'A draft about the redirect');
    if (!(await closeThread())) return 'the thread did not close to keep its draft';
    if (!(await waitInPage(win, `!!${card(first)}`, 3_000))) return 'the overview did not come back with the first job’s card';
    await js(win, `${card(first)}.click()`);
    if (!(await waitInPage(win, `document.querySelector('${threadBox}')?.value === 'A draft about the redirect'`, 3_000))) return `the thread’s draft was not kept (${String(await js(win, `document.querySelector('${threadBox}')?.value ?? 'no box'`))})`;
    await setFieldValue(win, threadBox, '');

    // While the job works, what you send from the thread waits in its Up next, shown above the thread's box with the
    // session view's own list: two queue, one is removed, and the other goes when the job's turn ends.
    deps.host(first, ids.projectPath, 'running');
    const threadQueue = `${thread(first)}?.querySelector('[data-job-thread-up-next="${first}"]')`;
    const queuedTexts = `[...(${threadQueue}?.querySelectorAll('[data-queue-item]') ?? [])].map((b) => b.innerText.split('\\n')[0].trim())`;
    const relaysBeforeQueue = relaysTo(first).length;
    for (const words of ['Queue one: rename the test.', 'Queue two: run it again.']) {
      await setFieldValue(win, threadBox, words);
      await js(win, `${chat}.querySelector('[data-companion-thread] [data-composer-submit]').click()`);
      if (!(await until(() => relaysTo(first).some((l) => l.text === words), 5_000))) return `"${words}" did not reach the busy session (box: ${String(await js(win, `JSON.stringify(document.querySelector('${threadBox}')?.value ?? null)`))})`;
      // The box clears once it is sent: the next words go in after that.
      if (!(await waitInPage(win, `document.querySelector('${threadBox}')?.value === ''`, 3_000))) return `the thread’s box kept "${words}" after it was sent`;
    }
    if (relaysTo(first).length !== relaysBeforeQueue + 2) return 'queuing from the thread did not send each message once';
    if (!(await waitInPage(win, `JSON.stringify(${queuedTexts}) === ${JSON.stringify(JSON.stringify(['Queue one: rename the test.', 'Queue two: run it again.']))} && ${threadQueue}?.querySelectorAll('[data-queue-from-thread]').length === 2`, 5_000)))
      return `the thread does not show the two queued messages, from this thread, above its box (${String(await js(win, `JSON.stringify({ texts: ${queuedTexts}, labels: ${threadQueue}?.querySelectorAll('[data-queue-from-thread]').length ?? null })`))})`;
    if (!(await waitInPage(win, `${card(first)}?.querySelector('[data-job-card-queued]')?.dataset.jobCardQueued === '2' || !${card(first)}`, 3_000))) return 'the job’s card does not say 2 queued';
    const firstQueued = String(await js(win, `${threadQueue}.querySelector('[data-queue-item]').dataset.queueItem`));
    await js(win, `${threadQueue}.querySelector('[data-queue-remove="${firstQueued}"]').click()`);
    if (!(await waitInPage(win, `JSON.stringify(${queuedTexts}) === ${JSON.stringify(JSON.stringify(['Queue two: run it again.']))}`, 5_000))) return `Remove in the thread’s Up next did not take the first message out (${String(await js(win, `JSON.stringify(${queuedTexts})`))})`;
    const fromQueue = () => sends().filter((l) => l.sessionId === first && l.from === 'queue');
    const queueSendsBefore = fromQueue().length;
    deps.host(first, ids.projectPath, 'idle');

    // Ask ${name} instead: to the companion, about this job, and with what you told the session since its last turn.
    await js(win, `${target('companion')}.click()`);
    if (!(await waitInPage(win, `${target('companion')}?.getAttribute('aria-checked') === 'true' && document.querySelector('${threadBox}')?.placeholder === 'Ask ${name} about this job'`, 3_000))) return 'Ask instead did not switch the thread’s box to the companion';
    const ownBeforeAsk = toOwn();
    const relaysBeforeAsk = relaysTo(first).length;
    await setFieldValue(win, threadBox, 'Is this the right fix?');
    await js(win, `${chat}.querySelector('[data-companion-thread] [data-composer-submit]').click()`);
    if (!(await until(() => toOwn() > ownBeforeAsk, 5_000))) return 'Ask instead did not reach the companion';
    const asked = sends().filter((l) => l.sessionId === ownId).at(-1)!.text ?? '';
    if (!asked.startsWith('About the job "Fix the smoke redirect"') || !asked.split('\n')[0]!.endsWith(`<!-- reply-to job=${first} -->`) || !asked.includes('\n\nIs this the right fix?')) return `Ask instead is not about its job (${JSON.stringify(asked.slice(0, 200))})`;
    if (relaysTo(first).length !== relaysBeforeAsk) return 'Ask instead also sent to the session';
    // Back to the session, as it was.
    await js(win, `${target('session')}.click()`);
    if (!(await waitInPage(win, `document.querySelector('${threadBox}')?.placeholder === 'Message the session'`, 3_000))) return 'the switch did not go back to the session';
    if (!(await until(() => fromQueue().length > queueSendsBefore, 5_000))) return 'the queued message did not go when the job went idle';
    if (fromQueue().at(-1)!.text !== 'Queue two: run it again.' || fromQueue().length !== queueSendsBefore + 1) return `the job got ${JSON.stringify(fromQueue().slice(queueSendsBefore).map((l) => l.text))} from its queue, not only the one left`;
    if (!(await waitInPage(win, `!${threadQueue}`, 5_000))) return 'the thread’s Up next did not empty once the job took the message';
    // In the transcript above, as the session's prompt, from this thread.
    at = Math.max(at, Date.now());
    deps.live(first, [record('user', 'Queue two: run it again.')]);
    if (!(await waitInPage(win, `[...(${thread(first)}?.querySelectorAll('[data-job-thread-kind="user"]') ?? [])].some((el) => el.innerText.includes('Queue two: run it again.'))`, 5_000))) return 'the sent message does not show in the thread’s transcript';
    deps.host(first, ids.projectPath, 'idle');
    await deps.shotBoth('companion-thread-session');
    if (!(await closeThread())) return '× did not close the thread';

    // Reply on a job's card, in the overview: hover shows it, R on the focused card does it too, Esc cancels. The reply
    // goes to the companion once, tagged with the job, and shows in the overview (with the job's tag) and in its thread.
    const frame = `${chat}.querySelector('[data-transcript] [data-job-card-frame="${third}"]')`;
    const replyButton = `${frame}?.querySelector('[data-job-reply="${third}"]')`;
    const shown = `(() => { const t = ${frame}?.querySelector('[data-job-reply-toolbar]'); return !!t && getComputedStyle(t).opacity === '1'; })()`;
    const jobStrip = `${chat}.querySelector('[data-chat-column] [data-reply-strip="job"][data-reply-strip-job="${third}"]')`;
    const mainBox = `document.querySelector('${box}')`;
    if (!(await waitInPage(win, `!!${replyButton}`, 3_000))) return `the third job’s card has no Reply (${String(await js(win, `JSON.stringify({ card: !!${card(third)}, frame: !!${frame}, thread: !!${chat}.querySelector('[data-companion-thread]') })`))})`;
    // The job's title as its card shows it (the session's own title, which can differ from what start_session named it).
    const jobTitle = String(await js(win, `${frame}.querySelector('[data-job-card-title]')?.textContent ?? ''`));
    const stripReady = `!!${jobStrip}?.querySelector('[data-reply-strip-lane]') && ${jobStrip}.innerText.includes('Reply about') && ${jobStrip}.innerText.includes(${JSON.stringify(jobTitle)}) && ${mainBox}?.placeholder === ${JSON.stringify(`Reply about ${jobTitle}`)} && document.activeElement === ${mainBox}`;
    if (!jobTitle) return 'the third job’s card has no title';
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 2, y: 2 });
    await js(win, `document.activeElement?.blur()`);
    if (!(await waitInPage(win, `!${shown}`, 2_000))) return 'Reply shows on a job card that is not hovered or focused';
    await js(win, `${frame}.scrollIntoView({ block: 'center' })`);
    await settle(win);
    const middle = (await js(win, `(() => { const r = ${frame}.querySelector('[data-companion-job-card]').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`)) as { x: number; y: number };
    win.webContents.sendInputEvent({ type: 'mouseMove', x: middle.x, y: middle.y });
    if (!(await waitInPage(win, shown, 3_000))) return 'hovering a job card did not show its Reply';
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 2, y: 2 });
    // By keyboard: R on the focused card.
    await js(win, `${frame}.querySelector('[data-companion-job-card]').focus()`);
    if (!(await waitInPage(win, shown, 3_000))) return 'focusing a job card did not show its Reply';
    await js(win, `${frame}.querySelector('[data-companion-job-card]').dispatchEvent(new KeyboardEvent('keydown', { key: 'r', code: 'KeyR', bubbles: true, cancelable: true }))`);
    if (!(await waitInPage(win, stripReady, 3_000))) return `R on a focused job card did not start a reply about it in the overview’s box (${String(await js(win, `JSON.stringify({ strip: ${jobStrip}?.innerText ?? null, placeholder: ${mainBox}?.placeholder ?? null, focused: document.activeElement === ${mainBox} })`))})`;
    await js(win, `${mainBox}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    if (!(await waitInPage(win, `!${jobStrip} && !${mainBox}?.placeholder.startsWith('Reply about')`, 2_000))) return 'Esc did not cancel the reply about the job';
    await js(win, `${replyButton}.click()`);
    if (!(await waitInPage(win, stripReady, 3_000))) return 'Reply on the job card did not start a reply about it';
    await deps.shotBoth('companion-job-reply');
    const ownBeforeJob = toOwn();
    await setFieldValue(win, box, 'Run it once more on Windows.');
    await js(win, `${chat}.querySelector('[data-chat-column] [data-composer-submit]').click()`);
    if (!(await until(() => toOwn() > ownBeforeJob, 5_000))) return 'the reply about the job did not reach the companion';
    const jobPrompt = sends().filter((l) => l.sessionId === ownId).at(-1)!.text ?? '';
    if (!jobPrompt.startsWith(`About the job ${JSON.stringify(jobTitle)}`) || !jobPrompt.split('\n')[0]!.endsWith(`<!-- reply-to job=${third} overview -->`) || !jobPrompt.endsWith('\n\nRun it once more on Windows.')) return `the reply from the card is not about its job and posted in the overview (${JSON.stringify(jobPrompt.slice(0, 200))})`;
    if (!(await waitInPage(win, `!${jobStrip} && ${mainBox}?.placeholder !== ${JSON.stringify(`Reply about ${jobTitle}`)}`, 2_000))) return 'the message box did not go back to normal after sending the reply about the job';
    if (toOwn() !== ownBeforeJob + 1) return `the reply about the job was sent ${toOwn() - ownBeforeJob} times`;
    // In the overview with the job's tag, and in its thread (as Claude Code writes your prompt).
    const jobCount = Number(await js(win, `${card(third)}.dataset.jobCardCount`));
    const jobReply = record('user', jobPrompt);
    at = Math.max(at, Date.now());
    deps.live(ownId, [jobReply]);
    if (!(await waitInPage(win, `!!${chat}.querySelector('[data-transcript] [data-message-key="${jobReply.uuid}"]')?.closest('[data-transcript-item]')?.querySelector('[data-reply-job-tag="${third}"]') && Number(${card(third)}?.dataset.jobCardCount) === ${jobCount + 1}`, 5_000))) return `the reply about the job is not in the overview with its tag and on its card's count (${String(await js(win, `JSON.stringify({ inOverview: !!${chat}.querySelector('[data-transcript] [data-message-key="${jobReply.uuid}"]'), count: ${card(third)}?.dataset.jobCardCount, before: ${jobCount} })`))})`;

    // A message from the companion naming two jobs stays in the overview, with a chip for each in its header (board 17),
    // and no About row; a chip opens its job's thread.
    const titleOf = async (id: string) => String(await js(win, `${card(id)}?.querySelector('[data-job-card-title]')?.textContent ?? ''`));
    // The cards are near the top of the list, which renders only what is near its view.
    await scrollChat(win, chat, 'top');
    const [firstTitle, secondTitle] = [await titleOf(first), await titleOf(second)];
    if (!firstTitle || !secondTitle) return 'the job cards have no titles to name';
    await scrollChat(win, chat, 'end');
    const both = record('assistant', [{ type: 'text', text: `${firstTitle} is done, and ${secondTitle} waits for a look.` }]);
    at = Math.max(at, Date.now());
    deps.live(ownId, [{ ...both, timestamp: new Date((at += 1_000)).toISOString() }]);
    const aboutRow = `[...${chat}.querySelectorAll('[data-transcript] [data-transcript-item]')].find((i) => i.innerText.includes('waits for a look.'))`;
    const header = `${aboutRow}?.querySelector('[data-message-job-header]')`;
    if (!(await waitInPage(win, `!!${header}?.querySelector('[data-header-job="${first}"]') && !!${header}?.querySelector('[data-header-job="${second}"]') && ${header}?.dataset.messageJobHeader === '2' && ${header}?.querySelector('[data-header-job="${first}"]')?.getAttribute('aria-label') === ${JSON.stringify(`About ${firstTitle}`)} && !${chat}.querySelector('[data-about-chips]')`, 5_000))) return `the companion’s message about two jobs has no two job chips in its header (${String(await js(win, `${aboutRow}?.querySelector('[data-message-job-header]')?.outerHTML.slice(0, 300) ?? 'no header'`))})`;
    await js(win, `${header}.querySelector('[data-header-job="${second}"]').click()`);
    if (!(await waitInPage(win, `!!${thread(second)}`, 3_000))) return 'a header’s job chip did not open its job’s thread';
    if (!(await closeThread())) return 'the thread a header chip opened did not close';

    // The job tray above the box (board 17), in place of the job filter row and Since you looked: its states as a
    // tablist, and no About row anywhere.
    const tray = `${chat}.querySelector('[data-job-tray]')`;
    if (!(await waitInPage(win, `!!${tray}?.querySelector('[role=tablist][aria-label="Jobs by state"]') && ${tray}.querySelector('[role=tabpanel]')?.getAttribute('aria-labelledby') === ${tray}.querySelector('[role=tab][aria-selected=true]')?.id && !${chat}.querySelector('[data-job-filter], [data-since-you-looked], [data-about-chips]')`, 3_000))) return `the job tray is not above the box in place of the job row (${String(await js(win, `JSON.stringify({ tray: ${tray}?.outerHTML.slice(0, 200) ?? null, filter: !!${chat}.querySelector('[data-job-filter]'), since: !!${chat}.querySelector('[data-since-you-looked]'), about: !!${chat}.querySelector('[data-about-chips]') })`))})`;
    // The companion asks the same question twice: one card under Needs you, and the tray opens on it.
    const askedQuestion = 'Push the smoke fix to dev? It touches the redirect and two of its tests, and the login page reads from it, so look at it first if you want to, or say that it can go out with the next beta exactly as it is now.';
    // What its agent wrote as it asked: See scrolls to it.
    const askedWhy = 'The redirect fix is on its branch and its tests pass. It can go to dev now, or wait for the beta.';
    const askedCall = `toolu_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
    at = Math.max(at, Date.now());
    deps.live(ownId, [
      record('assistant', [{ type: 'text', text: askedWhy }]),
      record('assistant', [{ type: 'tool_use', id: askedCall, name: 'mcp__seshboard__ask_user', input: { question: askedQuestion, choices: ['Push to dev', 'Keep it local'], job: first } }]),
      record('user', [{ type: 'tool_result', tool_use_id: askedCall, content: 'Asked.' }]),
    ]);
    const asksBefore = lines<{ sessionId: string; tool: string }>(deps.logs.tools).filter((a) => a.sessionId === ownId && a.tool === 'ask_user').length;
    deps.tool(ownId, 'ask_user', { question: askedQuestion, choices: ['Push to dev', 'Keep it local'], job: first });
    if (!(await until(() => lines<{ sessionId: string; tool: string }>(deps.logs.tools).filter((a) => a.sessionId === ownId && a.tool === 'ask_user').length > asksBefore, 5_000))) return 'ask_user did not answer';
    deps.tool(ownId, 'ask_user', { question: askedQuestion, choices: ['Push to dev', 'Keep it local'], job: first });
    if (!(await until(() => lines<{ sessionId: string; tool: string }>(deps.logs.tools).filter((a) => a.sessionId === ownId && a.tool === 'ask_user').length > asksBefore + 1, 5_000))) return 'the second ask_user did not answer';
    const askReply = lines<{ sessionId: string; tool: string; result: { text: string } }>(deps.logs.tools).filter((a) => a.sessionId === ownId && a.tool === 'ask_user').at(-1)!.result.text;
    if (!askReply.startsWith('Asked.')) return `ask_user did not return at once (${askReply})`;
    // Its open question is the companion's own wait: its row says so.
    if (!(await waitInPage(win, `${row}?.dataset.companionState === 'needs-you' && ${row}.innerText.includes('Needs you')`, 3_000))) return `the companion’s row does not say Needs you for its question (${String(await js(win, `${row}?.innerText`))})`;
    const questionCard = `${tray}?.querySelector('[data-job-tray-question]')`;
    if (!(await waitInPage(win, `${tray}?.dataset.jobTray === 'open' && ${tray}.dataset.jobTrayState === 'needs-you' && ${tray}.querySelectorAll('[data-job-tray-question]').length === 1 && ${questionCard}?.querySelector('[data-job-tray-question-text]')?.innerText === ${JSON.stringify(askedQuestion)}`, 5_000))) return `the question askedQuestion twice is not one card under Needs you in an open tray (${String(await js(win, `JSON.stringify({ tray: ${tray}?.dataset.jobTray ?? null, state: ${tray}?.dataset.jobTrayState ?? null, cards: ${tray}?.querySelectorAll('[data-job-tray-question]').length ?? 0 })`))})`;
    // Its height stays when switching to In review: the tray is as tall as the biggest state.
    const listHeight = `Math.round(${tray}.querySelector('[data-job-tray-list]').getBoundingClientRect().height)`;
    const heightBefore = Number(await js(win, listHeight));
    await js(win, `${tray}.querySelector('[data-job-tray-tab="review"]').click()`);
    if (!(await waitInPage(win, `${tray}.dataset.jobTrayState === 'review' && !!${tray}.querySelector('[data-job-tray-list="review"]')`, 3_000))) return 'In review did not show its list in the tray';
    const heightAfter = Number(await js(win, listHeight));
    if (!heightBefore || Math.abs(heightAfter - heightBefore) > 1) return `the tray changed height from Needs you (${heightBefore}px) to In review (${heightAfter}px)`;
    await deps.shotBoth('companion-job-tray');
    // A click on a card (anywhere: one button covers it, "Open thread: <title>") opens its job's thread.
    const opened = String(await js(win, `(() => { const b = ${tray}.querySelector('[data-job-tray-card] [data-job-tray-open]'); if (!b || !b.getAttribute('aria-label')?.startsWith('Open thread: ')) return ''; const id = b.closest('[data-job-tray-card]').dataset.jobTrayCard; b.click(); return id; })()`));
    if (opened) {
      if (!(await waitInPage(win, `!!${thread(opened)}`, 3_000))) return 'a click on a tray card did not open its thread';
      if (!(await closeThread())) return 'the thread a tray card opened did not close';
    }
    await js(win, `${tray}.querySelector('[data-job-tray-tab="needs-you"]').click()`);
    if (!(await waitInPage(win, `!!${questionCard}?.querySelector('[data-job-tray-choice="Push to dev"]')`, 3_000))) return 'the question card has no Push to dev';
    const cardChecks = await questionCardChecks(win, deps, { tray, chat, card: questionCard, question: askedQuestion, why: askedWhy, thread: thread(first), closeThread });
    if (cardChecks) return cardChecks;
    // In your own words: the card goes, and the companion gets them as it gets a choice.
    const ownBeforeWords = toOwn();
    await setFieldValue(win, `[data-current-session="${ownId}"] [data-job-tray-question-field]`, 'Only after the beta');
    await js(win, `${questionCard}.querySelector('[data-job-tray-question-send]').click()`);
    if (!(await until(() => toOwn() > ownBeforeWords, 5_000))) return 'an answer in your own words sent the companion nothing';
    const wordsText = sends().filter((l) => l.sessionId === ownId).at(-1)!.text ?? '';
    if (!wordsText.includes(`Answer to “${askedQuestion}”: Only after the beta`) || !wordsText.includes(`reply-to job=${first}`)) return `your own words are not the answer about its job (${JSON.stringify(wordsText.slice(0, 300))})`;
    if (!(await waitInPage(win, `!${tray}?.querySelector('[data-job-tray-question]')`, 5_000))) return 'the card answered in your own words stayed';
    // Taken back with close_question: the card goes, and nothing is sent.
    const toolRuns = (tool: string) => lines<{ sessionId: string; tool: string; result: { text: string } }>(deps.logs.tools).filter((a) => a.sessionId === ownId && a.tool === tool);
    const askAgain = async () => {
      const n = toolRuns('ask_user').length;
      deps.tool(ownId, 'ask_user', { question: askedQuestion, choices: ['Push to dev', 'Keep it local'], job: first });
      return (await until(() => toolRuns('ask_user').length > n, 5_000)) && waitInPage(win, `!!${questionCard}?.querySelector('[data-job-tray-choice="Push to dev"]')`, 5_000);
    };
    if (!(await askAgain())) return 'the question asked again got no card';
    // Put off with Not now: out of the count, folded under a line that says what it holds.
    const needsYouCount = `Number(${tray}?.querySelector('[data-job-tray-tab="needs-you"]')?.dataset.jobTrayCount)`;
    const waitingBefore = Number(await js(win, needsYouCount));
    await js(win, `${questionCard}.querySelector('[data-job-tray-choice="not-now"]').click()`);
    const laterLine = `${tray}?.querySelector('[data-job-tray-later-toggle]')`;
    if (!(await waitInPage(win, `${needsYouCount} === ${waitingBefore - 1} && !${questionCard}`, 5_000))) return `Not now left the question in Needs you’s count (${String(await js(win, needsYouCount))}, was ${waitingBefore})`;
    if ((await js(win, `${tray}.dataset.jobTray`)) !== 'open') await js(win, `${tray}.querySelector('[data-job-tray-tab="needs-you"]').click()`);
    if (!(await waitInPage(win, `${laterLine}?.innerText.trim() === '1 question for later'`, 3_000))) return 'the question put off is not under “1 question for later”';
    await js(win, `${laterLine}.click()`);
    if (!(await waitInPage(win, `!!${questionCard}`, 3_000))) return '“1 question for later” did not show the question';
    const ownBeforeClose = toOwn();
    deps.tool(ownId, 'close_question', { question: askedQuestion, reason: 'already pushed' });
    if (!(await until(() => toolRuns('close_question').length > 0, 5_000))) return 'close_question did not answer';
    if (!toolRuns('close_question').at(-1)!.result.text.startsWith('Closed.')) return `close_question did not close the question (${toolRuns('close_question').at(-1)!.result.text.slice(0, 200)})`;
    if (!(await waitInPage(win, `!${tray}?.querySelector('[data-job-tray-question]')`, 5_000))) return 'the card of a question taken back stayed';
    if (toOwn() !== ownBeforeClose) return 'taking a question back sent the companion a message';
    // A choice: the card goes, and the companion gets the answer, about its job. The button never opens the card.
    if (!(await askAgain())) return 'the question asked a third time got no card';
    const ownBeforeAnswer = toOwn();
    await js(win, `${questionCard}.querySelector('[data-job-tray-choice="Push to dev"]').click()`);
    if (!(await until(() => toOwn() > ownBeforeAnswer, 5_000))) return 'answering the question sent the companion nothing';
    const answerText = sends().filter((l) => l.sessionId === ownId).at(-1)!.text ?? '';
    if (!answerText.includes(`Answer to “${askedQuestion}”: Push to dev`) || !answerText.includes(`reply-to job=${first}`)) return `the answer is not "Answer to “…”: Push to dev" about its job (${JSON.stringify(answerText.slice(0, 200))})`;
    if (!(await waitInPage(win, `!${tray}?.querySelector('[data-job-tray-question]')`, 5_000))) return 'the answered question’s card stayed';

    // Its panel, in its view: the first job, done, moved to Done today.
    const picked = await deps.quickStartCompanion(name);
    if (!picked.startsWith('ok')) return picked;
    const panel = `document.querySelector('[data-companion-panel="${name}"]')`;
    if (!(await waitInPage(win, `!!${panel}?.querySelector('[data-companion-panel-done-toggle]')`, 8_000))) return 'its view shows no Done today';
    await js(win, `${panel}.querySelector('[data-companion-panel-done-toggle]').click()`);
    if (!(await waitInPage(win, `${panel}.querySelector('[data-companion-panel-session="${first}"]')?.dataset.companionPanelSection === 'done-today' && !!${panel}.querySelector('[data-companion-panel-session="${first}"] [data-lane-bar]')`, 5_000))) return `the finished job’s panel row is not in Done today with its lane bar (${String(await js(win, `${panel}.querySelector('[data-companion-panel-session="${first}"]')?.dataset.companionPanelSection ?? 'none'`))})`;
    const reviewed = await jobReviewChecks(win, deps, { name, panel, chat, card, thread, closeThread, projectPath: ids.projectPath, toReview: third, alsoInReview: first, followUp: second });
    if (reviewed) return reviewed;
    const order = await runJobOrder(win, deps, { panel, chat, ownFolder: ids.ownFolder, jobs: [first, second, third] });
    if (!order.startsWith('ok')) return order;
    await js(win, `${panel}.querySelector('[data-companion-view-leave]').click()`);
    await waitInPage(win, `!${panel}`, 3_000);
    return `ok: three job cards stacked under the message that started them, in three lanes, with no updates in the overview; a new report updated its card in place with NEW and a NEW dot in the job tray, with nothing at the bottom; the card opened its thread on the session’s own messages with "Started by ${name} from your message" and its NEW went; the thread’s box sent to the session by default ("You, from this thread"), with no turn for ${name}, a pasted picture went with it, ⌘⇧↩ sent once to ${name} about the job (with a note of what you told the session) while the switch stayed on The session, Reply on the session’s final message quoted it in the box, two messages queued from the thread while the job worked showed in its Up next (from this thread) and on its card, Remove took one out and the other went when the job went idle, and Ask ${name} instead sent to ${name} about the job; Reply on a job card (by hover and by R) wrote about the job in the overview's box, Esc cancelled it, and the message went once, tagged with the job, to the overview with its job tag; ${name}'s message naming two jobs stayed in the overview with two job chips in its header, one of which opened its thread; the job tray sat above the box in place of the job row and Since you looked, the companion asked the same question twice and one card showed under Needs you in the open tray, which kept its height on In review; a click on that card opened it in place with the whole question, its job’s chip and an answer field, Esc and a second click closed it, its chip opened the job’s thread, See where it was asked scrolled to ${name}’s message and flashed it, an answer in your own words and Push to dev both went about its job, and close_question took the card away without a message; the finished job moved to Done today in its panel with its lane bar; a finished, unread job showed under To review and as In review on its card (with changes pending too), stayed there while its thread was open, went through the two in review with previous and next (n of 2), came back with Review later, which moved on to the next and closed the thread after the last, moved to To follow up once its thread closed and to Done today once its changes cleared; a read job with uncommitted changes showed under To follow up (after To review, in the tray too, and out of Waiting for you) as Follow up, with Commit… on its tray card, which opens its thread on a click, and Done in its thread marked its session Done with a toast and Undo (back to To follow up), and a Done made elsewhere moved it to Done today; ${order.slice(4)}`;
  } finally {
    await js(win, `document.querySelector('[data-current-session="${ownId}"] [data-reply-cancel]')?.click()`).catch(() => {});
    await js(win, `document.querySelector('[data-current-session="${ownId}"] [data-companion-thread] [data-companion-thread-close], [data-current-session="${ownId}"] [data-companion-thread] [data-companion-thread-back]')?.click()`).catch(() => {});
  }
}

/**
 * A question's card in the job tray (board 17), from closed: named with the whole question, two lines of it shown. A click
 * opens it in place (the list at most three rows tall) with the whole question, its job's chip and the answer field; Esc
 * and a second click close it; the chip opens the job's thread; See goes to the message it was asked in, with a flash.
 * Ends with the card open.
 */
async function questionCardChecks(win: BrowserWindow, deps: CompanionsSmoke, ctx: { tray: string; chat: string; card: string; question: string; why: string; thread: string; closeThread(): Promise<boolean> }): Promise<string | null> {
  const { tray, chat, card, question, why } = ctx;
  const toggle = `${card}?.querySelector('[data-job-tray-question-open]')`;
  const isOpen = `${card}?.dataset.jobTrayQuestionState === 'open' && ${toggle}?.getAttribute('aria-expanded') === 'true'`;
  const isClosed = `${card}?.dataset.jobTrayQuestionState === 'closed' && !${card}?.querySelector('[data-job-tray-question-field]')`;
  const text = `${card}.querySelector('[data-job-tray-question-text]')`;
  if (!(await js(win, `${isClosed} && ${toggle}?.getAttribute('aria-label') === ${JSON.stringify(question)} && ${toggle}.dataset.tooltip === ${JSON.stringify(question)}`))) return 'the closed question card is not named with its whole question';
  const lineHeights = `(() => { const t = ${text}; return Math.round(t.clientHeight / parseFloat(getComputedStyle(t).lineHeight)); })()`;
  const closedLines = Number(await js(win, lineHeights));
  if (closedLines < 1 || closedLines > 2) return `the closed question shows ${closedLines} lines, not up to two`;
  // Narrow, its buttons go on a line of their own under the question; wide, they sit beside it.
  const below = `(() => { const r = ${card}.querySelector('[data-job-tray-actions]').getBoundingClientRect(); return r.top >= ${text}.getBoundingClientRect().bottom - 1 && r.right <= ${card}.getBoundingClientRect().right; })()`;
  if (await js(win, below)) return 'the closed question’s buttons are not beside it in a wide card';
  await js(win, `${card}.style.setProperty('width', '380px')`);
  const wraps = await js(win, below);
  await deps.shotBoth('companion-question-narrow');
  await js(win, `${card}.style.setProperty('width', '')`);
  if (!wraps) return 'in a narrow card the question’s buttons are not on their own line';
  await js(win, `(${toggle}.focus(), ${toggle}.click())`);
  if (!(await waitInPage(win, `${isOpen} && !!${card}.querySelector('[data-job-tray-question-field]') && !!${card}.querySelector('[data-header-job]') && !!${card}.querySelector('[data-job-tray-question-see]') && ${text}.scrollHeight <= ${text}.clientHeight + 1`, 3_000))) return `a click did not open the question with all of it, its job, See and the answer field (${String(await js(win, `${card}?.innerText.replace(/\\s+/g, ' ').slice(0, 400) ?? 'no card'`))})`;
  await settle(win);
  const height = Number(await js(win, `Math.round(${tray}.querySelector('[data-job-tray-list]').getBoundingClientRect().height)`));
  if (height > 180) return `the tray grew to ${height}px, past its three rows, for an open question`;
  await deps.shotBoth('companion-question-open');
  await js(win, `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  if (!(await waitInPage(win, `${isClosed} && document.activeElement === ${toggle}`, 3_000))) return 'Esc did not close the question with the focus on its card';
  await js(win, `${toggle}.click()`);
  if (!(await waitInPage(win, isOpen, 3_000))) return 'the question did not open again';
  await js(win, `${toggle}.click()`);
  if (!(await waitInPage(win, isClosed, 3_000))) return 'a second click did not close the question';
  await js(win, `${toggle}.click()`);
  if (!(await waitInPage(win, `${isOpen} && !!${card}.querySelector('[data-header-job]')`, 3_000))) return 'the question did not open a third time';
  await js(win, `${card}.querySelector('[data-header-job]').click()`);
  if (!(await waitInPage(win, `!!${ctx.thread}`, 3_000))) return 'the chip on the question did not open its job’s thread';
  if (!(await ctx.closeThread())) return 'the thread the question’s chip opened did not close';
  if (!(await waitInPage(win, isOpen, 3_000))) return 'the question closed with the thread';
  await scrollChat(win, chat, 'top');
  await js(win, `${card}.querySelector('[data-job-tray-question-see]').click()`);
  const asked = `[...${chat}.querySelectorAll('[data-transcript] [data-transcript-item]')].find((i) => i.innerText.includes(${JSON.stringify(why)}))`;
  if (!(await waitInPage(win, `${asked}?.classList.contains('reply-flash')`, 5_000))) return `See where it was asked did not flash the message it was asked in (there: ${String(await js(win, `!!${asked}`))})`;
  const inView = `(() => { const r = ${asked}?.getBoundingClientRect(); const box = ${chat}.querySelector('[data-transcript]').getBoundingClientRect(); return !!r && r.top < box.bottom && r.bottom > box.top; })()`;
  if (!(await waitInPage(win, inView, 3_000))) return 'See where it was asked did not scroll to the message it was asked in';
  return null;
}

/** A page expression that scrolls a companion's chat to its top or its end: the list renders only what is near its view. */
// A wheel turn first, as you would scroll: the conversation follows its end until you scroll away from it.
const scrollExpr = (chat: string, where: 'top' | 'end') => `(() => { const el = ${chat}?.querySelector('[data-transcript]'); if (!el) return; el.dispatchEvent(new WheelEvent('wheel', { deltaY: ${where === 'top' ? -120 : 120}, bubbles: true })); el.scrollTop = ${where === 'top' ? '0' : 'el.scrollHeight'}; })()`;

/** Scrolls a companion's chat to its top or its end. */
async function scrollChat(win: BrowserWindow, chat: string, where: 'top' | 'end'): Promise<void> {
  await js(win, scrollExpr(chat, where));
  await settle(win);
}

/** `cond`, checked with the chat scrolled to its top first (the cards sit there, and the list may follow its end). */
const atTop = (chat: string, cond: string) => `(${scrollExpr(chat, 'top')}, ${cond})`;

/**
 * To review and To follow up in a companion's view (board 16): two jobs finish unread, each with its own session's
 * summary (seeded as the engine sends them, since stand-ins write no transcript or briefing); another is read with
 * uncommitted changes (seeded as git's loose ends). The two show under TO REVIEW, In review on their cards with their
 * own summary's first line, the first though it has uncommitted changes too; the read one under TO FOLLOW UP, Follow up
 * on its card with Commit…, out of Waiting for you, and its chip after the To review ones. Reaching the end of one's
 * thread reads it (the session view's own rule) and holds it in To review while open; the other stays In review. Review
 * later keeps it after the thread closes and moves on to the other (previous and next go through the two, "n of 2"),
 * and on the last one closes the thread; the next read and close moves it to To follow up (its changes are pending),
 * and once they are committed, to Done today. Done marks the third's session Done (its toast's Undo brings it back to
 * To follow up), and a Done made elsewhere moves it to Done today. Needs the view open with Done today unfolded.
 */
async function jobReviewChecks(
  win: BrowserWindow,
  deps: CompanionsSmoke,
  ctx: { name: string; panel: string; chat: string; card(id: string): string; thread(id: string): string; closeThread(): Promise<boolean>; projectPath: string; toReview: string; alsoInReview: string; followUp: string },
): Promise<string | null> {
  const { panel, card, thread, toReview, alsoInReview, followUp } = ctx;
  await deps.endTurn(toReview, 'Ran the smoke again.');
  deps.live(toReview, [
    { type: 'user', uuid: randomUUID(), content: 'Run the smoke once more.', timestamp: new Date(Date.now() - 2_000).toISOString() },
    { type: 'assistant', uuid: randomUUID(), content: [{ type: 'text', text: 'Ran the smoke again: all green.' }], timestamp: new Date(Date.now() - 1_000).toISOString() },
  ]);
  const seeded = await js(win, `window.__smoke.summaries.seed(${JSON.stringify([
    { id: toReview, title: 'A second smoke run', cwd: ctx.projectPath, unread: true, startedByCompanion: ctx.name },
    { id: alsoInReview, title: 'Fix the smoke redirect', cwd: ctx.projectPath, unread: true, startedByCompanion: ctx.name },
    { id: followUp, title: 'Allowed by a rule', cwd: ctx.projectPath, unread: false, startedByCompanion: ctx.name },
  ])})`);
  if (!seeded) return 'no listed session to copy a job’s summary from';
  await js(win, `window.__smoke.summaries.briefing(${JSON.stringify(toReview)}, ['Ran the smoke again on Windows', 'All 12 steps passed'])`);
  await js(win, `window.__smoke.summaries.briefing(${JSON.stringify(alsoInReview)}, ['Fixed the redirect for SSO'])`);
  await js(win, `window.__smoke.summaries.leftBehind(${JSON.stringify(followUp)}, 2)`);
  // Unread with changes left too: To review until it is read, then To follow up.
  await js(win, `window.__smoke.summaries.leftBehind(${JSON.stringify(toReview)}, 1)`);
  const sectionOf = (id: string) => `${panel}?.querySelector('[data-companion-panel-session="${id}"]')?.dataset.companionPanelSection`;
  const where = async () => String(await js(win, `JSON.stringify({ review: ${sectionOf(toReview)} ?? null, other: ${sectionOf(alsoInReview)} ?? null, followUp: ${sectionOf(followUp)} ?? null, card: ${card(toReview)}?.parentElement?.dataset.jobCardState ?? null, line: ${card(toReview)}?.querySelector('[data-job-card-line]')?.innerText ?? null, chat: !!${ctx.chat}, items: [...(${ctx.chat}?.querySelectorAll('[data-transcript] [data-transcript-item]') ?? [])].map((i) => i.dataset.itemKind + ':' + i.innerText.slice(0, 40).replace(/\\s+/g, ' ')), thread: ${ctx.chat}?.querySelector('[data-companion-thread]')?.dataset.companionThread ?? null })`));
  const inReview = (id: string, line: string) => `${sectionOf(id)} === 'to-review' && ${card(id)}?.querySelector('[data-job-state]')?.innerText.trim() === 'In review' && ${card(id)}?.querySelector('[data-job-card-line]')?.innerText.trim() === ${JSON.stringify(line)} && ${card(id)}.innerText.includes('Open thread to review')`;
  const isRead = (id: string) => `!!${thread(id)}?.querySelector('[data-job-review-later]')`;
  try {
    // The cards are near the top, under the message that started them.
    await scrollChat(win, ctx.chat, 'top');
    if (!(await waitInPage(win, atTop(ctx.chat, `${inReview(toReview, 'Ran the smoke again on Windows')} && ${inReview(alsoInReview, 'Fixed the redirect for SSO')} && !!${panel}.querySelector('[data-companion-panel-group="to-review"]')`), 8_000))) return `the two finished jobs are not under TO REVIEW, In review on their cards with their own summaries (${await where()})`;
    if (!(await waitInPage(win, atTop(ctx.chat, `${sectionOf(followUp)} === 'to-follow-up' && !!${panel}.querySelector('[data-companion-panel-group="to-follow-up"]') && !!${panel}.querySelector('[data-companion-panel-session="${followUp}"] [data-companion-panel-pending="uncommitted"]') && ${card(followUp)}?.querySelector('[data-job-state]')?.innerText.trim() === 'Follow up' && !${card(followUp)}?.parentElement?.querySelector('[data-job-review]') && !!${ctx.chat}?.querySelector('[data-job-tray-tab="follow-up"]')`), 5_000))) return `the read job with uncommitted changes does not show under TO FOLLOW UP, Follow up on its card without the review bar, and To follow up in the tray (${await where()})`;
    // In the tray, To follow up lists it with its pending step: Commit…, and the card opens its thread.
    await js(win, `(() => { const t = ${ctx.chat}.querySelector('[data-job-tray-tab="follow-up"]'); if (t.getAttribute('aria-selected') !== 'true' || t.getAttribute('aria-expanded') !== 'true') t.click(); })()`);
    const followCard = `${ctx.chat}?.querySelector('[data-job-tray-list="follow-up"] [data-job-tray-card="${followUp}"]')`;
    if (!(await waitInPage(win, `[...(${followCard}?.querySelectorAll('[data-job-tray-action]') ?? [])].map((b) => b.dataset.jobTrayAction + ':' + b.innerText.trim()).join(',') === 'follow-up:Commit…' && !!${followCard}?.querySelector('[data-job-tray-open]')`, 3_000))) return `the tray’s To follow up card has no Commit… beside the card’s own Open thread (${String(await js(win, `${followCard}?.innerText ?? 'no card'`))})`;
    // The panel's groups in order: To review above To follow up, and the tray's states the same way.
    const order = String(
      await js(
        win,
        `(() => { const groups = [...${panel}.querySelectorAll('[data-companion-panel-group]')].map((g) => g.dataset.companionPanelGroup); const tabs = [...(${ctx.chat}?.querySelectorAll('[data-job-tray-tab]') ?? [])].map((c) => c.dataset.jobTrayTab); return groups.indexOf('to-review') >= 0 && groups.indexOf('to-review') < groups.indexOf('to-follow-up') && tabs.indexOf('review') >= 0 && tabs.indexOf('review') < tabs.indexOf('follow-up') ? 'ok' : JSON.stringify({ groups, tabs }); })()`,
      ),
    );
    if (order !== 'ok') return `To follow up is not after To review in the panel and the tray (${order})`;
    // Read, it is out of the sidebar's Waiting for you, though it has work to follow up.
    if ((await js(win, `document.querySelector('[data-session-list] [data-session-id="${followUp}"]')?.dataset.attention ?? null`)) === 'review') return 'the read follow-up job is still in Waiting for you';
    // The Follow-up line and the lane bar are inside the row's own box (its hover, selection and click), not under it.
    const inside = String(
      await js(
        win,
        `(() => { const li = ${panel}.querySelector('[data-companion-panel-session="${followUp}"]'); const row = li?.querySelector('[data-session-id]'); const line = row?.querySelector('[data-companion-panel-pending]'); const bar = row?.querySelector('[data-lane-bar]'); if (!row || !line || !bar) return 'missing: ' + JSON.stringify({ row: !!row, line: !!line, bar: !!bar }); const r = row.getBoundingClientRect(), l = line.getBoundingClientRect(), b = bar.getBoundingClientRect(); const within = (x) => x.top >= r.top - 0.5 && x.bottom <= r.bottom + 0.5 && x.left >= r.left - 0.5 && x.right <= r.right + 0.5; return within(l) && within(b) && Math.abs(b.right - r.right) < 1 ? 'ok' : JSON.stringify({ row: [r.top, r.bottom, r.left, r.right], line: [l.top, l.bottom, l.left, l.right], bar: [b.top, b.bottom, b.left, b.right] }); })()`,
      ),
    );
    if (inside !== 'ok') return `the Follow-up line or the lane bar is outside its row (${inside})`;
    await deps.shotBoth('companion-to-review');
    // Its thread, at its end, reads it through the session view's own rule: it stays in To review while the thread is
    // open, and the other job stays In review.
    await waitInPage(win, atTop(ctx.chat, `!!${card(toReview)}`), 3_000);
    await js(win, `${card(toReview)}.click()`);
    if (!(await waitInPage(win, `${isRead(toReview)} && !!${thread(toReview)}?.querySelector('[data-job-thread-at-end]')`, 10_000))) return `the job’s thread did not read it at its end (${String(await js(win, `JSON.stringify({ thread: !!${thread(toReview)}, atEnd: !!${thread(toReview)}?.querySelector('[data-job-thread-at-end]'), focus: document.hasFocus() })`))})`;
    if ((await js(win, sectionOf(toReview))) !== 'to-review') return `the job left To review while its thread was open (${await where()})`;
    if ((await js(win, sectionOf(alsoInReview))) !== 'to-review') return `reading one job’s thread moved the other out of To review (${await where()})`;
    // Previous and next: the two jobs in review, "n of 2", the end's button off.
    const steps = String(await js(win, `JSON.stringify({ place: ${thread(toReview)}?.querySelector('[data-job-thread-nav]')?.dataset.jobThreadNav ?? null, previous: ${thread(toReview)}?.querySelector('[data-job-thread-previous]')?.disabled ?? null, next: ${thread(toReview)}?.querySelector('[data-job-thread-next]')?.disabled ?? null, keys: ${thread(toReview)}?.querySelector('[data-job-thread-next]')?.getAttribute('aria-keyshortcuts') ?? null })`));
    const nav = JSON.parse(steps) as { place: string | null; previous: boolean | null; next: boolean | null; keys: string | null };
    if (!nav.place?.endsWith('/2') || nav.previous === nav.next || !nav.keys) return `the thread has no previous and next through the two jobs in review (${steps})`;
    // Review later: unread again, and the next job in review opens (Done and Review later move on).
    await js(win, `${thread(toReview)}.querySelector('[data-job-review-later]').click()`);
    if (!(await waitInPage(win, `!!${thread(alsoInReview)}`, 3_000))) return `Review later did not move on to the other job in review (${await where()})`;
    if (!(await waitInPage(win, `${sectionOf(toReview)} === 'to-review'`, 3_000))) return `Review later did not keep the job in To review (${await where()})`;
    // Review later on the last one too: none is left, so the thread closes, and both wait in To review.
    if (!(await waitInPage(win, isRead(alsoInReview), 10_000))) return 'the other job’s thread did not read it at its end';
    await js(win, `${thread(alsoInReview)}.querySelector('[data-job-review-later]').click()`);
    if (!(await waitInPage(win, `!${ctx.chat}.querySelector('[data-companion-thread]') && ${sectionOf(alsoInReview)} === 'to-review'`, 3_000))) return `Review later on the last job in review did not close the thread (${await where()})`;
    // Read again at its end and left: Done today, its card Done; the other stays In review.
    await scrollChat(win, ctx.chat, 'top');
    if (!(await waitInPage(win, atTop(ctx.chat, `!!${card(toReview)}`), 3_000))) return 'the overview did not come back with the job’s card';
    await waitInPage(win, atTop(ctx.chat, `!!${card(toReview)}`), 3_000);
    await js(win, `${card(toReview)}.click()`);
    if (!(await waitInPage(win, isRead(toReview), 10_000))) return 'the job’s thread did not read it again at its end';
    if (!(await ctx.closeThread())) return 'the job’s thread did not close again';
    await scrollChat(win, ctx.chat, 'top');
    // Read with its change still uncommitted: To follow up; committed, Done today.
    if (!(await waitInPage(win, atTop(ctx.chat, `${sectionOf(toReview)} === 'to-follow-up' && ${card(toReview)}?.querySelector('[data-job-state]')?.innerText.trim() === 'Follow up'`), 3_000))) return `leaving the read job with pending work did not move it to To follow up (${await where()})`;
    await js(win, `window.__smoke.summaries.tidied(${JSON.stringify(toReview)})`);
    if (!(await waitInPage(win, atTop(ctx.chat, `${sectionOf(toReview)} === 'done-today' && ${card(toReview)}?.querySelector('[data-job-state]')?.innerText.trim() === 'Done'`), 3_000))) return `the job whose work cleared did not move to Done today (${await where()})`;
    if (!(await waitInPage(win, atTop(ctx.chat, inReview(alsoInReview, 'Fixed the redirect for SSO')), 3_000))) return `the other job did not stay In review (${await where()})`;
    // Done on the follow-up, in its thread's header, closes it on purpose.
    await scrollChat(win, ctx.chat, 'top');
    if (!(await waitInPage(win, atTop(ctx.chat, `!!${card(followUp)}`), 3_000))) return 'the follow-up’s card is gone from the overview';
    await js(win, `${card(followUp)}.click()`);
    if (!(await waitInPage(win, `!!${thread(followUp)}?.querySelector('[data-job-done]')`, 5_000))) return 'the follow-up’s thread has no Done';
    // Done is the sidebar's Done on its session: its toast with Undo, and the job follows its session. The only job to
    // follow up, so the thread closes. (The engine indexes no stand-in: the step sends what it would send back.)
    await js(win, `${thread(followUp)}.querySelector('[data-job-done]').click()`);
    const doneToast = "[...document.querySelectorAll('[data-quick-action-toast]')].at(-1)";
    if (!(await waitInPage(win, `${doneToast}?.innerText.startsWith('Done: ') && !!${doneToast}.querySelector('[data-toast-undo]')`, 3_000))) return 'Done in the thread showed no “Done: …” toast with Undo';
    if (!(await ctx.closeThread())) return 'the follow-up’s thread did not close';
    await js(win, `window.__smoke.summaries.flag(${JSON.stringify(followUp)}, true)`);
    if (!(await waitInPage(win, `${sectionOf(followUp)} === 'done-today'`, 5_000))) return `Done did not move the follow-up to Done today (${await where()})`;
    // Undo reopens its session, and the job is back where it belongs: To follow up, its changes still pending.
    await js(win, `${doneToast}.querySelector('[data-toast-undo]').click()`);
    await js(win, `window.__smoke.summaries.flag(${JSON.stringify(followUp)}, false)`);
    if (!(await waitInPage(win, `${sectionOf(followUp)} === 'to-follow-up'`, 5_000))) return `Undo did not bring the job back to To follow up (${await where()})`;
    // Marked Done elsewhere (the sidebar, the phone, another computer): the job goes to Done with no action here.
    await js(win, `window.__smoke.summaries.flag(${JSON.stringify(followUp)}, true)`);
    if (!(await waitInPage(win, `${sectionOf(followUp)} === 'done-today'`, 5_000))) return `the session marked Done elsewhere did not move its job to Done today (${await where()})`;
    return null;
  } finally {
    await js(win, 'window.__smoke.summaries.clear()');
  }
}

/**
 * A companion on another agent: with a Vibe profile added, New companion lists it with Mistral's mark; Vibey created on
 * it starts its session on that profile with its role, and Settings shows that agent and offers the look, which Vibe
 * runs in a fork of its own. Delete takes it away. Skipped without the demo's Vibe.
 */
async function runVibeCompanion(win: BrowserWindow, deps: CompanionsSmoke, beforeStarts: number, started: (id: string, folder: string) => void): Promise<string> {
  const vibe = deps.vibeProfile();
  if (!vibe) return 'ok: no Vibe profile to put a companion on (only with the demo\'s made-up Vibe)';
  const name = 'Vibey';
  const row = `document.querySelector('[data-sidebar-companions] [data-companion-row="${name}"]')`;
  try {
    if (!(await deps.paletteCommand('New companion', 'new-companion'))) return 'the palette did not run New companion… again';
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-dialog] [data-companion-name]')`, 3_000))) return 'New companion did not open again';
    await setFieldValue(win, '[data-companion-dialog] [data-companion-name]', name);
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-next]').click()`);
    const picker = `document.querySelector('[data-companion-dialog] [data-companion-profile]')`;
    if (!(await waitInPage(win, `!!${picker}`, 8_000))) return 'New companion offers no agent with a Vibe profile added';
    await js(win, `${picker}.click()`);
    const option = `document.querySelector('[role=listbox] [role=option]:has([data-companion-profile-mark="vibe"])')`;
    if (!(await waitInPage(win, `!!${option}`, 3_000))) return 'the agent list has no Vibe profile with Mistral\'s mark';
    const profileId = (await js(win, `${option}.dataset.optionValue`)) as string;
    await js(win, `${option}.click()`);
    if (!(await waitInPage(win, `${picker}.dataset.value === ${JSON.stringify(profileId)}`, 3_000))) return 'picking the Vibe profile did not take';
    await deps.shot('companion-new-vibe.png');
    // Next through the steps to Create.
    for (let i = 0; i < 4 && !(await js(win, `!!document.querySelector('[data-companion-dialog] [data-companion-save]')`)); i++) {
      await js(win, `document.querySelector('[data-companion-dialog] [data-companion-next]')?.click()`);
      await waitInPage(win, `!!document.querySelector('[data-companion-dialog] [data-companion-save]') || document.querySelector('[data-companion-dialog]')?.dataset.companionStep === '${i + 3}'`, 2_000);
    }
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-dialog] [data-companion-save]')`, 3_000))) return 'Next did not reach Create on Vibe';
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-save]').click()`);
    if (!(await waitInPage(win, `!document.querySelector('[data-companion-dialog]') && !!${row}`, 8_000))) return 'Create on Vibe did not show the companion in the sidebar';
    type Start = { kind: string; sessionId: string; cwd: string; appendSystem?: string; profileId?: string | null };
    const own = () => lines<Start>(deps.logs.starts).slice(beforeStarts).find((l) => l.kind === 'companion' && l.appendSystem?.includes(`You are ${name}`));
    if (!(await until(() => !!own(), 5_000))) return 'the Vibe companion’s session did not start';
    const start = own()!;
    started(start.sessionId, start.cwd);
    if (start.profileId !== profileId) return `the Vibe companion started on ${String(start.profileId)}, not its Vibe profile`;
    await js(win, `${row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
    if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-companion-edit]')`, 2_000))) return 'the Vibe companion’s row has no Edit…';
    await js(win, `document.querySelector('[role=menu] [data-companion-edit]').click()`);
    const card = `document.querySelector('[data-settings-page="companions"] [data-companion-settings]')`;
    // Edit… just after the New companion dialog closed can be lost while it settles: Settings' own nav then.
    if (!(await waitInPage(win, `!!${card}`, 3_000))) {
      const before = await js(win, `JSON.stringify({ settings: !!document.querySelector('[data-settings]'), page: document.querySelector('[data-settings-page]')?.dataset.settingsPage ?? null, dialog: !!document.querySelector('[role=dialog]'), menu: !!document.querySelector('[role=menu]') })`);
      deps.note?.(`Edit… did not open Settings › Companions at once: ${String(before)}`);
      await js(win, "document.querySelector('[data-settings]') || document.querySelector('[data-open-settings]')?.click()");
      if (await waitInPage(win, `!!document.querySelector('[data-settings-nav] [data-settings-section="companions"]')`, 3_000)) await js(win, `document.querySelector('[data-settings-nav] [data-settings-section="companions"]').click()`);
    }
    // Vibe runs the look on its own agent (a read-only fork), so Settings offers it; another agent's says it can't.
    if (!(await waitInPage(win, `${card}?.querySelector('[data-companion-settings-profile]')?.dataset.value === ${JSON.stringify(profileId)}`, 5_000))) {
      const seen = await js(win, `JSON.stringify({ cards: document.querySelectorAll('[data-companion-settings]').length, agent: ${card}?.querySelector('[data-companion-settings-profile]')?.dataset.value ?? null, text: ${card}?.innerText.slice(0, 200) ?? null })`);
      return `Settings does not show the Vibe profile as its agent (${String(seen)})`;
    }
    if (!(await js(win, `!!${card}.querySelector('[data-companion-work-mode="check-in"]:not([disabled])') && !${card}.querySelector('[data-companion-work-unavailable]')`))) return 'Settings does not offer Check in on Vibe, which runs the brief';
    await js(win, `document.querySelector('[data-close-settings]')?.click()`);
    await waitInPage(win, `!document.querySelector('[data-settings]')`, 3_000);
    await js(win, `${row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
    if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-companion-delete]')`, 2_000))) return 'the Vibe companion’s row has no Delete…';
    await js(win, `document.querySelector('[role=menu] [data-companion-delete]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-delete-confirm]')`, 2_000))) return 'Delete… did not ask first';
    await js(win, `document.querySelector('[data-companion-delete-confirm] [data-confirm]').click()`);
    if (!(await waitInPage(win, `!document.querySelector('[data-sidebar-companions]')`, 5_000))) return 'the Vibe companion did not go after Delete';
    return 'ok: Vibey on a Vibe profile (picked by its mark) started on it with its role, and Settings showed its agent and offered Check in';
  } finally {
    await js(win, `document.querySelector('[data-close-settings]')?.click()`).catch(() => {});
    vibe.remove();
  }
}

/**
 * The job tray just above the message box (board 17), in the column of the Activity card and the box (wide and
 * narrow): its left and right edges within 1px of both, nothing between it and the box, and no sideways scroll.
 */
async function trayPlace(win: BrowserWindow, deps: CompanionsSmoke, chat: string): Promise<string | null> {
  const [width, height] = win.getContentSize() as [number, number];
  const check = async (label: string): Promise<string | null> => {
    const r = (await js(
      win,
      `(() => { const tray = ${chat}.querySelector('[data-job-tray]'); const card = ${chat}.querySelector('[data-companion-activity]'); const box = tray?.nextElementSibling; const edges = (el) => { const b = el.getBoundingClientRect(); return [Math.round(b.left * 10) / 10, Math.round(b.right * 10) / 10, b.top, b.bottom]; }; const states = tray?.querySelector('[data-job-tray-states]'); return { tray: tray && edges(tray), card: card && edges(card), box: box && box.querySelector('textarea[data-composer]') ? edges(box) : null, inComposer: !!tray?.closest('[data-composer-area]'), sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth || (states ? states.scrollWidth > states.clientWidth + 1 : false) }; })()`,
    )) as { tray: number[] | null; card: number[] | null; box: number[] | null; inComposer: boolean; sideways: boolean };
    if (!r.tray || !r.card) return `${label}: no job tray or Activity card`;
    if (!r.inComposer || !r.box) return `${label}: the job tray is not just above the message box`;
    if (r.tray[3]! > r.box[2]! + 0.5) return `${label}: the job tray overlaps the message box (${r.tray.join(', ')} / ${r.box.join(', ')})`;
    for (const [what, other] of [['Activity card', r.card], ['message box', r.box]] as const) {
      if (Math.abs(r.tray[0]! - other[0]!) > 1 || Math.abs(r.tray[1]! - other[1]!) > 1) return `${label}: the job tray (${r.tray[0]}–${r.tray[1]}) is not in the ${what}'s column (${other[0]}–${other[1]})`;
    }
    if (r.sideways) return `${label}: the job tray scrolls sideways`;
    // The fade and "+n more" show only while something is below the list's bottom edge: never at its end, never when it fits.
    const fade = (await js(win, `(() => { const el = ${chat}.querySelector('[data-job-tray-scroll]'); if (!el) return null; return { below: el.scrollHeight - el.scrollTop - el.clientHeight > 2, faded: !!el.dataset.jobTrayFaded, more: !!${chat}.querySelector('[data-job-tray-more]') }; })()`)) as { below: boolean; faded: boolean; more: boolean } | null;
    if (fade && (fade.faded !== fade.below || (fade.more && !fade.below))) return `${label}: the job tray's fade does not follow what is below (${JSON.stringify(fade)})`;
    return null;
  };
  try {
    // Both widths are shot before a problem is reported, so the pictures show what went wrong.
    let problem: string | null = null;
    for (const [label, w] of [['wide', 1400], ['narrow', 720]] as const) {
      win.setContentSize(w, height);
      await settle(win);
      await deps.shot(`companion-job-tray-${label}.png`);
      problem ??= await check(label);
    }
    return problem;
  } finally {
    win.setContentSize(width, height);
    await settle(win);
  }
}

/**
 * The Activity card at the message box's width (wide and narrow, no sideways scroll), and its Started list: only the
 * active sessions by default, "N done hidden" in its heading, All for the done ones too. The worker it started goes idle
 * (done) here; the step closes it at the end anyway.
 */
async function activityFilterAndWidth(win: BrowserWindow, deps: CompanionsSmoke, activity: string, ownId: string, workerId: string, cwd: string): Promise<string | null> {
  const area = `document.querySelector('[data-current-session="${ownId}"]')`;
  const rowOf = (id: string) => `${activity}?.querySelector('[data-companion-activity-row="${id}"]')`;
  const [width, height] = win.getContentSize() as [number, number];
  const aligned = async (label: string) => {
    const r = (await js(
      win,
      `(() => { const f = ${area}.querySelector('[data-companion-activity-frame]').getBoundingClientRect(); const c = ${area}.querySelector('[data-composer-area] > div:not([data-composer-fade])').getBoundingClientRect(); return { f: [f.left, f.width], c: [c.left, c.width], sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth || ${activity}.scrollWidth > ${activity}.clientWidth }; })()`,
    )) as { f: [number, number]; c: [number, number]; sideways: boolean };
    if (Math.abs(r.f[0] - r.c[0]) > 1 || Math.abs(r.f[1] - r.c[1]) > 1) return `${label}: the Activity card (${r.f.join(', ')}) is not at the message box's place and width (${r.c.join(', ')})`;
    if (r.sideways) return `${label}: the Activity card scrolls sideways`;
    return null;
  };
  try {
    deps.host(workerId, cwd, 'idle');
    if (!(await waitInPage(win, `!${rowOf(workerId)} && ${activity}.querySelector('[data-companion-activity-count]')?.innerText.includes('1 done hidden')`, 5_000))) {
      return `the done session did not hide under Active (${String(await js(win, `${activity}?.querySelector('[data-companion-activity-sessions]')?.innerText ?? 'none'`))})`;
    }
    for (const [label, w] of [['wide', 1400], ['narrow', 720]] as const) {
      win.setContentSize(w, height);
      await js(win, `${activity}.querySelector('[data-companion-activity-filter="active"]').click()`);
      if (!(await waitInPage(win, `!${rowOf(workerId)}`, 3_000))) return 'Active did not hide the done session';
      const off = await aligned(label);
      if (off) return off;
      await deps.shot(`companion-activity-active-${label}.png`);
      await js(win, `${activity}.querySelector('[data-companion-activity-filter="all"]').click()`);
      if (!(await waitInPage(win, `!!${rowOf(workerId)} && !${activity}.querySelector('[data-companion-activity-count]').innerText.includes('hidden')`, 3_000))) return 'All did not show the done session';
      await deps.shot(`companion-activity-all-${label}.png`);
    }
    // Back to Active for the steps after.
    await js(win, `${activity}.querySelector('[data-companion-activity-filter="active"]').click()`);
    return null;
  } finally {
    win.setContentSize(width, height);
  }
}

/**
 * Editing a duty from its card (after the duty is saved): the card at rest and under the pointer, Edit opens the form
 * at What to do, the When chip opens it at When, and a skill that went (its folder renamed, then Test again) shows Not
 * found with Pick another skill, which opens the form with the skill picker: /smoke-notes is not in it, and it says why.
 * The skill comes back at the end, so the duty runs again for the brief.
 */
async function dutyEditChecks(win: BrowserWindow, deps: CompanionsSmoke, card: string, skillDir: string, into: (selector: string) => Promise<unknown>): Promise<string | null> {
  const duty = `${card}.querySelector('[data-companion-duty]')`;
  await into('[data-companion-duty]');
  if (!(await waitInPage(win, `!!${duty}?.querySelector('[data-companion-duty-edit]') && !!${duty}.querySelector('[data-companion-duty-menu]') && !!${duty}.querySelector('[data-companion-duty-chip="when"]') && ${duty}.querySelector('[data-companion-duty-chip="outcome"]')?.tagName === 'BUTTON'`, 3_000))) return 'the duty card has no Edit, ⋯ or chips to click';
  await deps.shotBoth('companion-duty-card');
  // Under the pointer: the card's tint deepens and its name is underlined.
  const rect = (await js(win, `(() => { const r = ${duty}.querySelector('[data-companion-duty-open]').getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + 6) }; })()`)) as { x: number; y: number };
  win.webContents.sendInputEvent({ type: 'mouseMove', x: rect.x, y: rect.y });
  if (!(await waitInPage(win, `${duty}.matches(':hover')`, 2_000))) return 'the pointer over the duty card did not hover it';
  await deps.shotBoth('companion-duty-card-hover');
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
  const form = `${card}.querySelector('[data-companion-duty-form="edit"]')`;
  const closeForm = async () => {
    await js(win, `${form}?.querySelector('[data-companion-duty-cancel]')?.click()`);
    return waitInPage(win, `!${form} && !!${duty}`, 3_000);
  };
  await js(win, `${duty}.querySelector('[data-companion-duty-edit]').click()`);
  if (!(await waitInPage(win, `!!${form} && ${form}.querySelector('[data-companion-duty-field-lit]')?.dataset.companionDutyField === 'sentence' && document.activeElement === ${form}.querySelector('textarea[data-companion-duty-sentence]') && !!${form}.querySelector('[data-companion-duty-name]')?.value`, 3_000))) return 'Edit did not open the filled-in form at What to do';
  await deps.shotBoth('companion-duty-edit');
  if (!(await closeForm())) return 'Cancel did not close the duty form';
  await js(win, `${duty}.querySelector('[data-companion-duty-chip="when"]').click()`);
  if (!(await waitInPage(win, `!!${form} && ${form}.querySelector('[data-companion-duty-field-lit]')?.dataset.companionDutyField === 'when' && ${form}.querySelector('[data-companion-duty-field="when"]').contains(document.activeElement)`, 3_000))) return 'the When chip did not open the form at When';
  await deps.shotBoth('companion-duty-edit-when');
  if (!(await closeForm())) return 'Cancel did not close the duty form';
  // The skill goes: Test again finds it Not found, and the card offers Pick another skill.
  // Out of the skills folder: a renamed folder inside it would still be found by its SKILL.md's name.
  const gone = join(dirname(dirname(skillDir)), 'smoke-notes-gone');
  renameSync(skillDir, gone);
  // A second skill to offer in its place, close by its first word.
  const other = join(dirname(skillDir), 'smoke-tasks');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'SKILL.md'), '---\nname: smoke-tasks\ndescription: Reads the smoke tasks.\n---\n\nList the tasks.\n');
  try {
    const line = `${card}.querySelector('[data-companion-source="smoke-notes"]')`;
    await js(win, `${line}.querySelector('[data-companion-source-open]').click()`);
    if (!(await waitInPage(win, `!!${line}?.querySelector('[data-companion-source-retest]')`, 3_000))) return 'the skill’s line did not open with Test again';
    await js(win, `${line}.querySelector('[data-companion-source-retest]').click()`);
    const pick = `${duty}?.querySelector('[data-companion-duty-pick-skill="smoke-notes"]')`;
    if (!(await waitInPage(win, `!!${pick} && ${duty}.querySelector('[data-companion-duty-problem]')?.innerText.includes('/smoke-notes not found') && !!${duty}.querySelector('[data-companion-duty-problem-why]')?.innerText`, 8_000))) return `a skill that went did not show Not found with Pick another skill (${String(await js(win, `${duty}?.innerText.slice(0, 400)`))})`;
    await js(win, `${line}.querySelector('[data-companion-source-open]').click()`);
    await into('[data-companion-duty]');
    await deps.shotBoth('companion-duty-not-found');
    await js(win, `${pick}.click()`);
    const picker = `document.querySelector('[data-companion-duty-skill-picker]')`;
    if (!(await waitInPage(win, `!!${form} && !!${picker} && !${picker}.querySelector('[data-companion-duty-skill-choice="smoke-notes"]') && !!${picker}.querySelector('[data-companion-duty-skill-choice="smoke-tasks"]') && ${picker}.innerText.includes('Closest') && ${picker}.innerText.includes('The closest there is /smoke-tasks') && !!${picker}.querySelector('[data-companion-duty-skill-filter]')`, 5_000))) return `Pick another skill did not open the picker without /smoke-notes and with why (${String(await js(win, `${picker}?.innerText.slice(0, 300)`))})`;
    await deps.shotBoth('companion-duty-skill-picker');
    await js(win, `${picker}.querySelector('[data-dialog-close], [aria-label="Close"]')?.click()`);
    if (!(await waitInPage(win, `!${picker}`, 3_000))) return 'the skill picker did not close';
    if (!(await closeForm())) return 'Cancel did not close the duty form';
  } finally {
    renameSync(gone, skillDir);
    rmSync(other, { recursive: true, force: true });
  }
  const line = `${card}.querySelector('[data-companion-source="smoke-notes"]')`;
  await js(win, `${line}.querySelector('[data-companion-source-open]').click()`);
  await waitInPage(win, `!!${line}?.querySelector('[data-companion-source-retest]')`, 3_000);
  await js(win, `${line}.querySelector('[data-companion-source-retest]').click()`);
  if (!(await waitInPage(win, `${line}?.dataset.companionSourceState === 'ok' && !${duty}.querySelector('[data-companion-duty-problem]')`, 8_000))) return 'the skill back in its folder did not work again';
  await js(win, `${line}.querySelector('[data-companion-source-open]').click()`);
  return null;
}

/**
 * GitHub's Repositories: the source starts on Its projects, Its projects and these takes an owner/name and refuses
 * anything else, and the row says it in short. A duty's sentence that names another repository offers to add it. Nothing
 * is run, so gh isn't either; the source is removed at the end.
 */
async function sourceReposChecks(win: BrowserWindow, deps: CompanionsSmoke, card: string, companionId: string, into: (selector: string) => Promise<unknown>): Promise<string | null> {
  const dialog = `document.querySelector('[data-companion-source-dialog]')`;
  const line = `${card}.querySelector('[data-companion-source="github"]')`;
  const short = `${line}?.querySelector('[data-companion-source-repos]')?.innerText.trim()`;
  await into('[data-companion-source-add]');
  await js(win, `${card}.querySelector('[data-companion-source-add]').click()`);
  if (!(await waitInPage(win, `!!${dialog}?.querySelector('[data-companion-source-builtin="github"]')`, 5_000))) return 'Add a source did not offer GitHub';
  await js(win, `${dialog}.querySelector('[data-companion-source-builtin="github"]').click()`);
  if (!(await waitInPage(win, `!!${dialog}?.querySelector('[data-companion-source-picked="github"]') && !${dialog}.querySelector('[data-companion-source-dialog-add]').disabled`, 5_000))) return 'GitHub was not picked in Add a source';
  await js(win, `${dialog}.querySelector('[data-companion-source-dialog-add]').click()`);
  if (!(await waitInPage(win, `!${dialog} && ${short} === 'Its projects'`, 8_000))) return `the GitHub source does not start on Its projects (${String(await js(win, `${line}?.innerText ?? 'no row'`))})`;
  await js(win, `${line}.querySelector('[data-companion-source-open]').click()`);
  if (!(await waitInPage(win, `${line}.querySelector('[data-companion-source-repos-choice="projects"]')?.getAttribute('aria-checked') === 'true' && !${line}.querySelector('[data-companion-source-repos-list]')`, 3_000))) return 'the GitHub source’s details do not have Repositories on Its projects';
  await js(win, `${line}.querySelector('[data-companion-source-repos-choice="named"]').click()`);
  if (!(await waitInPage(win, `!!${line}.querySelector('[data-companion-source-repo-input]')`, 3_000))) return 'Its projects and these did not show its list';
  const input = `[data-companion-settings="${companionId}"] [data-companion-source-repo-input]`;
  const add = () => js(win, `${line}.querySelector('[data-companion-source-repo-add]').click()`);
  await setFieldValue(win, input, 'teleport');
  await add();
  if (!(await waitInPage(win, `${line}.querySelector('[role=alert]')?.innerText.includes('owner/name')`, 3_000))) return 'a repository without an owner was not refused';
  await setFieldValue(win, input, 'https://github.com/Octo/Teleport/pulls');
  await add();
  if (!(await waitInPage(win, `!!${line}.querySelector('[data-companion-source-repo="octo/teleport"]') && ${short} === 'Its projects + 1'`, 5_000))) return `adding a repository by its link did not take (${String(await js(win, `${line}.innerText.slice(0, 300)`))})`;
  await into('[data-companion-source-repos-field]');
  await deps.shotBoth('companion-source-repositories');

  // A sentence with one more: the proposal offers to add it, and the offer goes once it is there.
  await into('[data-companion-duty-add]');
  await js(win, `${card}.querySelector('[data-companion-duty-add]').click()`);
  if (!(await waitInPage(win, `!!${card}.querySelector('[data-companion-duty-sentence-input]')`, 3_000))) return '+ Add duty did not open its box for the GitHub duty';
  await setFieldValue(win, `[data-companion-settings="${companionId}"] [data-companion-duty-sentence-input]`, 'every morning check GitHub for open PRs in octo/teleport and octo/second, and tell me');
  await js(win, `${card}.querySelector('[data-companion-duty-next]').click()`);
  const form = `${card}.querySelector('[data-companion-duty-form="new"]')`;
  const offer = `${form}?.querySelector('[data-companion-duty-add-repos]')`;
  if (!(await waitInPage(win, `${offer}?.dataset.companionDutyAddRepos === 'octo/second'`, 8_000))) return `the proposal does not offer to add octo/second alone (${String(await js(win, `${form}?.innerText.slice(0, 500) ?? 'no form'`))})`;
  await into('[data-companion-duty-add-repos]');
  await deps.shotBoth('companion-duty-add-repository');
  await js(win, `${offer}.querySelector('[data-companion-duty-add-repos-confirm]').click()`);
  if (!(await waitInPage(win, `!${offer} && ${short} === 'Its projects + 2'`, 5_000))) return 'Add it did not add the repository to the GitHub source';
  await js(win, `${form}.querySelector('[data-companion-duty-cancel]').click()`);

  await js(win, `${line}.querySelector('[data-companion-source-repos-choice="all"]').click()`);
  if (!(await waitInPage(win, `${short} === 'Reads all' && !!${line}.querySelector('[data-companion-source-repo="octo/second"]')`, 5_000))) return 'All I can access did not take, or lost the repositories that may be changed';
  await js(win, `${line}.querySelector('[data-companion-source-remove]').click()`);
  const confirm = `[...document.querySelectorAll('[data-companion-source-remove-confirm] button, button[data-companion-source-remove-confirm]')].find((b) => b.innerText.trim() === 'Remove')`;
  if (!(await waitInPage(win, `!!${confirm}`, 3_000))) return 'Remove on the GitHub source did not ask first';
  await js(win, `${confirm}.click()`);
  return (await waitInPage(win, `!${line}`, 5_000)) ? null : 'the GitHub source was not removed';
}

/**
 * How it works for you (#424, boards 11 to 23), on Smokey: set to Proactive; a `/` skill (a made-up one in the throwaway
 * project) added through Add a source, with its status line; a duty from one sentence, its proposal's fields and
 * reasons, Try it now's card while the duty is not live yet, then Save; the brief through the stand-in agent, with its
 * card and the duty's line; an event on Do it (its rule allowed from its hint) with its did-on-its-own card and the log
 * entry; then On demand, with what is below greyed out and not interactive.
 */
async function companionWorkChecks(win: BrowserWindow, deps: CompanionsSmoke, ctx: { name: string; row: string; ownId: string; projectPath: string }): Promise<string> {
  const skillDir = join(ctx.projectPath, '.claude', 'skills', 'smoke-notes');
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(join(skillDir, 'SKILL.md'), '---\nname: smoke-notes\ndescription: Reads the smoke notes for overdue tasks.\n---\n\nRead the notes and say what is overdue.\n');
  const card = `document.querySelector('[data-settings-page="companions"] [data-companion-settings]')`;
  const chat = `document.querySelector('[data-current-session="${ctx.ownId}"]')`;
  const openSettings = async () => {
    await js(win, `${ctx.row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
    if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-companion-edit]')`, 2_000))) return false;
    await js(win, `document.querySelector('[role=menu] [data-companion-edit]').click()`);
    return waitInPage(win, `!!${card}`, 5_000);
  };
  const into = (selector: string) => js(win, `${card}.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center' })`);
  try {
    if (!(await openSettings())) return 'Edit… did not open Settings › Companions for How it works for you';
    const companionId = String(await js(win, `${card}.dataset.companionSettings`));
    // The sticky index: Duties scrolls to its section and fills its pill.
    await js(win, `${card}.querySelector('[data-companion-settings-index-pill="duties"]').click()`);
    if (!(await waitInPage(win, `${card}.querySelector('[data-companion-settings-index-pill="duties"]')?.getAttribute('aria-current') === 'true'`, 3_000))) return 'the Duties pill in the index did not fill once clicked';

    // Proactive.
    await into('[data-companion-work]');
    await js(win, `${card}.querySelector('[data-companion-work-mode="proactive"]').click()`);
    if (!(await waitInPage(win, `${card}.querySelector('[data-companion-work]')?.dataset.companionWork === 'proactive' && ${card}.querySelector('[data-companion-work-details]')?.dataset.companionWorkDetails === 'on' && ${card}.querySelector('[data-companion-settings-status]')?.innerText.includes('Proactive')`, 5_000))) return 'Proactive did not take, or the header does not say it';

    // Limits are off for a new companion: every box unticked, its fields greyed out at the suggested values, and what
    // today used still shows. Ticking wake-ups turns that limit on at 6; unticking it is no limit again.
    await into('[data-companion-limits]');
    const limitBox = (key: string) => `${card}.querySelector('[data-companion-limit-on="${key}"]')`;
    const limitsOff = `['quiet', 'wakes', 'tokens'].every((k) => ${card}.querySelector('[data-companion-limit-on="' + k + '"]')?.getAttribute('aria-checked') === 'false') && ${card}.querySelector('[data-companion-limit-wakes]')?.disabled && ${card}.querySelector('[data-companion-limit-wakes]')?.value === '6' && ${card}.querySelector('[data-companion-limit-tokens]')?.value === '200' && /used today: \\d/.test(${card}.querySelector('[data-companion-used-wakes]')?.innerText ?? '') && /used today: \\d/.test(${card}.querySelector('[data-companion-used-tokens]')?.innerText ?? '')`;
    if (!(await waitInPage(win, limitsOff, 3_000))) return `a new companion's Limits are not all off with the suggested values and used today (${String(await js(win, `${card}.querySelector('[data-companion-limits]')?.innerText`))})`;
    await deps.shotBoth('companion-limits');
    await js(win, `${limitBox('wakes')}.click()`);
    if (!(await waitInPage(win, `${limitBox('wakes')}?.getAttribute('aria-checked') === 'true' && !${card}.querySelector('[data-companion-limit-wakes]')?.disabled`, 3_000))) return 'ticking Wake-ups did not turn that limit on';
    await js(win, `${limitBox('wakes')}.click()`);
    if (!(await waitInPage(win, limitsOff, 3_000))) return 'unticking Wake-ups did not make it no limit again';

    // A / skill through Add a source: its suggestion, then its line with its status.
    await into('[data-companion-source-add]');
    await js(win, `${card}.querySelector('[data-companion-source-add]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-source-dialog] [data-companion-source-input]') && !!document.querySelector('[data-companion-source-dialog] [data-companion-source-builtin="github"]')`, 5_000))) return 'Add a source did not open with its field and the built-ins';
    // The list is a combobox's listbox in a layer of its own: all of it on screen (or scrolling within it), never cut
    // off by the dialog. ↑/↓ move the highlight, Escape closes the list and leaves the dialog open, Enter picks.
    const sourceInput = `document.querySelector('[data-companion-source-dialog] [data-companion-source-input]')`;
    const key = (k: string) => js(win, `${sourceInput}?.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`);
    const listbox = `document.querySelector('[data-companion-source-suggestions]')`;
    // A skill it can't find: the warning with Reload skills, and Add anyway (not clicked: the engine's tests add one).
    await setFieldValue(win, '[data-companion-source-dialog] [data-companion-source-input]', '/not-installed-yet');
    const unknownNote = `document.querySelector('[data-companion-source-dialog] [data-companion-source-unknown="/not-installed-yet"]')`;
    const addButton = `document.querySelector('[data-companion-source-dialog] [data-companion-source-dialog-add]')`;
    if (!(await waitInPage(win, `!!${unknownNote} && ${unknownNote}.innerText.includes('No skill called /not-installed-yet found here') && !!${unknownNote}.querySelector('[data-companion-source-reload]') && ${addButton}.innerText.trim() === 'Add anyway' && !${addButton}.disabled`, 8_000))) return `an unknown skill did not offer Reload skills and Add anyway (${String(await js(win, `document.querySelector('[data-companion-source-dialog]')?.innerText.slice(0, 300)`))})`;
    await js(win, `${unknownNote}.querySelector('[data-companion-source-reload]').click()`);
    if (!(await waitInPage(win, `!!${unknownNote} && ${unknownNote}.querySelector('[data-companion-source-reload]')?.getAttribute('aria-busy') !== 'true'`, 8_000))) return 'Reload skills did not finish';
    await setFieldValue(win, '[data-companion-source-dialog] [data-companion-source-input]', '/');
    const unclipped = `(() => { const l = ${listbox}; const i = ${sourceInput}; if (!l || !i) return false; const r = l.getBoundingClientRect(); const last = l.lastElementChild.getBoundingClientRect(); const lastShown = last.bottom <= r.bottom + 1 || l.scrollHeight > l.clientHeight; return l.getAttribute('role') === 'listbox' && !document.querySelector('[data-companion-source-dialog]').contains(l) && r.top >= 0 && r.bottom <= innerHeight && lastShown && i.getAttribute('role') === 'combobox' && i.getAttribute('aria-expanded') === 'true' && i.getAttribute('aria-controls') === l.id && i.getAttribute('aria-activedescendant') === l.firstElementChild.id && l.firstElementChild.getAttribute('aria-selected') === 'true'; })()`;
    if (!(await waitInPage(win, unclipped, 8_000))) return `typing / did not show the skills as a combobox's list, all on screen (${String(await js(win, `JSON.stringify({ rect: ${listbox}?.getBoundingClientRect(), items: ${listbox}?.children.length, input: ${sourceInput}?.outerHTML.slice(0, 300) })`))})`;
    const count = Number(await js(win, `${listbox}.children.length`));
    await key('ArrowDown');
    const moved = count > 1 ? `${sourceInput}.getAttribute('aria-activedescendant') === ${listbox}.children[1].id && ${listbox}.children[1].getAttribute('aria-selected') === 'true'` : `${listbox}.children[0].getAttribute('aria-selected') === 'true'`;
    if (!(await waitInPage(win, moved, 2_000))) return '↓ did not move the highlight to the next suggestion';
    await key('ArrowUp');
    await key('ArrowUp');
    if (!(await waitInPage(win, `${sourceInput}.getAttribute('aria-activedescendant') === ${listbox}.children[${count - 1}].id`, 2_000))) return '↑ from the first suggestion did not wrap to the last';
    await key('Escape');
    if (!(await waitInPage(win, `!${listbox} && ${sourceInput}?.getAttribute('aria-expanded') === 'false' && !!document.querySelector('[data-companion-source-dialog]')`, 2_000))) return 'Escape did not close the list alone (the dialog should stay open)';
    await setFieldValue(win, '[data-companion-source-dialog] [data-companion-source-input]', '/smoke');
    const suggestion = `document.querySelector('[data-companion-source-suggestions] [data-companion-source-suggestion="smoke-notes"]')`;
    if (!(await waitInPage(win, `!!${suggestion} && ${suggestion}.innerText.includes('Reads the smoke notes') && ${suggestion}.getAttribute('aria-selected') === 'true'`, 8_000))) return `typing /smoke did not suggest the made-up skill with its description (${String(await js(win, `document.querySelector('[data-companion-source-dialog]')?.innerText.slice(0, 300)`))})`;
    await key('Enter');
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-source-dialog] [data-companion-source-picked="smoke-notes"]') && document.querySelector('[data-companion-source-dialog] [data-companion-source-dialog-add]')?.innerText.trim() === 'Add /smoke-notes'`, 3_000))) return 'Enter on the skill did not pick it with its details and Add /smoke-notes';
    await deps.shotBoth('companion-source-dialog');
    await js(win, `document.querySelector('[data-companion-source-dialog] [data-companion-source-dialog-add]').click()`);
    const line = `${card}.querySelector('[data-companion-source="smoke-notes"]')`;
    if (!(await waitInPage(win, `!document.querySelector('[data-companion-source-dialog]') && ${line}?.dataset.companionSourceState === 'ok' && ${line}.querySelector('[data-companion-source-status]')?.innerText.includes('Works') && ${card}.querySelector('[data-companion-sources-line]')?.innerText.startsWith('1 source')`, 8_000))) return `the skill did not show as a source that works (${String(await js(win, `${line}?.innerText ?? 'none'`))})`;

    // A duty from one sentence: the proposal's fields with why each, Try it now's card, not live until Save.
    await into('[data-companion-duty-add]');
    await js(win, `${card}.querySelector('[data-companion-duty-add], [data-companion-duty-example-add]').click()`);
    if (!(await waitInPage(win, `!!${card}.querySelector('[data-companion-duty-sentence-input]')`, 3_000))) return '+ Add duty did not open its box';
    await setFieldValue(win, `[data-companion-settings="${companionId}"] [data-companion-duty-sentence-input]`, 'check /smoke-notes every morning and tell me what is overdue');
    await js(win, `${card}.querySelector('[data-companion-duty-next]').click()`);
    const form = `${card}.querySelector('[data-companion-duty-form="new"]')`;
    const proposed = `!!${form} && ${form}.querySelector('[data-companion-duty-when]')?.dataset.companionDutyWhen === 'brief' && ${form}.querySelector('[data-companion-duty-sources]')?.dataset.companionDutySources === '1' && ${form}.querySelector('[data-companion-duty-outcome-choice="tell"]')?.getAttribute('aria-checked') === 'true' && !!${form}.querySelector('[data-companion-duty-name]')?.value`;
    if (!(await waitInPage(win, proposed, 8_000))) return `the proposal is not In the brief with /smoke-notes and Tell me (${String(await js(win, `${form}?.innerText.slice(0, 400) ?? 'no form'`))})`;
    const reasons = (await js(win, `[...${form}.querySelectorAll('[data-companion-duty-reason]')].map((r) => r.innerText)`)) as string[];
    if (!reasons.includes('from “every morning”') || !reasons.includes('“tell me” in your sentence') || !reasons.includes('only what it needs')) return `the proposal's reasons are ${JSON.stringify(reasons)}`;
    // The sentence's / list: the same combobox, in its own layer; ↓ moves and Escape closes the list, not Settings.
    await js(win, `${form}.querySelector('[data-companion-duty-edit-sentence]').click()`);
    const sentenceSel = `[data-companion-settings="${companionId}"] textarea[data-companion-duty-sentence]`;
    if (!(await waitInPage(win, `!!document.querySelector('${sentenceSel}')`, 3_000))) return 'Edit did not turn the sentence into its field';
    const sentence = `document.querySelector('${sentenceSel}')`;
    const sentenceList = `document.querySelector('[data-companion-duty-sentence-suggestions]')`;
    await setFieldValue(win, sentenceSel, 'check /smo');
    if (!(await waitInPage(win, `!!${sentenceList} && ${sentence}.getAttribute('role') === 'combobox' && ${sentence}.getAttribute('aria-controls') === ${sentenceList}.id && !!${sentenceList}.querySelector('[data-companion-duty-sentence-suggestion="smoke-notes"][aria-selected="true"]') && ${sentenceList}.getBoundingClientRect().bottom <= innerHeight`, 5_000))) return 'typing /smo in the sentence did not show /smoke-notes as a combobox’s list on screen';
    await js(win, `${sentence}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    if (!(await waitInPage(win, `!${sentenceList} && ${sentence}?.getAttribute('aria-expanded') === 'false' && !!${form}`, 2_000))) return 'Escape in the sentence did not close the list alone';
    await setFieldValue(win, sentenceSel, 'check /smoke-notes every morning and tell me what is overdue');
    await js(win, `${form}.querySelector('[data-companion-duty-try]').click()`);
    const tryBox = `${form}.querySelector('[data-companion-duty-try-box="found"]')`;
    if (!(await waitInPage(win, `!!${tryBox} && ${tryBox}.innerText.includes('Try run') && ${tryBox}.innerText.includes('One task is overdue') && ${form}.querySelector('[data-companion-duty-try]')?.innerText.includes('Try again')`, 8_000))) return `Try it now did not show what you would get (${String(await js(win, `${form}?.innerText.slice(-300)`))})`;
    if (!(await js(win, `${card}.querySelector('[data-companion-duties]')?.dataset.companionDuties === '0'`))) return 'the duty is live before Save';
    await into('[data-companion-duty-form]');
    await deps.shotBoth('companion-duty-try');
    await js(win, `${form}.querySelector('[data-companion-duty-save]').click()`);
    if (!(await waitInPage(win, `${card}.querySelector('[data-companion-duties]')?.dataset.companionDuties === '1' && !!${card}.querySelector('[data-companion-duty] [data-companion-duty-chips]')`, 5_000))) return 'Save did not make the duty live in the list';
    const dutyName = String(await js(win, `${card}.querySelector('[data-companion-duty]').dataset.companionDuty`));
    const editCheck = await dutyEditChecks(win, deps, card, skillDir, into);
    if (editCheck) return editCheck;
    const reposCheck = await sourceReposChecks(win, deps, card, companionId, into);
    if (reposCheck) return reposCheck;

    // An event on Do it: its rule hint, Allow, then the event: a did-on-its-own card and the log entry.
    await into('[data-companion-wakes-on]');
    const wake = `${card}.querySelector('[data-companion-wake="follow-up"]')`;
    await js(win, `${wake}.querySelector('[data-companion-wake-select]').click()`);
    if (!(await waitInPage(win, `[...document.querySelectorAll('[role=listbox] [role=option]')].some((o) => o.innerText.trim() === 'Do it')`, 3_000))) return 'When it happens offers no Do it under Proactive';
    await js(win, `[...document.querySelectorAll('[role=listbox] [role=option]')].find((o) => o.innerText.trim() === 'Do it').click()`);
    if (!(await waitInPage(win, `${wake}?.dataset.companionWakeAct === 'do' && ${wake}.querySelector('[data-companion-wake-doing]')?.innerText.includes('→ push to dev') && !!${wake}.querySelector('[data-companion-wake-hint="message_session"]')`, 5_000))) return 'Do it shows no → push to dev, or no hint for Message its sessions';
    await deps.shotBoth('companion-wakes-on');
    await js(win, `${wake}.querySelector('[data-companion-wake-allow]').click()`);
    if (!(await waitInPage(win, `!${wake}.querySelector('[data-companion-wake-hint]')`, 5_000))) return 'Allow on the hint did not allow Message its sessions';
    deps.fireEvent(companionId, 'follow-up');
    if (!(await waitInPage(win, `!!${card}.querySelector('[data-companion-did-entry]') && ${card}.querySelector('[data-companion-did-log]')?.innerText.includes('I asked the job to push its work to dev')`, 8_000))) return 'the event on Do it left no entry in What it did on its own';

    // The brief, through the stand-in agent: Run it now.
    await into('[data-companion-brief-run]');
    await js(win, `${card}.querySelector('[data-companion-brief-run]').click()`);
    // Today's own brief can have run already, so the button's end of work says this one is done.
    if (!(await waitInPage(win, `${card}.querySelector('[data-companion-brief-status]')?.innerText.startsWith('Last brief today') && ${card}.querySelector('[data-companion-brief-run]')?.getAttribute('aria-busy') !== 'true'`, 8_000))) return `Run it now left no Last brief line (${String(await js(win, `${card}.querySelector('[data-companion-brief-status]')?.innerText`))})`;

    // On demand: the brief, wake-ups, limits and duties greyed out and not interactive.
    await into('[data-companion-work]');
    await js(win, `${card}.querySelector('[data-companion-work-mode="on-demand"]').click()`);
    if (!(await waitInPage(win, `${card}.querySelector('[data-companion-work]')?.dataset.companionWork === 'on-demand' && ${card}.querySelector('[data-companion-work-details]')?.dataset.companionWorkDetails === 'off' && ${card}.querySelector('[data-companion-work-details]').inert && ${card}.querySelector('[data-companion-duties-frame]')?.inert && !!${card}.querySelector('[data-companion-work-off-line]')`, 5_000))) return 'On demand did not grey out the brief, wake-ups, limits and duties';
    await deps.shotBoth('companion-settings-how');
    await js(win, `document.querySelector('[data-close-settings]')?.click()`);
    await waitInPage(win, `!document.querySelector('[data-settings]')`, 3_000);

    // In its chat: the brief with its card and the duty's line, and the did-on-its-own card with Undo.
    await js(win, `${ctx.row}.click()`);
    // Proactive runs a brief at once when today's time has passed, before the duty exists: the one to check is the
    // brief from Run it now, with the duty's line, so each brief in the chat is tried.
    const brief = `[...(${chat}?.querySelectorAll('[data-companion-brief]') ?? [])].find((b) => !!b.querySelector('[data-companion-brief-item="pr"]') && b.querySelector('[data-companion-brief-duties]')?.innerText === ${JSON.stringify(`Duties: ${dutyName}, nothing new`)} && !!b.querySelector('[data-companion-brief-header]')?.innerText.startsWith('Brief · '))`;
    // The list renders only what is near its view: the brief is looked for at the end (the latest), then from the top.
    const briefFound = (await waitInPage(win, `(${scrollExpr(chat, 'end')}, !!${brief})`, 5_000)) || (await waitInPage(win, atTop(chat, `!!${brief}`), 3_000));
    if (!briefFound) return `the brief is not in its chat with its card, header and duty line (${String(await js(win, `[...(${chat}?.querySelectorAll('[data-companion-brief]') ?? [])].map((b) => b.innerText.slice(0, 200)).join(' | ') || 'none'`))})`;
    await js(win, `${brief}?.scrollIntoView({ block: 'center' })`);
    await deps.shotBoth('companion-brief');
    const did = `${chat}?.querySelector('[data-companion-card="did"]')`;
    if (!(await waitInPage(win, `(${scrollExpr(chat, 'end')}, !!${did} && !!${did}.querySelector('[data-companion-card-action="undo"]') && !!${did}.querySelector('[data-companion-card-action="stop"]'))`, 5_000))) return 'the did-on-its-own card with Undo and Stop doing this is not in its chat';
    return `ok: Settings read Who it is, Where it works, What it may do, How it works for you and Duties with a sticky index; Proactive took and the header said it; its Limits were all off with used today, and Wake-ups went on and off; Add a source offered Reload skills and Add anyway for a skill it could not find, listed the skills for / all on screen as a combobox, ↓ and ↑ moved and wrapped, Escape closed only the list, Enter picked the made-up /smoke-notes for /smoke and its line said Works; one sentence proposed a duty In the brief with /smoke-notes and Tell me, each with why, Try it now showed its card while the duty was not live, and Save made it live; its card's Edit opened the form at What to do and its When chip at When, and with its skill gone, Pick another skill opened the picker with /smoke-notes and why; Do it on an event showed → push to dev and a hint whose Allow set the rule, and the event left a did-on-its-own card with Undo and an entry in the log; Run it now wrote the brief with its card and "Duties: ${dutyName}, nothing new"; On demand greyed out the rest`;
  } finally {
    rmSync(join(ctx.projectPath, '.claude'), { recursive: true, force: true });
    await js(win, `document.querySelector('[data-close-settings]')?.click()`).catch(() => {});
  }
}
