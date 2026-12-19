import type { BrowserWindow } from 'electron';
import { setFieldValue, waitInPage } from './pageDriver.ts';

// The smoke checks of personas (#560), on the companion the companions steps made. They only write to the run's own
// throwaway data: the personas they make are deleted again.

const js = (win: BrowserWindow, code: string) => win.webContents.executeJavaScript(code);
const click = (win: BrowserWindow, selector: string) => js(win, `document.querySelector(${JSON.stringify(selector)}).click()`);

export interface PersonasSmoke {
  shotBoth(name: string): Promise<void>;
}

/** In New companion's first step: writes its own text, then picks the built-in Tester from the gallery over it. What went wrong, or null. */
export async function pickPersonaInWizard(win: BrowserWindow, deps: PersonasSmoke): Promise<string | null> {
  const dialog = '[data-companion-dialog]';
  if (!(await waitInPage(win, `!!document.querySelector('${dialog} [data-persona-field="none"] [data-persona-write]')`, 3_000))) return 'New companion has no persona field with Write its own';
  await click(win, `${dialog} [data-persona-write]`);
  if (!(await waitInPage(win, `!!document.querySelector('${dialog} [data-companion-persona]')`, 2_000))) return 'Write its own showed no text box';
  await click(win, `${dialog} [data-persona-choose]`);
  if (!(await waitInPage(win, `document.querySelectorAll('[data-persona-picker] [data-persona-card]').length >= 10 && document.querySelector('[data-persona-use]').disabled`, 3_000))) return 'Choose a persona… did not open the gallery with every built-in and nothing picked';
  if (!(await js(win, `['general', 'role'].every((g) => document.querySelector('[data-persona-picker] [data-persona-group="' + g + '"]')) && !document.querySelector('[data-persona-picker] [data-persona-group="yours"]')`))) return 'the gallery is not in General and Specific';
  await click(win, '[data-persona-picker] [data-persona-open="builtin:tester"]');
  if (!(await waitInPage(win, `document.querySelector('[data-persona-preview="builtin:tester"] [data-persona-introduction]')?.innerText.includes('I’m Smokey') && document.querySelector('[data-persona-use]').innerText.trim() === 'Use Tester'`, 3_000))) return 'picking Tester did not show its introduction and text';
  if (await js(win, `(() => { const d = document.querySelector('[data-persona-picker]'); return d.scrollWidth > d.clientWidth + 1; })()`)) return 'the gallery scrolls sideways';
  await deps.shotBoth('persona-gallery-new-companion');
  await click(win, '[data-persona-use]');
  if (!(await waitInPage(win, `!document.querySelector('[data-persona-picker]') && !!document.querySelector('${dialog} [data-persona-linked="builtin:tester"]')`, 3_000))) return 'Use Tester did not link it in New companion';
  return null;
}

/**
 * personas: Settings › Companions › Personas lists them with who uses each; adapting the built-in the companion uses
 * makes a copy and moves the companion to it; Reset to built-in brings the text back; in the companion's settings,
 * Unlink keeps the text as its own and a pick links again. Leaves the companion without a persona and no copies.
 */
export async function runPersonasChecks(win: BrowserWindow, deps: PersonasSmoke, name: string, row: string): Promise<string> {
  const page = '[data-settings-page="companions"]';
  const card = `${page} [data-companion-settings]`;
  const editor = '[data-persona-editor]';
  const openSettings = async () => {
    await js(win, `${row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
    if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-companion-edit]')`, 2_000))) return false;
    await click(win, '[role=menu] [data-companion-edit]');
    return waitInPage(win, `!!document.querySelector('${card}')`, 5_000);
  };
  const textOf = `document.querySelector('${editor} [data-persona-text]').value`;
  let copyId = '';
  try {
    if (!(await openSettings())) return 'Edit… did not open Settings › Companions';
    if (!(await waitInPage(win, `!!document.querySelector('${card} [data-persona-linked="builtin:tester"]')`, 3_000))) return 'its settings do not show the persona picked in New companion';
    await click(win, `${page} [data-companions-tab="personas"]`);
    if (!(await waitInPage(win, `document.querySelector('${page} [data-persona-card="builtin:tester"]')?.innerText.includes('Used by ${name}') && !!document.querySelector('[data-personas-new]') && !document.querySelector('[data-companion-settings-new]')`, 3_000))) return 'Personas does not list Tester as used by the companion, with New persona on the header';
    await deps.shotBoth('personas-settings');

    // Adapt the built-in: a notice says it stays as it is, and the companion that uses it goes along.
    await click(win, `${page} [data-persona-open="builtin:tester"]`);
    if (!(await waitInPage(win, `!!document.querySelector('${editor} [data-persona-copy-notice]') && document.querySelector('${editor} [data-persona-relink]')?.dataset.personaRelink === 'on' && document.querySelector('${editor} [data-persona-save]').disabled && document.querySelector('${editor} [data-persona-reset]').disabled`, 3_000))) return 'a built-in did not open to adapt, with the companion to take along and nothing to save yet';
    const builtInText = (await js(win, textOf)) as string;
    await setFieldValue(win, `${editor} [data-persona-text]`, `${builtInText}\n\n- Name the **riskiest** part first.`);
    await setFieldValue(win, `${editor} [data-persona-name]`, 'Smoke tester');
    if (!(await waitInPage(win, `!document.querySelector('${editor} [data-persona-save]').disabled && !document.querySelector('${editor} [data-persona-reset]').disabled`, 2_000))) return 'a change did not turn on Save my copy and Reset to built-in';
    await deps.shotBoth('persona-editor');
    await click(win, `${editor} [data-persona-view="preview"]`);
    if (!(await waitInPage(win, `[...document.querySelectorAll('${editor} [data-persona-rendered] strong')].some((s) => s.innerText === 'riskiest') && document.querySelector('${editor} [data-persona-introduction]').innerText.includes('I’m ${name}')`, 3_000))) return 'Preview did not render the Markdown and the introduction';
    await deps.shotBoth('persona-editor-preview');
    // Cancel asks before it drops what was written; Keep it here.
    await js(win, `[...document.querySelectorAll('${editor} button')].find((b) => b.innerText.trim() === 'Cancel').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-persona-discard]')`, 2_000))) return 'Cancel with changes did not ask first';
    await js(win, `[...document.querySelectorAll('[data-persona-discard] button')].find((b) => b.innerText.trim() === 'Cancel').click()`);
    if (!(await waitInPage(win, `!document.querySelector('[data-persona-discard]') && !!document.querySelector('${editor}')`, 2_000))) return 'Cancel in the question closed the editor too';
    await click(win, `${editor} [data-persona-save]`);
    const mine = `document.querySelector('${page} [data-persona-group="yours"] [data-persona-card]')`;
    if (!(await waitInPage(win, `!document.querySelector('${editor}') && ${mine}?.innerText.includes('Smoke tester') && ${mine}.innerText.includes('Used by ${name}')`, 5_000))) return 'Save my copy did not add it under Yours, used by the companion';
    copyId = (await js(win, `${mine}.dataset.personaCard`)) as string;
    if (await js(win, `document.querySelector('${page} [data-persona-card="builtin:tester"]').innerText.includes('Used by')`)) return 'the built-in still says the companion uses it';

    // Reset to built-in fills the built-in's text again, under the name you gave it.
    await click(win, `${page} [data-persona-open="${copyId}"]`);
    if (!(await waitInPage(win, `${textOf}.includes('riskiest') && !document.querySelector('${editor} [data-persona-reset]').disabled`, 3_000))) return 'your copy did not open with its text and Reset to built-in';
    await click(win, `${editor} [data-persona-reset]`);
    if (!(await waitInPage(win, `${textOf} === ${JSON.stringify(builtInText)} && document.querySelector('${editor} [data-persona-name]').value === 'Smoke tester' && document.querySelector('${editor} [data-persona-reset]').disabled`, 3_000))) return 'Reset to built-in did not bring the text back and keep the name';
    await click(win, `${editor} [data-persona-save]`);
    if (!(await waitInPage(win, `!document.querySelector('${editor}')`, 3_000))) return 'Save did not close the editor';

    // The companion's settings: Unlink keeps the text as its own, Save, then a pick links again.
    await click(win, `${page} [data-companions-tab="companions"]`);
    if (!(await waitInPage(win, `!!document.querySelector('${card} [data-persona-linked="${copyId}"]') && !document.querySelector('${card} [data-companion-settings-unsaved]')`, 3_000))) return 'its settings do not show your copy, or call it unsaved';
    await js(win, `document.querySelector('${card} [data-persona-field]').scrollIntoView({ block: 'center' })`);
    await deps.shotBoth('persona-companion-linked');
    const saveCard = async () => {
      if (!(await waitInPage(win, `!!document.querySelector('${card} [data-companion-settings-save]:not([disabled])')`, 3_000))) return false;
      await click(win, `${card} [data-companion-settings-save]`);
      return waitInPage(win, `!document.querySelector('${card} [data-companion-settings-unsaved]')`, 5_000);
    };
    await click(win, `${card} [data-persona-unlink]`);
    if (!(await waitInPage(win, `document.querySelector('${card} [data-companion-settings-persona]')?.value === ${JSON.stringify(builtInText)}`, 3_000))) return 'Unlink did not keep the text as the companion’s own';
    if (!(await saveCard())) return 'the unlinked persona did not save';
    await js(win, `document.querySelector('${card} [data-persona-field]').scrollIntoView({ block: 'center' })`);
    await deps.shotBoth('persona-companion-own-text');
    await click(win, `${card} [data-persona-choose]`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-persona-picker] [data-persona-group="yours"] [data-persona-open="${copyId}"]')`, 3_000))) return 'the gallery does not have your copy under Yours';
    await click(win, `[data-persona-picker] [data-persona-open="builtin:teacher"]`);
    await waitInPage(win, `!document.querySelector('[data-persona-use]').disabled`, 2_000);
    await click(win, '[data-persona-use]');
    if (!(await waitInPage(win, `document.querySelector('${card} [data-persona-field="linked"]')?.innerText.includes('Its own text is kept')`, 3_000))) return 'picking Teacher did not link it and say that its own text is kept';
    if (!(await saveCard())) return 'the linked persona did not save';
    // Back to its own text, then none.
    await click(win, `${card} [data-persona-unlink]`);
    if (!(await waitInPage(win, `document.querySelector('${card} [data-companion-settings-persona]')?.value === ${JSON.stringify(builtInText)}`, 3_000))) return 'Unlink did not bring its own text back';
    await setFieldValue(win, `${card} [data-companion-settings-persona]`, '');
    if (!(await saveCard())) return 'an empty persona did not save';

    // Delete from its menu: nothing uses it now, so it goes at once.
    await click(win, `${page} [data-companions-tab="personas"]`);
    await waitInPage(win, `!!document.querySelector('[data-persona-menu="${copyId}"]')`, 3_000);
    await click(win, `[data-persona-menu="${copyId}"]`);
    if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-persona-menu-delete]')`, 2_000))) return 'your persona has no Delete in its menu';
    await click(win, '[role=menu] [data-persona-menu-delete]');
    if (!(await waitInPage(win, `!document.querySelector('${page} [data-persona-group="yours"]') && !document.querySelector('[data-persona-delete-dialog]')`, 3_000))) return 'Delete did not take your persona away';
    return 'ok: Settings › Companions › Personas lists them with who uses each; adapting Tester made a copy under Yours and moved the companion to it; Cancel asked first; Preview rendered it; Reset to built-in brought the text back under its own name; Unlink kept the text, a pick from the gallery linked again and kept the companion’s own text; Delete took the copy away';
  } finally {
    await js(win, `(() => { for (const s of ['[data-persona-discard] [data-confirm]', '[data-close-settings]']) document.querySelector(s)?.click(); })()`).catch(() => {});
    await waitInPage(win, `!document.querySelector('[data-settings]')`, 3_000);
  }
}
