import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';
import { waitInPage } from './pageDriver.ts';

/** How Claude Code begins the summary it goes on from. A person can write the same words: only its flag tells them apart. */
export const SUMMARY_WORDS = 'This session is being continued from a previous conversation that ran out of context.';
export const SUMMARY = `${SUMMARY_WORDS} The summary below covers the earlier portion of the conversation.\n\n1. **Primary request and intent:** the bakery's opening hours.\n2. **Next step:** the holiday hours.`;

/** What a compaction looks like in `root` (a page expression): one line, closed, with nothing of the summary in the page. */
export async function checkCompactedLine(win: BrowserWindow, root: string, shot?: () => Promise<void>): Promise<string | null> {
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const line = `[...(${root}?.querySelectorAll('[data-compacted]') ?? [])].at(-1)`;
  const toggle = `${line}?.querySelector('[data-compacted-toggle]')`;
  if (!(await waitInPage(win, `${toggle}?.innerText.trim() === 'Conversation compacted' && ${toggle}.getAttribute('aria-expanded') === 'false'`, 10_000))) return 'no "Conversation compacted" line with its summary closed';
  if (await js(`${root}.innerText.includes('Primary request and intent')`)) return 'the summary shows before you open it';
  await js(`${toggle}.scrollIntoView({ block: 'center' }); ${toggle}.click()`);
  if (!(await waitInPage(win, `${line}?.querySelector('[data-compacted-summary]')?.innerText.includes('Primary request and intent') && ${toggle}.getAttribute('aria-expanded') === 'true'`, 3_000))) return 'a click on the line did not open the summary';
  if (await js(`!!${line}.querySelector('[data-message-toolbar], [data-prompt-bubble]') || !!${line}.closest('[data-prompt-bubble], [data-message-row], [data-reply-target]')`)) return 'the summary has the look or the actions of a message';
  await shot?.();
  await js(`${toggle}.click()`);
  return (await waitInPage(win, `!${line}.querySelector('[data-compacted-summary]')`, 3_000)) ? null : 'a second click did not close the summary';
}

/**
 * A session that Claude Code compacted, in the demo home: one line for the compaction with its summary behind a click,
 * and your own message with the same first words stays yours. Then it compacts again while it is open.
 */
export async function runCompactedStep(win: BrowserWindow, { shot, openLink }: { shot(name: string): Promise<void>; openLink(url: string): void }): Promise<string> {
  const configDir = process.env.CLAUDE_CONFIG_DIR;
  if (!process.env.SESHBOARD_SMOKE_DEMO || !configDir) return 'ok: skipped, it needs the demo home';
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'seshboard-smoke-compacted-')));
  const folder = join(configDir, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  const id = randomUUID();
  const file = join(folder, `${id}.jsonl`);
  const before = (await js("document.querySelector('[data-current-session]')?.dataset.currentSession ?? null")) as string | null;
  let at = Date.now() - 30 * 60_000;
  let parent: string | null = null;
  const line = (type: string, extra: Record<string, unknown>, from = parent) => {
    const uuid = randomUUID();
    parent = uuid;
    return `${JSON.stringify({ parentUuid: from, isSidechain: false, userType: 'external', cwd, sessionId: id, version: '2.1.330', gitBranch: 'main', entrypoint: 'cli', type, uuid, timestamp: new Date((at += 20_000)).toISOString(), ...extra })}\n`;
  };
  const turn = (asked: string, said: string) =>
    line('user', { message: { role: 'user', content: asked } }) + line('assistant', { message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: said }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  const compaction = () => {
    const last = parent;
    return line('system', { subtype: 'compact_boundary', content: 'Conversation compacted', logicalParentUuid: last, compactMetadata: { trigger: 'auto', preTokens: 150_000 } }, null) + line('user', { isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: 'user', content: SUMMARY } });
  };
  const chat = `document.querySelector('[data-current-session="${id}"]')`;
  const yours = `[...(${chat}?.querySelectorAll('[data-prompt-bubble]') ?? [])].map((b) => b.innerText.trim())`;
  try {
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, turn('List the opening hours', 'Open from 7 to 18.') + compaction() + turn(SUMMARY_WORDS, 'That is what it says.'));
    if (!(await waitInPage(win, `(document.querySelector('[data-session-list]').scrollTop = 0, document.querySelector('[data-session-list] [data-session-id="${id}"]')?.dataset.indexed === 'true')`, 10_000))) return 'the compacted session has no row';
    openLink(`seshboard://session/${id}`);
    if (!(await waitInPage(win, `${yours}.length === 2`, 10_000))) return `your messages are ${JSON.stringify(await js(yours))}, not the two you wrote`;
    const said = (await js(yours)) as string[];
    if (!said[0]!.includes('List the opening hours') || !said[1]!.includes(SUMMARY_WORDS)) return `your messages read ${JSON.stringify(said)}`;
    const wrong = await checkCompactedLine(win, chat, () => shot('compacted'));
    if (wrong) return wrong;
    // It compacts again while you look at it.
    appendFileSync(file, compaction() + turn('And the holiday hours?', 'Closed on Christmas Day.'));
    if (!(await waitInPage(win, `${chat}.querySelectorAll('[data-compacted]').length === 2 && ${yours}.length === 3`, 10_000))) return `after a compaction in the open session it shows ${JSON.stringify(await js(yours))} as yours and ${String(await js(`${chat}.querySelectorAll('[data-compacted]').length`))} lines`;
    const again = await checkCompactedLine(win, chat);
    if (again) return `after a compaction in the open session: ${again}`;
    return 'ok: a compaction is one line with its summary behind a click, from the file and in the open session, and your own message with the same words stays yours';
  } finally {
    rmSync(folder, { recursive: true, force: true });
    try {
      rmSync(cwd, { recursive: true, force: true });
    } catch {
      // A temp folder left behind is harmless: on Windows the engine can still hold the open session's folder (EPERM).
    }
    if (before) openLink(`seshboard://session/${before}`);
  }
}
