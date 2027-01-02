import type { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { blockedResult, toCallToolResult, writeSessionUpdate } from '@seshboard/protocol/bridge';
import { scrollExpr } from './companionSmokeParts.ts';
import { setFieldValue, settle, until, waitInPage } from './pageDriver.ts';
import { pickPersonaInWizard, runPersonasChecks } from './personasSmoke.ts';

// The smoke step of companions (#424). Everything runs on stand-ins: the companion's own session and the session it
// starts are the engine's stand-in hosts (`stubQueueStarts`), so no prompt reaches an agent.

const js = (win: BrowserWindow, code: string) => win.webContents.executeJavaScript(code);

/** What the step needs from main. */
export interface CompanionsSmoke {
  outsideNotification(): boolean;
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
  /** `tell`: the open window reads its projects again when it comes and goes, for a step that looks at a list of them. */
  project(tell?: boolean): { path: string; remove(): void };
  /** Messages in a stand-in's conversation, as its agent would have written them (the engine's `smokeLive`). */
  live(sessionId: string, messages: Array<{ type: 'user' | 'assistant'; uuid: string; content: unknown; timestamp: string; isCompactSummary?: boolean }>): void;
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
  /** Turns Settings › General › Enable browser on or off. */
  setBrowser(on: boolean): void;
  /** Links that went to the system's browser (nothing really opens in a scripted run). */
  outside: string[];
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
 * thread, its sessions and what waits follow (`runCompanionReplies`). The companion stays for the next step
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
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-dialog] [data-companion-purpose]') && !${intro}`, 3_000))) return 'the companions card did not open New companion and go';
    await js(win, `[...document.querySelectorAll('[data-companion-dialog] button')].find((b) => b.innerText.trim() === 'Cancel')?.click()`);
    if (!(await waitInPage(win, `!document.querySelector('[data-companion-dialog]')`, 3_000))) return 'Cancel did not close New companion';
    if (!(await deps.paletteCommand('New companion', 'new-companion'))) return 'the palette did not run New companion…';
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-dialog] [data-companion-purpose]')`, 3_000))) return 'New companion did not open its dialog';
    // What is it for, first: Work on my projects by default. Personal leaves its projects up to you and offers a canvas.
    const purpose = (value: string) => `document.querySelector('[data-companion-dialog] [data-companion-purpose="${value}"]')`;
    if (!(await js(win, `${purpose('projects')}.getAttribute('aria-checked') === 'true' && !document.querySelector('[data-companion-dialog] [data-companion-back]')`))) return 'New companion does not start on Work on my projects, or has Back on its first step';
    await js(win, `${purpose('personal')}.click()`);
    if (!(await waitInPage(win, `${purpose('personal')}.getAttribute('aria-checked') === 'true'`, 2_000))) return 'picking Personal did not take';
    await deps.shotBoth('companion-new-purpose');
    for (let i = 0; i < 2; i++) {
      await js(win, `document.querySelector('[data-companion-dialog] [data-companion-next]').click()`);
      await waitInPage(win, `document.querySelector('[data-companion-dialog]')?.dataset.companionStep === '${i + 2}'`, 3_000);
    }
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-dialog] [data-companion-project-picker]') && !!document.querySelector('[data-companion-dialog] [data-companion-canvas-select]') && !document.querySelector('[data-companion-dialog] [data-companion-next]').disabled`, 3_000))) return 'Personal does not make its projects optional, or offers no canvas';
    await deps.shotBoth('companion-new-personal');
    for (let i = 0; i < 2; i++) {
      await js(win, `document.querySelector('[data-companion-dialog] [data-companion-back]').click()`);
      await waitInPage(win, `document.querySelector('[data-companion-dialog]')?.dataset.companionStep === '${2 - i}'`, 3_000);
    }
    await js(win, `${purpose('projects')}.click()`);
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-next]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-dialog] [data-companion-name]')`, 3_000))) return 'New companion’s Next did not go to its name';
    const suggested = (await js(win, `document.querySelector('[data-companion-dialog] [data-companion-name]').value`)) as string;
    if (!suggested) return 'New companion suggested no name';
    // Step 1 after the question, Who: a bad name holds up Next.
    const dialogStep = (n: number) => waitInPage(win, `document.querySelector('[data-companion-dialog]')?.dataset.companionStep === '${n + 1}'`, 3_000);
    const clickNext = () => js(win, `document.querySelector('[data-companion-dialog] [data-companion-next]').click()`);
    if (!(await dialogStep(1))) return 'New companion did not open on its first step';
    await setFieldValue(win, '[data-companion-dialog] [data-companion-name]', 'Big Smokey');
    if (!(await waitInPage(win, `document.querySelector('[data-companion-dialog] [data-companion-next]').disabled`, 2_000))) return 'a name with a space did not disable Next';
    await setFieldValue(win, '[data-companion-dialog] [data-companion-name]', name);
    const picked = await pickPersonaInWizard(win, deps);
    if (picked) return picked;
    if (!(await js(win, `!!document.querySelector('[data-companion-dialog] [data-companion-back]') && document.querySelector('[data-companion-dialog] [data-companion-steps]')?.innerText.replace(/\\s+/g, ' ').includes('Name › 3 Projects › 4 Look › 5 How much on its own › 6 How it works for you')`))) return `its name step has no Back, or the steps are not Name, Projects, Look, How much on its own, How it works for you (${String(await js(win, `document.querySelector('[data-companion-dialog] [data-companion-steps]')?.innerText`))})`;
    await deps.shotBoth('companion-new-who');
    await clickNext();
    // Step 2, Projects: the projects, the reach, the agent and its instructions.
    if (!(await dialogStep(2))) return 'Next did not go to step 2 (Projects)';
    await setFieldValue(win, '[data-companion-dialog] [data-companion-instructions]', 'Keep pull requests small.');
    // Only the ones I pick: Add project opens a list with a search field, and each pick is a row. Then back to All.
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
    const pickedRow = `document.querySelector('[data-companion-dialog] [data-companion-project-row=${JSON.stringify(JSON.stringify(pickedRoot)).slice(1, -1)}]')`;
    if (!(await waitInPage(win, `${pickedRow}?.innerText.includes(${JSON.stringify(projectName)}) && !!${pickedRow}.querySelector('[data-project-icon]')`, 3_000))) return `${projectName} has no row with its icon after a pick`;
    await js(win, `document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await waitInPage(win, `!document.querySelector('[data-project-multi-search]')`, 2_000);
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-dialog]')`, 1_000))) return 'Escape in the project picker closed New companion';
    await deps.shotBoth('companion-new-projects');
    // Its × takes it off again; with none left, Next waits and it is not back on All projects.
    await js(win, `${pickedRow}.querySelector('[data-chosen-remove]').click()`);
    if (!(await waitInPage(win, `!${pickedRow} && document.querySelector('[data-companion-dialog] [data-companion-project-none]')?.innerText.includes('at least one') && document.querySelector('[data-companion-dialog] [data-companion-projects="pick"]').getAttribute('aria-checked') === 'true' && document.querySelector('[data-companion-dialog] [data-companion-next]').disabled`, 3_000))) return 'removing the only project did not hold up Next, or went back to All projects';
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
    // Its body, from the pictures: a pick shows in the preview over them at once, then back to the one it was given.
    const bodyTile = (body: string) => `document.querySelector('[data-companion-dialog] [data-companion-body-option="${body}"]')`;
    const given = (await js(win, `document.querySelector('[data-companion-dialog] [data-companion-body]').dataset.companionBody`)) as string;
    await js(win, `${bodyTile('owl')}.click()`);
    if (!(await waitInPage(win, `${bodyTile('owl')}.getAttribute('aria-checked') === 'true' && !!document.querySelector('[data-companion-dialog] [data-companion-appearance="face"] [data-avatar-body="owl"]')`, 2_000))) return 'picking the owl did not show it as the companion’s face';
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-state-preview] summary').click()`);
    if (!(await waitInPage(win, `document.querySelectorAll('[data-companion-dialog] [data-companion-state-preview] [data-avatar-state]').length === 7`, 2_000))) return 'the body picker did not show every state';
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-state-preview]').scrollIntoView({ block: 'center' })`);
    await deps.shotBoth('companion-face-states');
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-state-preview] summary').click()`);
    if (await js(win, `(() => { const d = document.querySelector('[data-companion-dialog] form'); return d.scrollWidth > d.clientWidth + 1; })()`)) return 'step 3 scrolls sideways';
    await deps.shotBoth('companion-new-look');
    // Its colour: the whole list in the window, and the pick on every body at once.
    const colour = `document.querySelector('[data-companion-dialog] [data-companion-color]')`;
    const givenColour = (await js(win, `${colour}.dataset.companionColor`)) as string;
    const pickColour = async (value: string, shot = false) => {
      await js(win, `${colour}.click()`);
      if (!(await waitInPage(win, `!!document.querySelector('[data-select-list] [data-option-value="${value}"]')`, 2_000))) return `the colour list has no ${value}`;
      if (!(await js(win, `[...document.querySelectorAll('[data-select-list] [data-option-value]')].every((o) => { const r = o.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })`))) return 'the colour list runs out of the window';
      if (shot) await deps.shotBoth('companion-new-colour');
      await js(win, `document.querySelector('[data-select-list] [data-option-value="${value}"]').click()`);
      return (await waitInPage(win, `${colour}?.dataset.companionColor === '${value}'`, 2_000)) ? null : `picking ${value} did not take`;
    };
    const coloured = (await pickColour('gold', true)) ?? (await pickColour(givenColour));
    if (coloured) return coloured;
    await js(win, `${bodyTile(given)}.click()`);
    if (!(await waitInPage(win, `${bodyTile(given)}.getAttribute('aria-checked') === 'true'`, 2_000))) return 'its first body did not come back';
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
    if (!/Your persona, from the user:\n[^]*Say plainly what was not tested\.\n\nIt shapes how you write and the angle you take, never your rules/.test(started.appendSystem)) return 'the companion’s session did not get its persona';
    // Its own session sits in its row, not in the list.
    if (await js(win, `!!document.querySelector('[data-session-list] [data-session-id="${ownId}"]')`)) return 'the companion’s own session shows in the session list too';
    await js(win, `${row}.click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${ownId}"]')`, 5_000))) return 'its row did not open its session';
    // Its header names the companion with its mark, never its folder's id.
    const header = `document.querySelector('[data-current-session="${ownId}"] [data-companion-header]')`;
    const folderId = ownFolder.split(/[\\/]/).filter(Boolean).at(-1)!;
    if (!(await waitInPage(win, `${header}?.innerText.includes(${JSON.stringify(name)})`, 5_000))) return `its session's header does not name it (${JSON.stringify(await js(win, `${header}?.innerText`))})`;
    if (await js(win, `!!document.querySelector('[data-current-session="${ownId}"] [data-session-header-icon]')`)) return 'its session header still shows an icon';
    if (!(await waitInPage(win, `!!${header}?.querySelector('[data-avatar-size="64"]') && ${header}.innerText.includes('Idle') && ${row}.innerText.includes('Idle')`, 5_000))) return 'the companion header and row did not show Idle';
    await deps.shot('companion-header.png');
    // Its message box names the companion.
    const ownBox = `document.querySelector('[data-current-session="${ownId}"] textarea[data-composer]')`;
    if (!(await waitInPage(win, `${ownBox}?.placeholder === 'Message ${name}'`, 3_000))) return `its message box says ${JSON.stringify(await js(win, `${ownBox}?.placeholder`))}`;
    if (await js(win, `document.querySelector('[data-current-session="${ownId}"]').innerText.includes(${JSON.stringify(folderId)})`)) return 'its session shows its folder’s id';
    await deps.shot('companion-row.png');
    // Its face in the sidebar: a playful face by default, idle while nothing runs.
    if (!(await waitInPage(win, `${row}?.querySelector('[data-companion-avatar="face"]') && ${row}.dataset.companionFace === 'idle'`, 3_000))) return `its sidebar row has no idle face (${String(await js(win, `${row}?.dataset.companionFace`))})`;
    // Lively (the default): the row's face plays the idle loop too, as on its page. With Reduce motion on (as on the
    // macOS and Windows runners) faces stay still, so there is no loop to see.
    const reduced = await js(win, "matchMedia('(prefers-reduced-motion: reduce)').matches");
    if (!reduced && !(await waitInPage(win, `!!${row}?.querySelector('[data-companion-avatar="face"].companion-loop-idle.companion-loop-small')`, 3_000))) return `its sidebar row's face does not breathe (${String(await js(win, `${row}?.querySelector('[data-companion-avatar]')?.className`))})`;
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
    // The box still grows after the session opens, and the peek follows it every 400ms: wait until it stays clear of the
    // box for longer than that.
    const clear = `(() => {
      const parts = [...(${peek}?.querySelectorAll('[role=status], [data-companion-peek-body]') ?? [])].map((e) => e.getBoundingClientRect());
      const others = [...document.querySelectorAll('[data-composer-area], [data-composer-root], [data-composer-chips], [data-composer-root] button')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
      const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      if (!parts.length || !others.length || parts.some((p) => others.some((o) => hit(p, o)))) { window.__peekClearSince = null; return false; }
      window.__peekClearSince ??= performance.now();
      return performance.now() - window.__peekClearSince >= 600;
    })()`;
    await js(win, 'window.__peekClearSince = null');
    if (!(await waitInPage(win, clear, 5_000))) return `the peek covers the message box or its tray (${String(await js(win, `JSON.stringify([${peek}?.getBoundingClientRect(), document.querySelector('[data-composer-area]')?.getBoundingClientRect()])`))})`;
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
    const bar = `document.querySelector('[data-current-session="${workerId}"] [data-companion-started-by="${name}"]')`;
    if (!(await waitInPage(win, `!!${bar}`, 5_000))) return 'the started session does not say Started by the companion';
    if (!(await waitInPage(win, `${row}?.innerText.includes('1 running')`, 5_000))) return `the companion’s row did not count its working session (${String(await js(win, `${row}?.innerText`))})`;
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
    // A mention of it on a computer that isn't there (any more) goes to nobody: an error, with the words still in the box.
    await setFieldValue(win, box, `@${name}@gone-mac Fix the build`);
    await js(win, `document.querySelector('[data-current-session="${workerId}"] [data-composer-submit]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${workerId}"] [data-action-error]')?.innerText.includes('@${name}@gone-mac')`, 5_000))) return 'a mention of a computer that is not there gave no error';
    if (!(await js(win, `document.querySelector('${box}').value.startsWith('@${name}@gone-mac')`)) || sendsToWorker() !== workerSends) return "a mention of a computer that is not there went to the session's own agent";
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
    await js(win, `document.querySelector('[data-current-session="${workerId}"] [data-companion-crumb-home]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${ownId}"]')`, 5_000))) return 'the crumb did not open the companion’s chat';
    if (!(await standsAt(win, ownId, workerId, 'running'))) return `the started session is not running in Overview (${String(await js(win, overviewState(ownId, workerId)))})`;
    if (!(await toMessages(win, ownId))) return 'Messages did not open after Overview';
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
    if (!(await companionTab(win, ownId, 'overview')) || !(await waitInPage(win, `${overviewState(ownId, orchestratorId)} !== null`, 5_000))) return 'the orchestrator did not show in Overview';
    if (!(await toMessages(win, ownId))) return 'Messages did not open after the orchestrator';

    // Settings › Companions from Edit…: a rule that allows starting sessions, then a start goes without a card.
    await js(win, `${row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
    if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-companion-edit]')`, 2_000))) return 'its row has no Edit… in its menu';
    await js(win, `document.querySelector('[role=menu] [data-companion-edit]').click()`);
    const settingsCard = `document.querySelector('[data-settings-page="companions"] [data-companion-settings]')`;
    if (!(await waitInPage(win, `!!${settingsCard}`, 5_000))) return 'Edit… did not open Settings › Companions';
    if (!(await js(win, `${settingsCard}.querySelector('[data-companion-work]')?.dataset.companionWork === 'on-demand' && ${settingsCard}.querySelector('[data-companion-work-details]')?.dataset.companionWorkDetails === 'off'`))) return 'a new companion does not work On demand, with the brief and events folded, in Settings';
    const chosen = await chosenProjectChecks(win, deps, settingsCard);
    if (chosen) return chosen;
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
    if (!deps.outsideNotification()) return 'opening a companion silenced another chat';
    const headerError = await companionHeaderChecks(win, deps, { name, ownId, project: project.path, beforeTools, ids: viewIds, onRail });
    if (headerError) return headerError;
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

    // The thread of the sessions it started, and what waits.
    const replies = await runCompanionReplies(win, deps, { name, row, ownId, ownFolder, projectPath: project.path, first: workerId, second: allowedId, third: orchestratorId });
    if (!replies.startsWith('ok')) return replies;

    handed = { project, name, row, beforeStarts, ownId, ownFolder, workerId, orchestratorId, allowedId, viewIds, vibeId: '', vibeFolder: '' };
    pendingCompanion = handed;
    return `ok: the sidebar card opened New companion; its chat's header named it without an icon and its box said Message Smokey; its face slept, asked with the badge (no animation with reduced motion), peeked from another session, hid under Do not disturb and opened its question; Look went to Plain initial and back; the project picker searched and picked; New companion's five steps (Name, Projects with its Reach and warning, Look, How much on its own, How it works for you with Check in and the brief by default) created Smokey with its role and persona, Back kept its name and step 4 offered three presets; its row opened its session; start_session asked on a card and started a session that says Started by Smokey, counted on its row; @ in that session offered Smokey, and @Smokey there showed the question, "is on it", then its answer in its 24px box in its colour, with no prompt to that session's agent; Open led back; Overview showed it working; Brief now left two suggestions, Never and Start answered them; start_orchestrator asked and started one; Show on the rail pinned its face under the rail's Companions item and its menu there unpinned it; Settings showed the no-rules hint and Ask me every time, an added Allow rule showed Custom, the next start had no card, and the rule said when it applied; the presets set and removed their rules, never Allow on what always asks, and Dismiss put the hint away; Reach Anywhere warned, showed its badge once saved, and went back to Its projects; Delete automation offered no Allow; ${replies.slice(4)}`;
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
 * Personas (#560) on the companion `runCompanionsStep` made, which linked to the built-in Tester in New companion.
 * Leaves the companion for the next step.
 */
export async function runPersonasStep(win: BrowserWindow, deps: CompanionsSmoke): Promise<string> {
  if (!pendingCompanion) return 'failed: needs the companion of the step before it (run both with --only "companions:")';
  return runPersonasChecks(win, deps, pendingCompanion.name, pendingCompanion.row);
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
 * `seshboard://companion?name=…&message=…` (its name in other case) opens its chat with the message in its box, never
 * sent; an unknown name says why. Quick start lists it under Companions, after Actions, and picking it opens its view
 * in the main window. Leaves the view and empties the box after.
 */
async function companionLinkChecks(win: BrowserWindow, deps: CompanionsSmoke, ctx: { name: string; ownId: string }): Promise<string | null> {
  const { name, ownId } = ctx;
  const panel = `document.querySelector('[data-companion-header="${name}"]')`;
  const box = `document.querySelector('[data-current-session="${ownId}"] textarea[data-composer]')`;
  await deps.home();
  const message = 'Hello from a link';
  deps.openLink(`seshboard://companion?name=${name.toLowerCase()}&message=${encodeURIComponent(message)}`);
  if (!(await waitInPage(win, `!!${panel} && ${box}?.value === ${JSON.stringify(message)}`, 8_000))) return `the companion link did not open its view with the message in its box (${String(await js(win, `${box}?.value`))})`;
  // The cursor in its box, at the end of the message, so you can go on typing.
  if (!(await waitInPage(win, `document.activeElement === ${box} && ${box}.selectionStart === ${message.length}`, 3_000))) return `the companion link did not put the cursor at the end of its box (focus on ${String(await js(win, 'document.activeElement?.tagName'))})`;
  await setFieldValue(win, `[data-current-session="${ownId}"] textarea[data-composer]`, '');
  await deps.home();
  // Without a message too, from the rail's face and from a link.
  deps.openLink(`seshboard://companion?name=${name}`);
  if (!(await waitInPage(win, `!!${panel} && document.activeElement === ${box}`, 8_000))) return 'a companion link without a message did not put the cursor in its box';
  await deps.home();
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
  await deps.home();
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

async function companionHeaderChecks(win: BrowserWindow, deps: CompanionsSmoke, ctx: { name: string; ownId: string; project: string; beforeTools: number; ids: string[]; onRail: string }): Promise<string | null> {
  const { name, ownId, project } = ctx;
  const panel = `document.querySelector('[data-current-session="${ownId}"] [data-companion-header="${name}"]')`;
  if (!(await waitInPage(win, `!!${panel}?.querySelector('[data-avatar-size="64"]') && !!document.querySelector('[data-current-session="${ownId}"] [data-companion-tabs]') && !!document.querySelector('[data-session-list]') && !document.querySelector('[data-companion-panel]') && ${ctx.onRail}.dataset.selected === 'true'`, 5_000))) return 'the rail did not open the same header beside Sessions';
  // Brief now leaves two suggestions under Needs your look; Never dismisses one, Start sends the other to it.
  const dialog = `document.querySelector('[role=menu]:has([data-companion-look-now])')`;
  if (!(await companionTab(win, ownId, 'waiting'))) return 'Waiting on you did not open for Brief now';
  const suggestions = `document.querySelectorAll('[data-current-session="${ownId}"] [data-waiting-kind="suggestion"]')`;
  const suggestion = `document.querySelector('[data-current-session="${ownId}"] [data-waiting-kind="suggestion"] [data-companion-suggestion]')`;
  /** Its first suggestion, open: with its buttons. */
  const openSuggestion = async () => {
    await js(win, `if (!${suggestion}) ${suggestions}[0]?.querySelector('[data-waiting-row]').click()`);
    return waitInPage(win, `!!${suggestion}`, 3_000);
  };
  await js(win, `${panel}.querySelector('[data-companion-menu]').click()`);
  if (!(await waitInPage(win, `!!${dialog}?.querySelector('[data-companion-look-now]')`, 3_000))) return 'Activity did not offer Brief now';
  await js(win, `${dialog}.querySelector('[data-companion-look-now]').click()`);
  if (!(await waitInPage(win, `${dialog}?.innerText.includes('1K tokens') && ${suggestions}.length === 2`, 8_000))) return 'Brief now left no two suggestions with the brief’s tokens';
  await deps.shot('companion-activity.png');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  if (!(await waitInPage(win, `!${dialog}`, 3_000))) return 'Esc did not close Activity';
  if (!(await openSuggestion())) return 'a suggestion under Needs your look did not open';
  await js(win, `${suggestion}.querySelector('[data-companion-suggestion-never]').click()`);
  if (!(await waitInPage(win, `${suggestions}.length === 1`, 5_000))) return 'Never did not put the suggestion away';
  const sendsBefore = lines<{ kind: string; sessionId: string }>(deps.logs.starts).filter((l) => l.kind === 'send' && l.sessionId === ownId).length;
  if (!(await openSuggestion())) return 'the second suggestion did not open';
  await js(win, `${suggestion}.querySelector('[data-companion-suggestion-start]').click()`);
  const startedIt = await until(() => lines<{ kind: string; sessionId: string; text?: string }>(deps.logs.starts).filter((l) => l.kind === 'send' && l.sessionId === ownId).length > sendsBefore, 5_000);
  if (!startedIt || !lines<{ kind: string; sessionId: string; text?: string }>(deps.logs.starts).filter((l) => l.kind === 'send' && l.sessionId === ownId).at(-1)!.text?.includes('Start this, which you suggested')) return 'Start did not send the suggestion to the companion';
  if (!(await waitInPage(win, `!${suggestions}.length`, 5_000))) return 'the started suggestion stayed';
  const toolsChecked = await companionToolsChecks(win, deps, ownId, project);
  if (toolsChecked) return toolsChecked;
  // Its question, inline in its chat: Allow folds it to one line.
  if (!(await toMessages(win, ownId))) return 'Messages did not open for the approval question';
  const startsBefore = lines<{ sessionId: string; tool: string }>(deps.logs.tools).slice(ctx.beforeTools).filter((a) => a.sessionId === ownId && a.tool === 'start_orchestrator').length;
  deps.tool(ownId, 'start_orchestrator', { project, goal: 'A second smoke run' });
  const inline = `document.querySelector('[data-current-session="${ownId}"] [data-companion-question]')`;
  if (!(await waitInPage(win, `!!${inline}?.querySelector('[data-permission-allow]') && ${inline}.getAttribute('role') === 'group' && !document.querySelector('[data-current-session="${ownId}"] [data-permissions]')`, 8_000))) return 'its question did not show as one inline card in its chat';
  await js(win, `${inline}.querySelector('[data-permission-allow]').click()`);
  if (!(await waitInPage(win, `!${inline} && !!document.querySelector('[data-current-session="${ownId}"] [data-companion-question-answered="allowed"]')`, 8_000))) return 'Allow on the inline card did not fold it to one line';
  const started = lines<{ sessionId: string; tool: string; result: { text: string } }>(deps.logs.tools).slice(ctx.beforeTools).filter((a) => a.sessionId === ownId && a.tool === 'start_orchestrator')[startsBefore];
  const second = started ? (/as session (\S+)\./.exec(started.result.text)?.[1] ?? '') : '';
  if (second) ctx.ids.push(second);
  await deps.shotBoth('companion-header');
  // A session in Overview opens it, and its crumb leads back.
  if (!(await companionTab(win, ownId, 'overview'))) return 'Overview did not open';
  const opener = `document.querySelector('[data-current-session="${ownId}"] [data-overview-card="sessions"] [data-session-open]')`;
  if (!(await waitInPage(win, `!!${opener}`, 3_000))) return 'no sessions in Overview';
  const job = (await js(win, `${opener}.dataset.sessionOpen`)) as string;
  await js(win, `${opener}.click()`);
  const crumb = `document.querySelector('[data-current-session="${job}"] [data-companion-crumb-home]')`;
  if (!(await waitInPage(win, `${crumb}?.innerText.includes("${name}")`, 5_000))) return 'the session has no companion crumb';
  await js(win, `${crumb}.click()`);
  if (!(await waitInPage(win, `!!${panel}`, 5_000))) return 'the crumb did not go back to the companion';
  if (!(await toMessages(win, ownId))) return 'Messages did not open after the crumb';
  return null;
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
    return `ok: the session ${name} started finished and waited in Waiting for you with ${name}’s face, Mark as read and unread worked on it, ${name}’s row said New reply, and named the session when it asked for something; the line opened its thread at the question, focused, Yes answered the session from there and the card folded to "Answered · hh:mm"`;
  } finally {
    await js(win, 'window.__smoke.summaries.clear()');
  }
}

/**
 * A job's question where the companion flags it: the sidebar's "needs you" line opens the companion's chat with the
 * job’s question focused. Yes and Send answer the session and fold the card.
 */
async function answerFromThread(win: BrowserWindow, deps: CompanionsSmoke, ids: { name: string; ownId: string; workerId: string; needs: string }): Promise<string | null> {
  const { ownId, workerId, needs } = ids;
  const chat = `document.querySelector('[data-current-session="${ownId}"]')`;
  const thread = `${chat}?.querySelector('[data-companion-thread]')`;
  const question = `${thread}?.querySelector('[data-job-question]')`;
  await js(win, `${needs}.click()`);
  if (!(await waitInPage(win, `!!${question} && ${question}.innerText.includes('Widen the dialogs too?')`, 8_000)))
    return `the line did not open the job's thread at its question (open: ${String(await js(win, `[...document.querySelectorAll('[data-current-session]')].map((e) => e.dataset.currentSession).join(', ')`))}, thread: ${String(await js(win, `!!${thread}`))})`;
  if (!(await waitInPage(win, `!!document.activeElement?.closest('[data-job-question]')`, 3_000))) return `the question card did not take focus (${String(await js(win, `document.activeElement?.outerHTML.slice(0, 120)`))})`;
  await deps.shotBoth('companion-job-question');
  // The session's own view keeps its card: the job's session is not what opened.
  if (await js(win, `!!document.querySelector('[data-current-session="${workerId}"]')`)) return 'the line opened the session instead of the thread';
  // Answer from the thread: the session's own call, so the stand-in works again and its request goes everywhere.
  await js(win, `${question}.querySelector('[data-question-option="Yes"]').click()`);
  await waitInPage(win, `!${question} || !${question}.querySelector('button[type="submit"]')?.disabled`, 2_000);
  await js(win, `${question}?.querySelector('button[type="submit"]')?.click()`);
  if (!(await waitInPage(win, `!${question} && [...(${thread}?.querySelectorAll('[data-companion-question-answered]') ?? [])].some((e) => /^Answered · \\d\\d:\\d\\d$/.test(e.innerText.trim()))`, 5_000)))
    return `answering in the thread did not fold the card to one line (${JSON.stringify(await js(win, `${thread}?.querySelector('[data-job-question], [data-companion-question-answered]')?.innerText ?? 'none'`))})`;
  if (!(await toMessages(win, ownId))) return 'Messages did not come back after answering';
  return null;
}

/** A companion's chat with one of its three views in front. */
async function companionTab(win: BrowserWindow, ownId: string, tab: 'messages' | 'waiting' | 'overview'): Promise<boolean> {
  const button = `document.querySelector('[data-current-session="${ownId}"] [data-companion-tab="${tab}"]')`;
  if (!(await waitInPage(win, `!!${button}`, 5_000))) return false;
  await js(win, `${button}.click()`);
  return waitInPage(win, `${button}?.getAttribute('aria-selected') === 'true'`, 3_000);
}

/** Messages, with no thread open over it or beside it. */
async function toMessages(win: BrowserWindow, ownId: string): Promise<boolean> {
  const chat = `document.querySelector('[data-current-session="${ownId}"]')`;
  if (!(await companionTab(win, ownId, 'messages'))) return false;
  await js(win, `${chat}?.querySelector('[data-companion-thread-close]')?.click()`);
  return waitInPage(win, `!${chat}?.querySelector('[data-companion-thread]') && !!${chat}?.querySelector('[data-chat-column]')?.offsetWidth`, 3_000);
}

/** The state Overview gives one of its sessions: its row's while it is alive, `done` under Done today. */
const overviewState = (ownId: string, id: string) =>
  `(document.querySelector('[data-current-session="${ownId}"] [data-overview-card="sessions"] [data-session-row="${id}"] [data-job-state]')?.dataset.jobState ?? (document.querySelector('[data-current-session="${ownId}"] [data-overview-done="${id}"]') ? 'done' : null))`;

/** Waits until Overview gives a session that state, then goes back to Messages. */
async function standsAt(win: BrowserWindow, ownId: string, id: string, state: string): Promise<boolean> {
  if (!(await companionTab(win, ownId, 'overview'))) return false;
  return waitInPage(win, `${overviewState(ownId, id)} === '${state}'`, 5_000);
}

/** The left and right edges of the first element `expr` gives, in whole pixels, or null when it isn't laid out. */
export const edgesOf = (win: BrowserWindow, expr: string) => js(win, `(() => { const r = ${expr}?.getBoundingClientRect(); return r?.width ? [Math.round(r.left), Math.round(r.right)] : null; })()`) as Promise<[number, number] | null>;

/**
 * A thread that takes the place of Messages is the same column: what is in it and its message box have the edges the
 * messages of Messages have, filling a wide window and in a narrow one. Null when it worked, else what is off.
 */
async function checkThreadColumn(win: BrowserWindow, deps: CompanionsSmoke, at: { chat: string; thread: string; ownId: string; openThread(): Promise<boolean> }): Promise<string | null> {
  const [width, height] = win.getContentSize() as [number, number];
  // A pane of about 400px, as beside a wide side panel: the window itself doesn't go that narrow by hand.
  const [minWidth, minHeight] = win.getMinimumSize() as [number, number];
  win.setMinimumSize(500, minHeight);
  const over = `['full', 'replace'].includes(${at.thread}?.dataset.companionThreadMode)`;
  try {
    for (const [size, wide] of [['wide', 1900], ['narrow', 504]] as const) {
      win.setContentSize(wide, height);
      if (!(await toMessages(win, at.ownId))) return `Messages did not open in a ${size} window`;
      const message = `${at.chat}?.querySelector('[data-chat-column] [data-transcript-item]')`;
      if (!(await waitInPage(win, `!!${message}?.offsetWidth`, 3_000))) return `Messages shows none in a ${size} window`;
      await settle(win);
      const messages = await edgesOf(win, message);
      await deps.shotBoth(`companion-column-messages-${size}`);
      if (!(await at.openThread())) return `the thread did not open in a ${size} window`;
      if (!(await js(win, over))) await js(win, `${at.thread}.querySelector('[data-panel-size="full"]').click()`);
      if (!(await waitInPage(win, over, 3_000))) return `the thread did not take the place of Messages in a ${size} window`;
      await settle(win);
      for (const part of ['[data-thread-item]', '[data-companion-thread-composer] [data-composer-card]']) {
        const edges = await edgesOf(win, `${at.thread}?.querySelector('${part}')`);
        if (!messages || !edges || Math.abs(edges[0] - messages[0]) > 1 || Math.abs(edges[1] - messages[1]) > 1) return `in a ${size} window the thread's ${part} runs from ${String(edges)}, Messages from ${String(messages)}`;
      }
      await deps.shotBoth(`companion-column-thread-${size}`);
    }
    return null;
  } finally {
    win.setContentSize(width, height);
    win.setMinimumSize(minWidth, minHeight);
    await toMessages(win, at.ownId);
  }
}

/**
 * The three sessions a companion started from one request, in its thread: the reports on them, where each stands, a
 * session's own conversation and what you send it from there (words, a picture, Steer, Send now, its queue), a reply to
 * the companion, a question it asks (once, in your own words, taken back, put off, a choice), and their review.
 */
async function runCompanionReplies(win: BrowserWindow, deps: CompanionsSmoke, ids: { name: string; row: string; ownId: string; ownFolder: string; projectPath: string; first: string; second: string; third: string }): Promise<string> {
  const { name, row, ownId, first, second, third } = ids;
  if (!first || !second || !third) return 'replies need three sessions the companion started';
  type Sent = { kind: string; sessionId: string; text?: string; from?: string; delivery?: string };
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
  const doneReply = 'The redirect fix is done.';
  deps.live(ownId, [
    opening,
    ...startCall(first, 'Fix the smoke redirect'),
    ...startCall(second, 'Allowed by a rule'),
    ...startCall(third, 'A second smoke run'),
    record('assistant', [{ type: 'text', text: 'Started all three.' }]),
    record('user', updateFor(first)),
    record('assistant', [{ type: 'text', text: doneReply }]),
    record('user', updateFor(second)),
    record('assistant', [{ type: 'text', text: 'The second one finished too.' }]),
  ]);
  // The first job's own conversation, as its agent would have written it: its thread shows the session itself.
  // One of its calls was stopped, with scripts in pages off: the thread has the card, as the session itself does.
  deps.live(first, [
    record('user', 'Fix the smoke redirect.'),
    record('assistant', [{ type: 'text', text: 'I fixed the redirect in sso/redirect.ts.' }]),
    record('assistant', [{ type: 'tool_use', id: 'toolu_smoke_stopped', name: 'mcp__browser__evaluate', input: { script: 'document.title' } }]),
    record('user', [{ type: 'tool_result', tool_use_id: 'toolu_smoke_stopped', content: toCallToolResult(blockedResult('scripts-off')).content, is_error: true }]),
  ]);
  const chat = `document.querySelector('[data-current-session="${ownId}"]')`;
  const column = `${chat}?.querySelector('[data-chat-column]')`;
  const foot = `${column}?.querySelector('[data-message-of^="${opening.uuid}"] [data-thread-foot]')`;
  const thread = `${chat}?.querySelector('[data-companion-thread]')`;
  const threadBox = `[data-current-session="${ownId}"] [data-companion-thread] textarea[data-composer]`;
  const box = `document.querySelector('${threadBox}')`;
  const submit = `${thread}?.querySelector('[data-composer-submit]')`;
  /** The thread of the request, on its own messages. */
  const openThread = async (): Promise<boolean> => {
    if (!(await companionTab(win, ownId, 'messages'))) return false;
    if (!(await js(win, `!!${thread}`))) {
      if (!(await waitInPage(win, atTop(column, `!!${foot}?.querySelector('[data-thread-replies]')`), 5_000))) return false;
      await js(win, `${foot}.querySelector('[data-thread-replies]').click()`);
    }
    if (!(await waitInPage(win, `!!${thread}`, 3_000))) return false;
    await js(win, `${thread}.querySelector('[data-thread-session-back]')?.click()`);
    return waitInPage(win, `!!${thread}?.querySelector('[data-thread-root]')`, 3_000);
  };
  /** A session's own conversation, inside the thread. */
  const openSession = async (id: string): Promise<boolean> => {
    if (!(await openThread())) return false;
    await js(win, `${thread}.querySelector('[data-started-list] [data-session-open="${id}"]').click()`);
    return waitInPage(win, `${thread}?.querySelector('[data-thread-session]')?.dataset.threadSession === '${id}' && !!${thread}.querySelector('[data-job-thread-session="${id}"]')`, 3_000);
  };
  const itemWith = (words: string) => `[...(${thread}?.querySelectorAll('[data-thread-item]') ?? [])].some((el) => el.innerText.includes(${JSON.stringify(words)}))`;
  const [width, height] = win.getContentSize() as [number, number];
  try {
    win.setContentSize(1500, height);
    await js(win, `${row}.click()`);
    if (!(await companionTab(win, ownId, 'messages'))) return 'its chat has no Messages tab';
    // More than three when the step before it left one that no call in this conversation started: it joins the thread of the last answer.
    if (!(await waitInPage(win, atTop(column, `Number(${foot}?.querySelector('[data-thread-started]')?.dataset.threadStarted) >= 3`), 8_000))) return `the request that started three sessions does not say so (${String(await js(win, `${column}?.innerText.slice(0, 400)`))})`;
    // Two are named; the rest are behind "+N", which lists them all.
    const more = `${foot}?.querySelector('[data-thread-more]')`;
    if (!(await js(win, `${foot}.querySelectorAll('[data-session-chip]').length === 2 && ${more}?.innerText === '+' + (Number(${foot}.querySelector('[data-thread-started]').dataset.threadStarted) - 2)`))) return `the request that started three sessions does not name two and the count of the rest (${String(await js(win, `${foot}.innerText`))})`;
    await js(win, `${more}.click()`);
    if (!(await waitInPage(win, `${foot}?.querySelectorAll('[data-started-list] [data-session-row]').length >= 3`, 3_000))) return '+N did not list all of its sessions';
    await js(win, `${more}.click()`);
    if (!(await waitInPage(win, `!${foot}?.querySelector('[data-started-list]')`, 3_000))) return '+N did not fold the list again';
    if (await js(win, `!!${column}.querySelector('[data-session-update]') || ${column}.innerText.includes(${JSON.stringify(doneReply)})`)) return 'a report, or what the companion said about it, shows in Messages and not in its thread';
    await deps.shotBoth('companion-messages');
    if (!(await openThread())) return 'the replies button did not open the thread';
    if (!(await waitInPage(win, `${itemWith(doneReply)} && ${itemWith('The second one finished too.')}`, 5_000))) return 'the thread does not have what the companion said about its sessions';
    const summary = ['Redirect fixed on its branch.', 'Only the login tests remain.'];
    deps.tool(ownId, 'set_thread_summary', { job: first, lines: summary });
    const summaryReply = () => lines<{ sessionId: string; tool: string; result: { text: string } }>(deps.logs.tools).find((a) => a.sessionId === ownId && a.tool === 'set_thread_summary');
    if (!(await until(() => !!summaryReply(), 5_000))) return 'set_thread_summary did not answer';
    const where = `${thread}?.querySelector('[data-thread-summary="${first}"]')`;
    if (!(await waitInPage(win, `${JSON.stringify(summary)}.every((line) => (${where}?.innerText ?? '').includes(line))`, 5_000))) return `the thread did not show where the session stands (${summaryReply()?.result.text})`;

    // A report while the thread is closed: the replies button counts it as new, and the thread opens at a divider.
    if (!(await toMessages(win, ownId))) return 'the thread did not close';
    await deps.home();
    at = Math.max(at, Date.now());
    const added = 'The expired-token case is covered as well.';
    deps.live(ownId, [record('user', writeSessionUpdate({ sessionId: first, title: 'Fix the smoke redirect', end: 'finished', did: ['Added the expired-token case.'], need: null, pr: null })), record('assistant', [{ type: 'text', text: added }])]);
    await js(win, `${row}.click()`);
    if (!(await waitInPage(win, atTop(column, `Number(${foot}?.querySelector('[data-thread-new]')?.dataset.threadNew) === 1`), 8_000))) return `the replies button does not count the new reply (${String(await js(win, `${foot}?.innerText`))})`;
    if (!(await openThread())) return 'the thread did not open again';
    if (!(await waitInPage(win, `!!${thread}?.querySelector('[data-thread-new-divider]') && ${itemWith(added)}`, 5_000))) return 'opening the thread did not show its new divider and reply';
    await deps.shotBoth('companion-thread');
    if (!(await waitInPage(win, `!${foot}?.querySelector('[data-thread-new]')`, 5_000))) return 'reading the thread did not clear its new count';

    // A session's own conversation in the thread, live, with the card of the call Seshboard stopped.
    if (!(await openSession(first))) return 'a session in the Started list did not open its conversation in the thread';
    const session = `${thread}?.querySelector('[data-job-thread-session="${first}"]')`;
    if (!(await waitInPage(win, `!!${session}?.querySelector('[data-job-thread-agent]') && ${session}.innerText.includes('I fixed the redirect in sso/redirect.ts.') && !${session}.querySelector('[data-session-update]')`, 5_000))) return 'the session’s conversation in the thread does not show its own messages';
    if (!(await waitInPage(win, `!!${session}?.querySelector('[data-blocked-card="scripts-off"] [data-blocked-switch]')`, 3_000))) return 'the thread has no card for the call Seshboard stopped';
    await deps.shotBoth('companion-thread-session');
    const lined = await checkThreadColumn(win, deps, { chat, thread, ownId, openThread });
    if (lined) return lined;
    if (!(await openSession(first))) return 'the session’s conversation did not open again';

    // Reading a session, the box writes to it: your words go to it as your prompt, and the companion gets no turn for them.
    const toOwn = () => sends().filter((l) => l.sessionId === ownId).length;
    const relaysTo = (id: string) => sends().filter((l) => l.sessionId === id && l.from === 'relay');
    const to = `${thread}?.querySelector('[data-thread-to]')?.dataset.threadTo`;
    if (!(await waitInPage(win, `${to} === '${first}' && ${box}?.placeholder === 'Message the session' && !${thread}?.querySelector('[data-also-to-chat]')`, 3_000))) return `beside a session’s conversation, the box does not write to it (${String(await js(win, `JSON.stringify({ to: ${to} ?? null, placeholder: ${box}?.placeholder ?? null })`))})`;
    const ownBeforeThread = toOwn();
    const relaysBefore = relaysTo(first).length;
    await setFieldValue(win, threadBox, 'Keep the test small.');
    await js(win, `${submit}.click()`);
    if (!(await until(() => relaysTo(first).length > relaysBefore, 5_000))) return 'the thread’s message did not reach the session';
    if (relaysTo(first).at(-1)!.text !== 'Keep the test small.') return `the session got ${JSON.stringify(relaysTo(first).at(-1)!.text)}, not your words`;
    if (toOwn() !== ownBeforeThread) return 'a message to the session also gave the companion a turn';
    // In the session, as your prompt there, with "You, from this thread".
    at = Math.max(at, Date.now());
    deps.live(first, [record('user', 'Keep the test small.')]);
    if (!(await waitInPage(win, `!!${session}?.querySelector('[data-job-thread-from-thread]')`, 5_000))) return 'the prompt sent from the thread does not say "You, from this thread"';
    // A pasted picture goes with your words to the session.
    const pastePicture = `(() => { const b = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); const dt = new DataTransfer(); dt.items.add(new File([u], 'dot.png', { type: 'image/png' })); const box = ${box}; box.focus(); box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`;
    await js(win, pastePicture);
    if (!(await waitInPage(win, `!!${thread}?.querySelector('[data-companion-thread-composer] [data-attachment-thumb]')`, 3_000))) return 'a picture pasted in the thread’s box shows no preview';
    const relaysBeforePicture = relaysTo(first).length;
    await setFieldValue(win, threadBox, 'Like this one.');
    await js(win, `${submit}.click()`);
    if (!(await until(() => relaysTo(first).length > relaysBeforePicture, 5_000))) return 'the picture and its words did not reach the session';
    if ((relaysTo(first).at(-1) as Sent & { attachments?: number }).attachments !== 1) return `the session got ${String((relaysTo(first).at(-1) as Sent & { attachments?: number }).attachments)} pictures, not the one pasted`;
    // The box empties a moment after the picture went.
    if (!(await waitInPage(win, `${box}?.value === '' && !${thread}?.querySelector('[data-attachment-thumb]')`, 3_000))) return 'the thread’s box did not empty after the picture went';
    // Reply on the session's final message: quoted in the box, to the session.
    at = Math.max(at, Date.now());
    deps.live(first, [record('assistant', [{ type: 'text', text: 'Kept it small: one test for the redirect.' }])]);
    if (!(await waitInPage(win, `!!${session}?.querySelector('[data-job-thread-reply]')`, 5_000))) return 'the session’s final message in the thread has no Reply';
    await js(win, `${session}.querySelector('[data-job-thread-reply]').click()`);
    if (!(await waitInPage(win, `(${box}?.value ?? '').startsWith('> Kept it small: one test for the redirect.') && ${to} === '${first}'`, 3_000))) return `Reply on the session’s final message did not quote it in the box, to the session (${String(await js(win, `JSON.stringify(${box}?.value ?? null)`))})`;
    // The box is the chat's composer: what you typed stays as the thread's draft when it closes.
    if (await js(win, `!!${thread}.querySelector('[data-composer-chips], [data-model-chip]')`)) return 'the thread’s message box shows the session’s option chips';
    await setFieldValue(win, threadBox, 'A draft about the redirect');
    if (!(await toMessages(win, ownId)) || !(await openThread())) return 'the thread did not close and open for its draft';
    if (!(await waitInPage(win, `${box}?.value === 'A draft about the redirect'`, 3_000))) return `the thread’s draft was not kept (${String(await js(win, `${box}?.value ?? 'no box'`))})`;
    await setFieldValue(win, threadBox, '');
    if (!(await openSession(first))) return 'the session’s conversation did not open for its queue';

    // While the job works, what you send from the thread waits in its Up next, shown above the thread's box with the
    // session view's own list: two queue, one is removed, and the other goes when the job's turn ends.
    deps.host(first, ids.projectPath, 'running');
    for (const [mode, hook] of [['steer', 'data-steer-message'], ['now', 'data-send-now']] as const) {
      const words = `Redirect the work: ${mode}.`;
      await setFieldValue(win, threadBox, words);
      const menu = `${thread}?.querySelector('[data-send-menu]:not(:disabled)')`;
      if (!(await waitInPage(win, `!!${menu}`, 3_000))) return `the busy job’s composer has no send menu for ${mode}`;
      await js(win, `${menu}.click()`);
      const item = `document.querySelector('[role=menu] [${hook}]:not(:disabled)')`;
      if (!(await waitInPage(win, `!!${item}`, 3_000))) return `the busy job’s menu did not offer ${mode}`;
      await js(win, `${item}.click()`);
      if (!(await until(() => relaysTo(first).some((l) => l.text === words && l.delivery === mode), 5_000))) return `the session did not receive the reply as ${mode}`;
      if (!(await waitInPage(win, `${box}?.value === ''`, 3_000))) return `the box did not clear after ${mode}`;
    }
    const threadQueue = `${thread}?.querySelector('[data-job-thread-up-next="${first}"]')`;
    const queuedTexts = `[...(${threadQueue}?.querySelectorAll('[data-queue-item]') ?? [])].map((b) => b.innerText.split('\\n')[0].trim())`;
    const relaysBeforeQueue = relaysTo(first).length;
    for (const words of ['Queue one: rename the test.', 'Queue two: run it again.']) {
      await setFieldValue(win, threadBox, words);
      await js(win, `${submit}.click()`);
      if (!(await until(() => relaysTo(first).some((l) => l.text === words && l.delivery === 'queue'), 5_000))) return `"${words}" did not queue for the busy session`;
      // The box clears once it is sent: the next words go in after that.
      if (!(await waitInPage(win, `${box}?.value === ''`, 3_000))) return `the thread’s box kept "${words}" after it was sent`;
    }
    if (relaysTo(first).length !== relaysBeforeQueue + 2) return 'queuing from the thread did not send each message once';
    if (!(await waitInPage(win, `JSON.stringify(${queuedTexts}) === ${JSON.stringify(JSON.stringify(['Queue one: rename the test.', 'Queue two: run it again.']))} && ${threadQueue}?.querySelectorAll('[data-queue-from-thread]').length === 2`, 5_000)))
      return `the thread does not show the two queued messages, from this thread, above its box (${String(await js(win, `JSON.stringify({ texts: ${queuedTexts}, labels: ${threadQueue}?.querySelectorAll('[data-queue-from-thread]').length ?? null })`))})`;
    const firstQueued = String(await js(win, `${threadQueue}.querySelector('[data-queue-item]').dataset.queueItem`));
    await js(win, `${threadQueue}.querySelector('[data-queue-remove="${firstQueued}"]').click()`);
    if (!(await waitInPage(win, `JSON.stringify(${queuedTexts}) === ${JSON.stringify(JSON.stringify(['Queue two: run it again.']))}`, 5_000))) return `Remove in the thread’s Up next did not take the first message out (${String(await js(win, `JSON.stringify(${queuedTexts})`))})`;
    const fromQueue = () => sends().filter((l) => l.sessionId === first && l.from === 'queue');
    const queueSendsBefore = fromQueue().length;
    deps.host(first, ids.projectPath, 'idle');
    if (!(await until(() => fromQueue().length > queueSendsBefore, 5_000))) return 'the queued message did not go when the job went idle';
    if (fromQueue().at(-1)!.text !== 'Queue two: run it again.' || fromQueue().length !== queueSendsBefore + 1) return `the job got ${JSON.stringify(fromQueue().slice(queueSendsBefore).map((l) => l.text))} from its queue, not only the one left`;
    if (!(await waitInPage(win, `!${threadQueue}`, 5_000))) return 'the thread’s Up next did not empty once the job took the message';
    // In the transcript above, as the session's prompt, from this thread.
    at = Math.max(at, Date.now());
    deps.live(first, [record('user', 'Queue two: run it again.')]);
    if (!(await waitInPage(win, `[...(${session}?.querySelectorAll('[data-job-thread-kind="user"]') ?? [])].some((el) => el.innerText.includes('Queue two: run it again.'))`, 5_000))) return 'the sent message does not show in the session’s conversation';
    deps.host(first, ids.projectPath, 'idle');

    // Back in the thread the box writes to the companion: a reply to the request, with what you told the session.
    if (!(await openThread())) return '← did not go back from the session to its thread';
    if (!(await waitInPage(win, `${to} === 'companion' && ${box}?.placeholder === 'Reply in thread' && !!${thread}?.querySelector('[data-also-to-chat]')`, 3_000))) return 'back in the thread, its box does not write to the companion';
    const ownBeforeReply = toOwn();
    const relaysBeforeReply = relaysTo(first).length;
    await js(win, `${thread}.querySelector('[data-also-to-chat]').click()`);
    await setFieldValue(win, threadBox, 'Is this the right fix?');
    await js(win, `${submit}.click()`);
    if (!(await until(() => toOwn() > ownBeforeReply, 5_000))) return 'a reply in the thread did not reach the companion';
    const replied = sends().filter((l) => l.sessionId === ownId).at(-1)!.text ?? '';
    if (!(replied.split('\n')[1] ?? '').startsWith('> Fix the smoke redirect, start') || !replied.split('\n')[0]!.includes('<!-- reply-to') || !replied.includes('\n\nIs this the right fix?')) return `the reply does not say which message it is on (${JSON.stringify(replied.slice(0, 300))})`;
    if (!replied.includes('<system-reminder>') || !replied.includes('Like this one.') || !replied.includes('Queue two: run it again.')) return `the companion’s next message does not say what you told the session (${JSON.stringify(replied.slice(-300))})`;
    if (relaysTo(first).length !== relaysBeforeReply) return 'a reply to the companion also went to the session';
    // Also sent to the chat: it shows in both, and in Messages it links back.
    const alsoSent = record('user', replied.split('\n\n<system-reminder>')[0]);
    const right = 'It is: the redirect only read the first parameter.';
    deps.live(ownId, [alsoSent, record('assistant', [{ type: 'text', text: right }])]);
    if (!(await waitInPage(win, `(${scrollExpr(chat, 'end')}, !!${column}?.querySelector('[data-message-of^="${alsoSent.uuid}"] [data-in-thread]') && ${itemWith(right)})`, 5_000))) return 'a reply also sent to the chat does not show there with its way back';
    if (await js(win, `${column}.innerText.includes(${JSON.stringify(right)})`)) return 'the answer in the thread shows in Messages too';

    const askedQuestion = 'Push the smoke fix to dev? It touches the redirect and two of its tests, and the login page reads from it, so look at it first if you want to, or say that it can go out with the next beta exactly as it is now.';
    // What its agent wrote as it asked.
    const askedWhy = 'The redirect fix is on its branch and its tests pass. It can go to dev now, or wait for the beta.';
    const ask = { question: askedQuestion, context: askedWhy, choices: ['Push to dev', 'Keep it local'], job: first };
    const askedCall = `toolu_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
    at = Math.max(at, Date.now());
    deps.live(ownId, [
      record('assistant', [{ type: 'text', text: 'The redirect fix is ready to go out.' }]),
      record('assistant', [{ type: 'tool_use', id: askedCall, name: 'mcp__seshboard__ask_user', input: ask }]),
      record('user', [{ type: 'tool_result', tool_use_id: askedCall, content: 'Asked.' }]),
    ]);
    const toolRuns = (tool: string) => lines<{ sessionId: string; tool: string; result: { text: string } }>(deps.logs.tools).filter((a) => a.sessionId === ownId && a.tool === tool);
    const askAgain = async () => {
      const n = toolRuns('ask_user').length;
      deps.tool(ownId, 'ask_user', ask);
      return until(() => toolRuns('ask_user').length > n, 5_000);
    };
    if (!(await askAgain()) || !(await askAgain())) return 'ask_user did not answer';
    if (!toolRuns('ask_user').at(-1)!.result.text.startsWith('Asked.')) return `ask_user did not return at once (${toolRuns('ask_user').at(-1)!.result.text})`;
    // Its open question is the companion's own wait: its row says so.
    if (!(await waitInPage(win, `${row}?.dataset.companionState === 'needs-you' && ${row}.innerText.includes('Has a question')`, 3_000))) return `the companion’s row does not say Needs you for its question (${String(await js(win, `${row}?.innerText`))})`;
    const inThread = `${thread}?.querySelectorAll('[data-question-ask]').length`;
    if (!(await waitInPage(win, `${inThread} === 1`, 5_000))) return 'the question about a session of the thread is not in it, once';
    if (!(await companionTab(win, ownId, 'waiting'))) return 'Waiting on you did not open';
    const waiting = `${chat}?.querySelector('[data-waiting-view]')`;
    const questionCard = `${waiting}?.querySelector('[data-waiting-kind="question"] [data-question-ask]')`;
    if (!(await waitInPage(win, `${waiting}?.querySelectorAll('[data-waiting-kind="question"]').length === 1 && ${questionCard}?.querySelector('h3')?.textContent === ${JSON.stringify(askedQuestion)} && ${questionCard}.innerText.includes(${JSON.stringify(askedWhy)}) && ${questionCard}.querySelector('[data-question-job]')?.innerText.includes('Fix the smoke redirect')`, 5_000))) return `the repeated ask_user did not appear once with its context and its session under Waiting on you (${String(await js(win, `${waiting}?.innerText.slice(0, 500)`))})`;
    await deps.shotBoth('companion-waiting-question');
    // In your own words: the card goes, and the companion gets them as it gets a choice.
    const ownBeforeWords = toOwn();
    await setFieldValue(win, `[data-current-session="${ownId}"] [data-waiting-view] [data-question-note]`, 'Only after the beta');
    await js(win, `${questionCard}.querySelector('[data-question-send]').click()`);
    if (!(await until(() => toOwn() > ownBeforeWords, 5_000))) return 'an answer in your own words sent the companion nothing';
    const wordsText = sends().filter((l) => l.sessionId === ownId).at(-1)!.text ?? '';
    if (!wordsText.includes(`Answer to “${askedQuestion}”: Only after the beta`) || !wordsText.includes(`reply-to job=${first}`)) return `your own words are not the answer about its session (${JSON.stringify(wordsText.slice(0, 300))})`;
    if (!(await waitInPage(win, `!${questionCard}`, 5_000))) return 'the card answered in your own words stayed';
    // Set aside, then taken back with close_question: it goes from Later, and nothing is sent.
    if (!(await askAgain()) || !(await waitInPage(win, `!!${questionCard}?.querySelector('[data-question-choice="Push to dev"]')`, 5_000))) return 'the question asked again got no card';
    await js(win, `${questionCard}.querySelector('[data-later-button]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-later-menu] [data-later-choice="aside"]')`, 3_000))) return 'Later does not offer Set aside';
    await js(win, `document.querySelector('[data-later-menu] [data-later-choice="aside"]').click()`);
    const later = `${waiting}?.querySelector('[data-waiting-later-list]')?.dataset.waitingLaterList`;
    if (!(await waitInPage(win, `!${questionCard} && ${later} === '1'`, 5_000))) return 'Set aside did not put the question under Later';
    const ownBeforeClose = toOwn();
    deps.tool(ownId, 'close_question', { question: askedQuestion, reason: 'already pushed' });
    if (!(await until(() => toolRuns('close_question').length > 0, 5_000))) return 'close_question did not answer';
    if (!toolRuns('close_question').at(-1)!.result.text.startsWith('Closed.')) return `close_question did not close the question (${toolRuns('close_question').at(-1)!.result.text.slice(0, 200)})`;
    if (!(await waitInPage(win, `${later} === '0'`, 5_000))) return 'a question taken back stayed under Later';
    if (toOwn() !== ownBeforeClose) return 'taking a question back sent the companion a message';
    // A choice: the card goes, and the companion gets the answer, about its session.
    if (!(await askAgain()) || !(await waitInPage(win, `!!${questionCard}?.querySelector('[data-question-choice="Push to dev"]')`, 5_000))) return 'the question asked a third time got no card';
    const ownBeforeAnswer = toOwn();
    await js(win, `${questionCard}.querySelector('[data-question-choice="Push to dev"]').click()`);
    if (!(await waitInPage(win, `${questionCard}?.querySelector('[data-question-send]')?.disabled === false`, 2_000))) return 'a choice did not turn Send on';
    await js(win, `${questionCard}.querySelector('[data-question-send]').click()`);
    if (!(await until(() => toOwn() > ownBeforeAnswer, 5_000))) return 'answering the question sent the companion nothing';
    const answerText = sends().filter((l) => l.sessionId === ownId).at(-1)!.text ?? '';
    if (!answerText.includes(`Answer to “${askedQuestion}”: Push to dev`) || !answerText.includes(`reply-to job=${first}`)) return `the answer is not "Answer to “…”: Push to dev" about its session (${JSON.stringify(answerText.slice(0, 200))})`;
    if (!(await waitInPage(win, `!${questionCard}`, 5_000))) return 'the answered question’s card stayed';
    // Edit, under Handled: the companion hears what changed.
    await js(win, `${waiting}.querySelector('[data-waiting-fold="handled"][aria-expanded="false"]')?.click()`);
    const handled = `${waiting}?.querySelector('[data-waiting-handled]')`;
    if (!(await waitInPage(win, `!!${handled}?.querySelector('[data-question-edit]')`, 3_000))) return `Handled does not offer Edit on the answer (${String(await js(win, `${waiting}?.innerText.slice(0, 400)`))})`;
    await js(win, `${handled}.querySelector('[data-question-edit]').click()`);
    if (!(await waitInPage(win, `${handled}?.querySelector('[data-question-choice="Push to dev"]')?.getAttribute('aria-checked') === 'true'`, 3_000))) return 'Edit did not open the answer with your choice';
    const ownBeforeEdit = toOwn();
    await js(win, `${handled}.querySelector('[data-question-choice="Keep it local"]').click()`);
    await js(win, `${handled}.querySelector('[data-question-send]').click()`);
    if (!(await until(() => toOwn() > ownBeforeEdit, 5_000))) return 'a changed answer sent the companion nothing';
    const edited = sends().filter((l) => l.sessionId === ownId).at(-1)!.text ?? '';
    if (!edited.includes(`New answer to “${askedQuestion}”: Keep it local`) || !edited.includes('I first said: Push to dev')) return `the changed answer does not say what changed (${JSON.stringify(edited.slice(0, 400))})`;

    const reviewed = await jobReviewChecks(win, deps, { name, ownId, chat, thread, openThread, openSession, projectPath: ids.projectPath, toReview: third, alsoInReview: first, followUp: second });
    if (reviewed) return reviewed;
    if (!(await toMessages(win, ownId))) return 'Messages did not come back after the reviews';
    return `ok: one request with three sessions was one thread, with the companion’s words, where each stands and a new divider; a session’s conversation in it took messages, a picture, Steer, Send now and a queue; a reply went to the companion and also to the chat; Waiting on you showed a repeated question once, took your own words, Set aside, a choice and Edit; Mark reviewed, Review later, follow-up, Done and Undo moved the sessions`;
  } finally {
    win.setContentSize(width, height);
  }
}

/** `cond`, checked with the chat scrolled to its top first (the cards sit there, and the list may follow its end). */
const atTop = (chat: string, cond: string) => `(${scrollExpr(chat, 'top')}, ${cond})`;

/** Finished sessions under Needs your look, and their next step in the thread: reading, following up and Done move them. */
async function jobReviewChecks(
  win: BrowserWindow,
  deps: CompanionsSmoke,
  ctx: { name: string; ownId: string; chat: string; thread: string; openThread(): Promise<boolean>; openSession(id: string): Promise<boolean>; projectPath: string; toReview: string; alsoInReview: string; followUp: string },
): Promise<string | null> {
  const { ownId, chat, thread, toReview, alsoInReview, followUp } = ctx;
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
  const is = (id: string, state: string) => standsAt(win, ownId, id, state);
  const where = () => js(win, `JSON.stringify({ review: ${overviewState(ownId, toReview)}, other: ${overviewState(ownId, alsoInReview)}, followUp: ${overviewState(ownId, followUp)} })`);
  const bar = (id: string) => `${thread}?.querySelector('[data-job-review="${id}"]')`;
  try {
    if (!(await is(toReview, 'review')) || !(await is(alsoInReview, 'review'))) return `the unread sessions are not in review (${await where()})`;
    if (!(await is(followUp, 'follow-up'))) return `the session with changes left is not to follow up (${await where()})`;
    await deps.shotBoth('companion-overview');
    // Read, it is out of the sidebar's Waiting for you, though it has work to follow up.
    if ((await js(win, `document.querySelector('[data-session-list] [data-session-id="${followUp}"]')?.dataset.attention ?? null`)) === 'review') return 'the read follow-up session is still in Waiting for you';
    // All three want a look: they count on the tab, quietly, since none of them waits for your call.
    if (!(await companionTab(win, ownId, 'waiting'))) return 'Waiting on you did not open for the reviews';
    const looks = `[...${chat}.querySelectorAll('[data-waiting-section="look"] [data-waiting-kind="look"] [data-lane]')].length`;
    if (!(await waitInPage(win, `${looks} === 3 && ${chat}.querySelector('[data-companion-tab="waiting"] [data-waiting-count][data-waiting-needs="0"]')?.dataset.waitingCount === '3'`, 5_000))) return `Needs your look does not list the three finished sessions with a quiet count (${String(await js(win, `${chat}.querySelector('[data-waiting-view]')?.innerText.slice(0, 500)`))})`;
    // E resolves one, and Undo takes that back before it is sent.
    const lookRow = `[...${chat}.querySelectorAll('[data-waiting-section="look"] [data-waiting-item]')].find((e) => e.innerText.includes('Fix the smoke redirect'))`;
    await js(win, `${lookRow}.querySelector('[data-waiting-row]').focus()`);
    await js(win, `${lookRow}.querySelector('[data-waiting-row]').dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true, cancelable: true }))`);
    if (!(await waitInPage(win, `!(${lookRow})`, 3_000))) return 'E did not resolve the row';
    const undo = `document.querySelector('[data-waiting-resolved] [data-toast-undo]')`;
    if (!(await waitInPage(win, `!!${undo}`, 3_000))) return 'E offered no Undo';
    await js(win, `${undo}.click()`);
    if (!(await waitInPage(win, `!!(${lookRow})`, 3_000))) return `Undo did not bring the row back (${String(await js(win, `JSON.stringify({ rows: [...${chat}.querySelectorAll('[data-waiting-item]')].map((e) => e.innerText.replace(/\\s+/g, ' ').slice(0, 80)), toasts: document.querySelectorAll('[data-waiting-resolved]').length, state: ${overviewState(ownId, toReview)} })`))})`;

    // In the thread, each has its next step on the last message about it. Its conversation, at its end, reads it.
    if (!(await ctx.openSession(toReview))) return 'the session to review did not open in its thread';
    if (!(await waitInPage(win, `!!${thread}?.querySelector('[data-job-thread-at-end]')`, 5_000))) return 'the session’s conversation did not open at its end';
    if (!(await waitInPage(win, `!!${thread}?.querySelector('[data-job-thread-read]')`, 10_000))) return 'the session’s conversation, at its end in the thread, was not read';
    if (!(await ctx.openThread())) return 'the thread did not come back after the session';
    if (!(await waitInPage(win, `!!${bar(toReview)}?.querySelector('[data-job-review-later]')`, 10_000))) return `reading the session in the thread did not mark it read (${String(await js(win, `${bar(toReview)}?.innerText ?? 'no step'`))})`;
    if (!(await waitInPage(win, `!!${bar(alsoInReview)}?.querySelector('[data-job-reviewed]')`, 3_000))) return 'reading one session marked the other read too';
    if (!(await is(toReview, 'follow-up'))) return `the read session with changes left is not to follow up (${await where()})`;
    // Review later: unread and in review again.
    if (!(await ctx.openThread())) return 'the thread did not open for Review later';
    await js(win, `${bar(toReview)}.querySelector('[data-job-review-later]').click()`);
    if (!(await is(toReview, 'review'))) return `Review later did not put the session back in review (${await where()})`;
    // Mark reviewed, on the message.
    if (!(await ctx.openThread())) return 'the thread did not open for Mark reviewed';
    await js(win, `${bar(toReview)}.querySelector('[data-job-reviewed]').click()`);
    if (!(await is(toReview, 'follow-up'))) return `Mark reviewed did not read the session (${await where()})`;
    await js(win, `window.__smoke.summaries.tidied(${JSON.stringify(toReview)})`);
    if (!(await is(toReview, 'done')) || !(await is(alsoInReview, 'review'))) return `the tidied session did not move alone to Done today (${await where()})`;
    if (!(await ctx.openThread())) return 'the thread did not open for Done';
    if (!(await waitInPage(win, `!!${bar(followUp)}?.querySelector('[data-job-done]')`, 5_000))) return 'the session to follow up has no Done in the thread';
    // Done is the sidebar's Done on its session. The engine indexes no stand-in, so seed the changed flag.
    await js(win, `${bar(followUp)}.querySelector('[data-job-done]').click()`);
    const doneToast = "[...document.querySelectorAll('[data-quick-action-toast]')].at(-1)";
    if (!(await waitInPage(win, `${doneToast}?.innerText.startsWith('Done: ') && !!${doneToast}.querySelector('[data-toast-undo]')`, 3_000))) return 'Done in the thread showed no “Done: …” toast with Undo';
    await js(win, `window.__smoke.summaries.flag(${JSON.stringify(followUp)}, true)`);
    if (!(await is(followUp, 'done'))) return `Done did not move the session to Done today (${await where()})`;
    // Undo reopens its session, and it is back where it belongs: To follow up, its changes still pending.
    await js(win, `${doneToast}.querySelector('[data-toast-undo]').click()`);
    await js(win, `window.__smoke.summaries.flag(${JSON.stringify(followUp)}, false)`);
    if (!(await is(followUp, 'follow-up'))) return `Undo did not bring the session back to To follow up (${await where()})`;
    // Marked Done elsewhere (the sidebar, the phone, another computer): it goes to Done with no action here.
    await js(win, `window.__smoke.summaries.flag(${JSON.stringify(followUp)}, true)`);
    if (!(await is(followUp, 'done'))) return `a session marked Done elsewhere did not move to Done today (${await where()})`;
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
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-dialog] [data-companion-purpose]')`, 3_000))) return 'New companion did not open again';
    await js(win, `document.querySelector('[data-companion-dialog] [data-companion-next]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-dialog] [data-companion-name]')`, 3_000))) return 'New companion did not go to its name again';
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
      await waitInPage(win, `!!document.querySelector('[data-companion-dialog] [data-companion-save]') || document.querySelector('[data-companion-dialog]')?.dataset.companionStep === '${i + 4}'`, 2_000);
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
 * Editing a duty from its card (after the duty is saved): the card at rest and under the pointer, Edit opens the dialog
 * at What to do, Escape closes it or asks first when something changed, Save changes the card, the When chip opens it at When, and a skill that went (its folder renamed, then Test again) shows Not
 * found with Pick another skill, which opens the dialog with the skill picker over it: /smoke-notes is not in it, and it says why.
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
  const dialog = `document.querySelector('[data-companion-duty-dialog]')`;
  const form = `${dialog}?.querySelector('[data-companion-duty-form="edit"]')`;
  const closeForm = async () => {
    await js(win, `${dialog}?.querySelector('[data-companion-duty-cancel]')?.click()`);
    return waitInPage(win, `!${dialog} && !!${duty}`, 3_000);
  };
  await js(win, `(() => { const edit = ${duty}.querySelector('[data-companion-duty-edit]'); edit.focus(); edit.click(); })()`);
  if (!(await waitInPage(win, `!!${form} && ${form}.querySelector('[data-companion-duty-field-lit]')?.dataset.companionDutyField === 'sentence' && document.activeElement === ${form}.querySelector('textarea[data-companion-duty-sentence]') && !!${form}.querySelector('[data-companion-duty-name]')?.value`, 3_000))) return 'Edit did not open the filled-in form at What to do';
  await deps.shotBoth('companion-duty-edit');
  // Escape with nothing changed closes it, and the focus is back on Edit. With a change it asks first: Cancel there
  // goes on, Discard drops it, and the duty is as it was.
  const esc = () => js(win, `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  await esc();
  if (!(await waitInPage(win, `!${dialog} && document.activeElement === ${duty}?.querySelector('[data-companion-duty-edit]') && !!${card}`, 3_000))) return 'Escape did not close the untouched duty dialog alone, with the focus back on Edit';
  await js(win, `${duty}.querySelector('[data-companion-duty-edit]').click()`);
  const nameInput = '[data-companion-duty-dialog] [data-companion-duty-name]';
  if (!(await waitInPage(win, `!!document.querySelector('${nameInput}')`, 3_000))) return 'Edit did not open the duty dialog again';
  const oldName = String(await js(win, `${duty}.dataset.companionDuty`));
  await setFieldValue(win, nameInput, 'Another name');
  await esc();
  const discard = `document.querySelector('[data-companion-duty-discard]')`;
  if (!(await waitInPage(win, `!!${discard} && !!${dialog}`, 3_000))) return 'Escape on a changed duty did not ask first';
  await esc();
  if (!(await waitInPage(win, `!${discard} && document.querySelector('${nameInput}')?.value === 'Another name'`, 3_000))) return 'Escape on the question did not go back to the changed duty';
  await esc();
  await waitInPage(win, `!!${discard}`, 3_000);
  await js(win, `${discard}?.querySelector('[data-confirm]').click()`);
  if (!(await waitInPage(win, `!${dialog} && ${duty}?.dataset.companionDuty === ${JSON.stringify(oldName)}`, 3_000))) return 'Discard did not close the dialog with the duty as it was';
  // Saved from the dialog: the card has the new name. Then the old one again.
  for (const name of ['Another name', oldName]) {
    await js(win, `${duty}.querySelector('[data-companion-duty-edit]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('${nameInput}')`, 3_000))) return 'Edit did not open the duty dialog to save';
    await setFieldValue(win, nameInput, name);
    await js(win, `${dialog}.querySelector('[data-companion-duty-save]').click()`);
    if (!(await waitInPage(win, `!${dialog} && ${duty}?.dataset.companionDuty === ${JSON.stringify(name)}`, 5_000))) return `Save in the duty dialog did not name it ${name}`;
  }
  await js(win, `${duty}.querySelector('[data-companion-duty-edit]').click()`);
  if (!(await waitInPage(win, `!!${form}`, 3_000))) return 'Edit did not open the duty dialog after a save';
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
  if (!(await waitInPage(win, `!!${line}.querySelector('[data-companion-source-repo="octo/teleport"]') && ${short} === 'Its projects + octo/teleport'`, 5_000))) return `adding a repository by its link did not take (${String(await js(win, `${line}.innerText.slice(0, 300)`))})`;
  await into('[data-companion-source-repos-field]');
  await deps.shotBoth('companion-source-repositories');

  // A sentence with one more: the proposal offers to add it, and the offer goes once it is there.
  await into('[data-companion-duty-add]');
  await js(win, `${card}.querySelector('[data-companion-duty-add]').click()`);
  const dutyDialog = `document.querySelector('[data-companion-duty-dialog]')`;
  if (!(await waitInPage(win, `!!${dutyDialog}?.querySelector('[data-companion-duty-sentence]')`, 3_000))) return '+ Add duty did not open its dialog for the GitHub duty';
  await setFieldValue(win, '[data-companion-duty-dialog] [data-companion-duty-sentence]', 'every morning check GitHub for open PRs in octo/teleport and octo/second, and tell me');
  await js(win, `${dutyDialog}.querySelector('[data-companion-duty-next]').click()`);
  const form = `${dutyDialog}?.querySelector('[data-companion-duty-form="new"]')`;
  const offer = `${form}?.querySelector('[data-companion-duty-add-repos]')`;
  if (!(await waitInPage(win, `${offer}?.dataset.companionDutyAddRepos === 'octo/second'`, 8_000))) return `the proposal does not offer to add octo/second alone (${String(await js(win, `${form}?.innerText.slice(0, 500) ?? 'no form'`))})`;
  await js(win, `${offer}.scrollIntoView({ block: 'center' })`);
  await deps.shotBoth('companion-duty-add-repository');
  await js(win, `${offer}.querySelector('[data-companion-duty-add-repos-confirm]').click()`);
  if (!(await waitInPage(win, `!${offer} && ${short} === 'Its projects + octo/teleport, octo/second'`, 5_000))) return 'Add it did not add the repository to the GitHub source';
  // A proposal you asked for is not thrown away without asking.
  await js(win, `${dutyDialog}.querySelector('[data-companion-duty-cancel]').click()`);
  if (!(await waitInPage(win, `!!document.querySelector('[data-companion-duty-discard]')`, 3_000))) return 'Cancel on a new duty did not ask first';
  await js(win, `document.querySelector('[data-companion-duty-discard] [data-confirm]').click()`);
  if (!(await waitInPage(win, `!${dutyDialog}`, 3_000))) return 'Discard did not close the new duty';

  await js(win, `${line}.querySelector('[data-companion-source-repos-choice="all"]').click()`);
  if (!(await waitInPage(win, `${short} === 'Reads all' && !!${line}.querySelector('[data-companion-source-repo="octo/second"]')`, 5_000))) return 'All I can access did not take, or lost the repositories that may be changed';
  await js(win, `${line}.querySelector('[data-companion-source-remove]').click()`);
  const confirm = `[...document.querySelectorAll('[data-companion-source-remove-confirm] button, button[data-companion-source-remove-confirm]')].find((b) => b.innerText.trim() === 'Remove')`;
  if (!(await waitInPage(win, `!!${confirm}`, 3_000))) return 'Remove on the GitHub source did not ask first';
  await js(win, `${confirm}.click()`);
  return (await waitInPage(win, `!${line}`, 5_000)) ? null : 'the GitHub source was not removed';
}

/**
 * Where it works, Only the ones I pick: two projects picked show as rows with their icon and path, × removes one, and
 * removing the last says what that means and stays off All projects. Discard puts it back: nothing is saved.
 */
async function chosenProjectChecks(win: BrowserWindow, deps: CompanionsSmoke, card: string): Promise<string | null> {
  const rows = `[...${card}.querySelectorAll('[data-companion-settings-project-row]')]`;
  await js(win, `${card}.querySelector('[data-companion-settings-projects="pick"]').click()`);
  if (!(await waitInPage(win, `!!${card}.querySelector('[data-companion-settings-project-picker]')`, 3_000))) return 'Only the ones I pick in Settings has no Add project';
  await js(win, `${card}.querySelector('[data-companion-settings-project-picker]').scrollIntoView({ block: 'center' })`);
  await js(win, `${card}.querySelector('[data-companion-settings-project-picker]').click()`);
  const options = `[...document.querySelectorAll('[data-prompt-project]')]`;
  if (!(await waitInPage(win, `${options}.length >= 2`, 3_000))) return 'Add project lists no two projects to pick';
  for (const i of [0, 1]) await js(win, `${options}[${i}].click()`);
  await js(win, `document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  if (!(await waitInPage(win, `!document.querySelector('[data-project-multi-search]') && ${rows}.length === 2 && ${rows}.every((r) => r.querySelector('[data-project-icon]') && [...r.querySelectorAll('[data-tooltip]')].some((t) => /[\\\\/]/.test(t.dataset.tooltip)) && r.querySelector('[data-chosen-remove][aria-label^="Remove "]'))`, 3_000))) return `two picked projects do not show as rows with an icon, their path and Remove (${String(await js(win, `${rows}.map((r) => r.innerText).join(' | ')`))})`;
  await deps.shotBoth('companion-settings-projects');
  await js(win, `${rows}[0].querySelector('[data-chosen-remove]').click()`);
  if (!(await waitInPage(win, `${rows}.length === 1 && document.activeElement === ${rows}[0].querySelector('[data-chosen-remove]')`, 3_000))) return 'Remove did not take one project off, with the focus on the next row';
  // Many: the list folds after twelve, and one that left Seshboard comes first, says so and can be removed.
  const extra = Array.from({ length: 14 }, () => deps.project(true));
  try {
    const roots = JSON.stringify(extra.map((p) => p.path));
    await js(win, `${card}.querySelector('[data-companion-settings-project-picker]').click()`);
    if (!(await waitInPage(win, `${roots}.every((r) => ${options}.some((o) => o.dataset.promptProject === r))`, 8_000))) return 'the made-up projects did not get into Add project';
    await js(win, `(async () => { for (const r of ${roots}) { ${options}.find((o) => o.dataset.promptProject === r).click(); await new Promise((d) => requestAnimationFrame(d)); } })()`);
    await js(win, `document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    const more = `${card}.querySelector('[data-companion-settings-project-more="15"]')`;
    if (!(await waitInPage(win, `${rows}.length === 12 && ${more}?.innerText.trim() === 'Show all 15'`, 3_000))) return `fifteen projects do not fold to twelve with Show all 15 (${String(await js(win, `${rows}.length`))} rows)`;
    const gone = extra.at(-1)!;
    gone.remove();
    if (!(await waitInPage(win, `${rows}[0]?.dataset.companionSettingsProjectRow === ${JSON.stringify(gone.path)} && ${rows}[0].innerText.includes('No longer in Seshboard')`, 8_000))) return 'a project that left Seshboard does not come first and say so';
    await deps.shotBoth('companion-settings-projects-many');
    await js(win, `${more}.click()`);
    if (!(await waitInPage(win, `${rows}.length === 15`, 3_000))) return 'Show all did not show every project';
    await js(win, `${rows}[0].querySelector('[data-chosen-remove]').click()`);
    if (!(await waitInPage(win, `${rows}.length === 14 && !${rows}.some((r) => r.innerText.includes('No longer in Seshboard'))`, 3_000))) return 'the project that left Seshboard could not be removed';
    for (const p of extra) await js(win, `${rows}.find((r) => r.dataset.companionSettingsProjectRow === ${JSON.stringify(p.path)})?.querySelector('[data-chosen-remove]').click()`);
    if (!(await waitInPage(win, `${rows}.length === 1`, 3_000))) return 'the made-up projects were not all removed again';
  } finally {
    for (const p of extra) p.remove();
  }
  await js(win, `${rows}[0].querySelector('[data-chosen-remove]').click()`);
  if (!(await waitInPage(win, `!${rows}.length && ${card}.querySelector('[data-companion-settings-project-none]')?.innerText.includes('does not go back to all projects') && ${card}.querySelector('[data-companion-settings-projects="pick"]').getAttribute('aria-checked') === 'true' && !!${card}.querySelector('[data-companion-settings-discard]')`, 3_000))) return 'removing the last project does not say what it means, or went back to All projects';
  await deps.shotBoth('companion-settings-projects-none');
  await js(win, `${card}.querySelector('[data-companion-settings-discard]').click()`);
  return (await waitInPage(win, `${card}.querySelector('[data-companion-settings-projects="all"]').getAttribute('aria-checked') === 'true' && !${card}.querySelector('[data-companion-settings-unsaved]')`, 3_000)) ? null : 'Discard did not put All projects back';
}

/**
 * The sticky index's jumps: each pill brings its section into view in the Settings scroller and moves nothing around it.
 * The app's main area hides its overflow, so once a jump scrolls that instead, half the view is empty and there is no
 * scrollbar to go back with. Then the scroller goes back to the top, with the page's header in view. In a small and a
 * large window (as large as the screen lets it be); what went wrong, or null.
 */
async function indexJumpChecks(win: BrowserWindow, deps: CompanionsSmoke, card: string, mode: string): Promise<string | null> {
  const [width, height] = win.getContentSize() as [number, number];
  const scroller = `(() => { for (let n = ${card}?.parentElement; n; n = n.parentElement) if (['auto', 'scroll'].includes(getComputedStyle(n).overflowY)) return n; })()`;
  // Everything around the scroller that is not at its own top.
  const moved = `(() => { const out = []; for (let n = ${scroller}?.parentElement; n; n = n.parentElement) if (n.scrollTop) out.push(n.tagName.toLowerCase() + '.' + String(n.className).slice(0, 60) + ' by ' + n.scrollTop + 'px'); return out.join(', '); })()`;
  try {
    for (const [w, h] of [[1000, 700], [1630, 1517]] as const) {
      win.setContentSize(w, h);
      await settle(win);
      const at = `${mode}, ${w}×${h}`;
      for (const id of ['how', 'duties', 'who', 'limits', 'duties']) {
        await js(win, `${card}.querySelector('[data-companion-settings-index-pill="${id}"]').click()`);
        // The scroll is smooth: done once its place is the same on several frames in a row.
        await js(win, `new Promise((done) => { const s = ${scroller}; let last = -1, same = 0; const end = performance.now() + 3000; const tick = () => { same = s.scrollTop === last ? same + 1 : 0; last = s.scrollTop; if (same > 12 || performance.now() > end) done(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })`);
        const around = String(await js(win, moved));
        if (around) return `the ${id} pill scrolled what is around Settings (${at}): ${around}`;
        const seen = await js(win, `(() => { const s = ${scroller}.getBoundingClientRect(); const r = ${card}.querySelector('[data-companion-section="${id}"]').getBoundingClientRect(); return r.top >= s.top - 1 && r.top < s.bottom - 40; })()`);
        if (!seen) return `the ${id} pill did not bring its section into view (${at})`;
        const filled = await js(win, `${card}.querySelector('[data-companion-settings-index-pill][aria-current="true"]')?.dataset.companionSettingsIndexPill`);
        if ((id === 'duties' || id === 'limits') && filled !== id) return `the ${String(filled)} pill is filled once ${id} is in view (${at})`;
      }
      await deps.shot(`companion-settings-duties-${mode}-${h}`);
      const back = await js(win, `(() => { const s = ${scroller}; s.scrollTop = 0; const r = ${card}.querySelector('[data-companion-settings-header]').getBoundingClientRect(); const box = s.getBoundingClientRect(); return s.scrollTop === 0 && r.top >= box.top && r.bottom <= box.bottom && Math.abs(box.bottom - innerHeight) < 2; })()`);
      if (!back) return `after Duties, Settings could not go back to its top at its full height (${at})`;
    }
    return null;
  } finally {
    win.setContentSize(width, height);
    await settle(win);
  }
}

/**
 * How it works for you (#424, boards 11 to 23), on Smokey: set to Proactive; a `/` skill (a made-up one in the throwaway
 * project) added through Add a source, with its status line; a duty from one sentence, its proposal's fields and
 * reasons, Try it now's card while the duty is not live yet, then Save; the brief through the stand-in agent, with its
 * card and the duty's line; an event on Do it (its rule allowed from its hint) with its did-on-its-own card and the log
 * entry; then each mode in turn: On demand folds the brief and events to a line, its limits (a section under Duties) and duties still
 * work, and the duty in the brief says it waits and takes a time of its own.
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
    // Each jump scrolls Settings only, in a small and a large window. On demand first, as a new companion is.
    const jumped = await indexJumpChecks(win, deps, card, 'on-demand');
    if (jumped) return jumped;
    // The sticky index: Duties scrolls to its section and fills its pill.
    await js(win, `${card}.querySelector('[data-companion-settings-index-pill="duties"]').click()`);
    if (!(await waitInPage(win, `${card}.querySelector('[data-companion-settings-index-pill="duties"]')?.getAttribute('aria-current') === 'true'`, 3_000))) return 'the Duties pill in the index did not fill once clicked';

    // Proactive.
    await into('[data-companion-work]');
    await js(win, `${card}.querySelector('[data-companion-work-mode="proactive"]').click()`);
    if (!(await waitInPage(win, `${card}.querySelector('[data-companion-work]')?.dataset.companionWork === 'proactive' && ${card}.querySelector('[data-companion-work-details]')?.dataset.companionWorkDetails === 'on' && ${card}.querySelector('[data-companion-settings-status]')?.innerText.includes('Proactive')`, 5_000))) return 'Proactive did not take, or the header does not say it';

    const jumpedOn = await indexJumpChecks(win, deps, card, 'proactive');
    if (jumpedOn) return jumpedOn;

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
    const dutyDialog = `document.querySelector('[data-companion-duty-dialog]')`;
    const sentenceSel = '[data-companion-duty-dialog] textarea[data-companion-duty-sentence]';
    const sentence = `document.querySelector('${sentenceSel}')`;
    if (!(await waitInPage(win, `!!${sentence} && document.activeElement === ${sentence} && ${dutyDialog}.getAttribute('role') === 'dialog'`, 3_000))) return '+ Add duty did not open its dialog with the focus in the sentence';
    // Centred, whatever Settings was scrolled to.
    if (!(await js(win, `(() => { const r = ${dutyDialog}.getBoundingClientRect(); return Math.abs((r.left + r.right) / 2 - innerWidth / 2) < 2 && Math.abs((r.top + r.bottom) / 2 - innerHeight / 2) < 2; })()`))) return 'the duty dialog is not centred in the window';
    // The sentence's / list: a combobox, in its own layer; Escape closes the list, not the dialog.
    const sentenceList = `document.querySelector('[data-companion-duty-sentence-suggestions]')`;
    await setFieldValue(win, sentenceSel, 'check /smo');
    if (!(await waitInPage(win, `!!${sentenceList} && ${sentence}.getAttribute('role') === 'combobox' && ${sentence}.getAttribute('aria-controls') === ${sentenceList}.id && !!${sentenceList}.querySelector('[data-companion-duty-sentence-suggestion="smoke-notes"][aria-selected="true"]') && ${sentenceList}.getBoundingClientRect().bottom <= innerHeight`, 5_000))) return 'typing /smo in the sentence did not show /smoke-notes as a combobox’s list on screen';
    await js(win, `${sentence}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    if (!(await waitInPage(win, `!${sentenceList} && ${sentence}?.getAttribute('aria-expanded') === 'false' && !!${dutyDialog} && !document.querySelector('[data-companion-duty-discard]')`, 2_000))) return 'Escape in the sentence did not close the list alone';
    await setFieldValue(win, sentenceSel, 'check /smoke-notes every morning and tell me what is overdue');
    await deps.shotBoth('companion-duty-new');
    await js(win, `${dutyDialog}.querySelector('[data-companion-duty-next]').click()`);
    const form = `${dutyDialog}?.querySelector('[data-companion-duty-form="new"]')`;
    const proposed = `!!${form} && ${form}.querySelector('[data-companion-duty-when]')?.dataset.companionDutyWhen === 'brief' && ${form}.querySelector('[data-companion-duty-sources]')?.dataset.companionDutySources === '1' && ${form}.querySelector('[data-companion-duty-outcome-choice="tell"]')?.getAttribute('aria-checked') === 'true' && !!${form}.querySelector('[data-companion-duty-name]')?.value`;
    if (!(await waitInPage(win, proposed, 8_000))) return `the proposal is not In the brief with /smoke-notes and Tell me (${String(await js(win, `${form}?.innerText.slice(0, 400) ?? 'no form'`))})`;
    const reasons = (await js(win, `[...${form}.querySelectorAll('[data-companion-duty-reason]')].map((r) => r.innerText)`)) as string[];
    if (!reasons.includes('from “every morning”') || !reasons.includes('“tell me” in your sentence') || !reasons.includes('only what it needs')) return `the proposal's reasons are ${JSON.stringify(reasons)}`;
    // Back, with a name set by hand first: a changed sentence gets a new proposal, which leaves the name alone.
    await setFieldValue(win, '[data-companion-duty-dialog] [data-companion-duty-name]', 'Overdue by hand');
    await js(win, `${dutyDialog}.querySelector('[data-companion-duty-back]').click()`);
    if (!(await waitInPage(win, `${sentence}?.value === 'check /smoke-notes every morning and tell me what is overdue'`, 3_000))) return 'Back did not go to the sentence as it was';
    await js(win, `${dutyDialog}.querySelector('[data-companion-duty-next]').click()`);
    if (!(await waitInPage(win, `${form}?.querySelector('[data-companion-duty-name]')?.value === 'Overdue by hand'`, 3_000))) return 'Next with the same sentence did not go back to the fields as they were';
    await js(win, `${dutyDialog}.querySelector('[data-companion-duty-edit-sentence]').click()`);
    if (!(await waitInPage(win, `!!${sentence}`, 3_000))) return 'Edit beside the sentence did not go back to it';
    await setFieldValue(win, sentenceSel, 'check /smoke-notes every morning and tell me what is overdue now');
    await js(win, `${dutyDialog}.querySelector('[data-companion-duty-next]').click()`);
    if (!(await waitInPage(win, `${form}?.querySelector('[data-companion-duty-name]')?.value === 'Overdue by hand' && ${form}.querySelector('[data-companion-duty-sentence]')?.innerText.includes('overdue now') && !${form}.querySelector('[data-companion-duty-field="name"] [data-companion-duty-reason]') && !!${form}.querySelector('[data-companion-duty-field="when"] [data-companion-duty-reason]')`, 8_000))) return `a changed sentence did not keep the name set by hand (${String(await js(win, `${dutyDialog}?.innerText.slice(0, 400)`))})`;
    await js(win, `${dutyDialog}.querySelector('[data-companion-duty-try]').click()`);
    const tryBox = `${dutyDialog}?.querySelector('[data-companion-duty-try-box="found"]')`;
    if (!(await waitInPage(win, `!!${tryBox} && ${tryBox}.innerText.includes('Try run') && ${tryBox}.innerText.includes('One task is overdue') && ${dutyDialog}.querySelector('[data-companion-duty-try]')?.innerText.includes('Try again')`, 8_000))) return `Try it now did not show what you would get (${String(await js(win, `${dutyDialog}?.innerText.slice(-300)`))})`;
    if (!(await js(win, `${card}.querySelector('[data-companion-duties]')?.dataset.companionDuties === '0'`))) return 'the duty is live before Save';
    await deps.shotBoth('companion-duty-try');
    // In a small window the fields scroll and the buttons stay in view, the result too; in a large one it is centred.
    const [width, height] = win.getContentSize() as [number, number];
    try {
      for (const [w, h] of [[800, 600], [1630, 1200]] as const) {
        win.setContentSize(w, h);
        await settle(win);
        await js(win, `${tryBox}.scrollIntoView({ block: 'nearest' })`);
        const fits = await js(win, `(() => { const d = ${dutyDialog}.getBoundingClientRect(); const seen = (e) => { const r = e.getBoundingClientRect(); return r.top >= d.top && r.bottom <= d.bottom && r.left >= d.left && r.right <= d.right; }; return d.top >= 0 && d.bottom <= innerHeight && Math.abs((d.top + d.bottom) / 2 - innerHeight / 2) < 2 && ['back', 'try', 'cancel', 'save'].every((b) => seen(${dutyDialog}.querySelector('[data-companion-duty-' + b + ']'))) && seen(${tryBox}); })()`);
        await deps.shotBoth(`companion-duty-try-${w}`);
        if (!fits) return `at ${w}×${h} the duty dialog does not keep its buttons and the try's result in view`;
      }
    } finally {
      win.setContentSize(width, height);
      await settle(win);
    }
    await js(win, `${dutyDialog}.querySelector('[data-companion-duty-save]').click()`);
    if (!(await waitInPage(win, `!${dutyDialog} && ${card}.querySelector('[data-companion-duties]')?.dataset.companionDuties === '1' && !!${card}.querySelector('[data-companion-duty] [data-companion-duty-chips]')`, 5_000))) return 'Save did not make the duty live in the list';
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

    // Run now on the duty: its card in the chat (checked below) shows a session's whole answer, with its visual.
    await into('[data-companion-duty-menu]');
    await js(win, `${card}.querySelector('[data-companion-duty-menu]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-companion-duty-menu-run]')`, 3_000))) return 'the duty has no Run now in its menu';
    await js(win, `document.querySelector('[data-companion-duty-menu-run]').click()`);
    if (!(await waitInPage(win, `${card}.querySelector('[data-companion-duty-status]')?.innerText.includes('1 overdue')`, 8_000))) return 'Run now on the duty left no result on its card';

    const duty = `${card}.querySelector('[data-companion-duty]')`;
    // Limits in every mode: a section of its own under Duties, out of what the mode switches on, and usable.
    const limitsPlaced = `(() => { const limits = ${card}.querySelector('[data-companion-section="limits"] [data-companion-limits]'); const duties = ${card}.querySelector('[data-companion-section="duties"]'); return !!limits && !limits.closest('[inert]') && !!limits.querySelector('[data-companion-limits-line]')?.innerText.includes('duties On demand') && !!(duties.compareDocumentPosition(limits) & Node.DOCUMENT_POSITION_FOLLOWING) && !${card}.querySelector('[data-companion-section="how"] [data-companion-limits]'); })()`;
    // The three modes, each with its limits and duties to use. On demand folds the brief and events to a line.
    for (const mode of ['proactive', 'check-in'] as const) {
      await into('[data-companion-work]');
      await js(win, `${card}.querySelector('[data-companion-work-mode="${mode}"]').click()`);
      if (!(await waitInPage(win, `${card}.querySelector('[data-companion-work]')?.dataset.companionWork === '${mode}' && !${card}.querySelector('[data-companion-duty-own-time]')`, 5_000))) return `${mode} did not take, or its duty in the brief says it waits`;
      if (!(await js(win, `${limitsPlaced} && !!${card}.querySelector('[data-companion-work-details="on"] [data-companion-brief]') && !!${card}.querySelector('[data-companion-work-details="on"] [data-companion-wakes-on]')`))) return `under ${mode}, Limits is not its own section under Duties, or Brief and Wakes on are not together`;
      await into('[data-companion-work-mode="proactive"]');
      await deps.shotBoth(`companion-mode-${mode}`);
      await into('[data-companion-duties]');
      await deps.shotBoth(`companion-mode-${mode}-duties`);
    }
    await into('[data-companion-work]');
    await js(win, `${card}.querySelector('[data-companion-work-mode="on-demand"]').click()`);
    if (!(await waitInPage(win, `${card}.querySelector('[data-companion-work]')?.dataset.companionWork === 'on-demand' && ${card}.querySelector('[data-companion-work-details]')?.dataset.companionWorkDetails === 'off' && !${card}.querySelector('[data-companion-brief]') && !${card}.querySelector('[data-companion-wakes-on]') && ${card}.querySelector('[data-companion-work-off-line]')?.innerText.startsWith('The brief and events are off')`, 5_000))) return 'On demand did not fold the brief and events to a line';
    if (!(await js(win, limitsPlaced))) return 'On demand, Limits is not its own section under Duties, or can not be used';
    await into('[data-companion-limits]');
    await deps.shotBoth('companion-mode-on-demand-limits');
    await into('[data-companion-work-mode="proactive"]');
    await deps.shotBoth('companion-settings-how');
    await into('[data-companion-duties]');
    if (!(await waitInPage(win, `${duty}?.querySelector('[data-companion-duty-status]')?.innerText.startsWith('Waits for a brief') && !!${duty}.querySelector('[data-companion-duty-own-time]')`, 5_000))) return 'the duty in the brief does not say it waits On demand, with a time of its own to pick';
    await deps.shotBoth('companion-mode-on-demand-duties');
    await js(win, `${duty}.querySelector('[data-companion-duty-switch]').click()`);
    if (!(await waitInPage(win, `${duty}?.querySelector('[data-companion-duty-switch="off"]') && !${duty}.querySelector('[data-companion-duty-own-time]')`, 5_000))) return 'the duty did not switch off On demand';
    await js(win, `${duty}.querySelector('[data-companion-duty-switch]').click()`);
    if (!(await waitInPage(win, `!!${duty}?.querySelector('[data-companion-duty-own-time]')`, 5_000))) return 'the duty did not switch on again On demand';
    await js(win, `${duty}.querySelector('[data-companion-duty-own-time]').click()`);
    if (!(await waitInPage(win, `!!${duty} && !${duty}.querySelector('[data-companion-duty-own-time]') && / at \\d\\d:\\d\\d$/.test(${duty}.querySelector('[data-companion-duty-chip="when"]')?.innerText ?? '')`, 5_000))) return 'the duty in the brief did not get a time of its own';
    await deps.shotBoth('companion-mode-on-demand-own-time');
    await js(win, `document.querySelector('[data-close-settings]')?.click()`);
    await waitInPage(win, `!document.querySelector('[data-settings]')`, 3_000);

    // In its chat: the brief with its card and the duty's line, and the did-on-its-own card with Undo.
    await js(win, `${ctx.row}.click()`);
    if (!(await toMessages(win, ctx.ownId))) return 'Messages did not open for the brief';
    // Proactive runs a brief at once when today's time has passed, before the duty exists: the one to check is the
    // brief from Run it now, with the duty's line, so each brief in the chat is tried.
    const brief = `[...(${chat}?.querySelectorAll('[data-companion-brief]') ?? [])].find((b) => !!b.querySelector('[data-companion-brief-item="pr"]') && b.querySelector('[data-companion-brief-duties]')?.innerText === ${JSON.stringify(`Duties: ${dutyName}, nothing new`)} && !!b.querySelector('[data-companion-brief-header]')?.innerText.startsWith('Brief · '))`;
    // The list renders only what is near its view: the brief is looked for at the end (the latest), then from the top.
    const briefFound = (await waitInPage(win, `(${scrollExpr(chat, 'end')}, !!${brief})`, 5_000)) || (await waitInPage(win, atTop(chat, `!!${brief}`), 3_000));
    if (!briefFound) return `the brief is not in its chat with its card, header and duty line (${String(await js(win, `[...(${chat}?.querySelectorAll('[data-companion-brief]') ?? [])].map((b) => b.innerText.slice(0, 200)).join(' | ') || 'none'`))})`;
    await js(win, `${brief}?.scrollIntoView({ block: 'center' })`);
    await deps.shotBoth('companion-brief');
    // A choice on its one card: shown at once in place of the buttons, sent once by a double click, and the brief is a line.
    const briefId = String(await js(win, `${brief}?.dataset.companionCardId`));
    const answered = `${chat}?.querySelector('[data-companion-card-id="${briefId}"]')`;
    await js(win, `(() => { const b = ${brief}.querySelector('[data-companion-card-action="message"]'); b.click(); b.click(); })()`);
    if (!(await waitInPage(win, `${answered}?.dataset.companionCardState === 'done' && !!${answered}.querySelector('[data-companion-card-fold][aria-expanded="false"]') && !${answered}.querySelector('[data-companion-card-action]')`, 5_000))) return `the answered brief did not become a line (${String(await js(win, `${answered}?.outerHTML.slice(0, 400)`))})`;
    const said = String(await js(win, `${answered}.querySelector('[data-companion-card-fold]').textContent.replace(/\\s+/g, ' ')`));
    if (!said.includes('You chose Start a review session')) return `the answered brief is announced as “${said}”`;
    const sent = lines<{ kind: string; text?: string }>(deps.logs.starts).filter((entry) => entry.kind === 'send' && entry.text?.startsWith('Start a review session for #12'));
    if (sent.length !== 1) return `a double click on the brief's button sent ${sent.length} messages`;
    // The first message after a duty's result tells its chat what was found, which the chat's own agent never saw.
    if (!sent[0]!.text!.includes('<duty-result') || !sent[0]!.text!.includes('Here is the flow from the cart to the order.')) return `the message after a duty's result does not take along what it found (${sent[0]!.text!.slice(0, 300)})`;
    await js(win, `${answered}.querySelector('[data-companion-card-fold]').click()`);
    if (!(await waitInPage(win, `${answered}?.querySelector('[data-companion-brief-item="pr"] [data-companion-card-chosen]')?.textContent.includes('Start a review session')`, 3_000))) return 'the answered brief does not open to show what was chosen on its card';
    await deps.shotBoth('companion-brief-answered');
    await js(win, `${answered}.querySelector('[data-companion-card-fold]').click()`);
    await deps.shotBoth('companion-brief-answered-line');
    const drawn = `${chat}?.querySelector('[data-duty-result-state="ready"] [data-visual-state="drawn"]')`;
    if (!(await waitInPage(win, `(${scrollExpr(chat, 'end')}, !!${drawn})`, 10_000))) return `the duty's result does not show its visual (${String(await js(win, `[...(${chat}?.querySelectorAll('[data-duty-result]') ?? [])].map((c) => c.innerText.slice(0, 120)).join(' | ') || 'no result'`))})`;
    await js(win, `${drawn}?.scrollIntoView({ block: 'center' })`);
    const answer = String(await js(win, `${drawn}?.closest('[data-duty-result]')?.innerText ?? ''`));
    if (!answer.includes('Here is the flow from the cart to the order.') || !answer.includes('Each box is a service in src/services.')) return `the duty's result is not the session's whole answer (${answer.slice(0, 200) || 'none'})`;
    if (await js(win, `!!${drawn}.closest('[data-duty-result]').querySelector('[data-companion-card-action="later"]') || !${drawn}.closest('[data-duty-result]').querySelector('[data-duty-result-open]')`)) return 'the duty’s result has Later, or no Open session';
    await deps.shotBoth('companion-duty-answer');
    const did = `${chat}?.querySelector('[data-companion-card="did"]')`;
    if (!(await waitInPage(win, `(${scrollExpr(chat, 'end')}, !!${did} && !!${did}.querySelector('[data-companion-card-action="undo"]') && !!${did}.querySelector('[data-companion-card-action="stop"]'))`, 5_000))) return 'the did-on-its-own card with Undo and Stop doing this is not in its chat';
    return `ok: Settings read Who it is, Where it works, What it may do, How it works for you, Duties and Limits with a sticky index; Proactive took and the header said it; its Limits were all off with used today, and Wake-ups went on and off; Add a source offered Reload skills and Add anyway for a skill it could not find, listed the skills for / all on screen as a combobox, ↓ and ↑ moved and wrapped, Escape closed only the list, Enter picked the made-up /smoke-notes for /smoke and its line said Works; Add duty opened a centred dialog where one sentence proposed a duty In the brief with /smoke-notes and Tell me, each with why, Back kept a name set by hand, Try it now showed its card while the duty was not live, and Save made it live; its card's Edit opened the same dialog at What to do, which asked before it dropped a change and its When chip at When, and with its skill gone, Pick another skill opened the picker with /smoke-notes and why; Do it on an event showed → push to dev and a hint whose Allow set the rule, and the event left a did-on-its-own card with Undo and an entry in the log; Run it now wrote the brief with its card and "Duties: ${dutyName}, nothing new"; On demand folded the brief and events to a line, its limits stayed a section under Duties in each mode, and the duty in the brief said it waits and took a time of its own`;
  } finally {
    rmSync(join(ctx.projectPath, '.claude'), { recursive: true, force: true });
    await js(win, `document.querySelector('[data-close-settings]')?.click()`).catch(() => {});
  }
}
