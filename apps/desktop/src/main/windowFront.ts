import { app, type BrowserWindow, type WebContents } from 'electron';

/**
 * Bringing a window forward, in one place. A scripted run (the smoke test, the screenshot tours) shows its windows
 * without taking the focus, so you can keep working in another app while it runs. Its pages act as focused through
 * Chromium's focus emulation instead (`emulateFocus`).
 */
let background = false;

/** Turns on for a scripted run, before any window opens. */
export function keepInBackground(on: boolean): void {
  background = on;
}

/** Shows a window: in front and active, or in a scripted run without activating the app. */
export function presentWindow(win: BrowserWindow): void {
  if (background) win.showInactive();
  else win.show();
}

/** Gives a window the focus, except in a scripted run. */
export function focusWindow(win: BrowserWindow): void {
  if (!background) win.focus();
}

/** Makes Seshboard the active app on macOS (over the app in front), except in a scripted run. */
export function stealAppFocus(): void {
  if (!background && process.platform === 'darwin') app.focus({ steal: true });
}

/**
 * Makes a page behave as focused whatever the system says (toasts count down, focus moves as with a person at the
 * keyboard), without taking your focus. Safe to call again on the same page.
 */
export async function emulateFocus(contents: WebContents): Promise<void> {
  if (contents.isDestroyed()) return;
  if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
  await contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
}
