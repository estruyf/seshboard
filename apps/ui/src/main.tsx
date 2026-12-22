import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HighlightsProvider } from './components/highlights/HighlightsProvider.tsx';
import { App } from './App.tsx';
import { MenuBarApp } from './components/menuBar/MenuBarApp.tsx';
import { BrowserPopoutApp } from './components/popout/BrowserPopoutApp.tsx';
import { PopoutApp } from './components/popout/PopoutApp.tsx';
import { QuickStartApp } from './components/quickStart/QuickStartApp.tsx';
import { KEEPS_SELECTION, SELECTABLE } from './lib/selectable.ts';
import { watchWindowActivity } from './lib/windowActivity.ts';
import { browserPopoutSession, menuBarWindow, popoutSession, quickStartWindow } from './state/popoutsStore.ts';
import { receiveSessionView } from './state/sessionView.ts';
import './styles.css';
// Applies the theme (a generated style element) before the first render.
import './state/themeStore.ts';

// Focus rings only while navigating with Tab; any pointer use hides them again (see styles.css).
// Checked after the event has been handled: a Tab a control keeps for itself (picking a slash command,
// Shift+Tab for the permission mode, the shell in the terminal) leaves focus where it was, so no ring.
const root = document.documentElement;
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab') return;
  if (event.defaultPrevented && document.activeElement === event.target) return;
  root.setAttribute('data-keyboard-nav', '');
});
window.addEventListener('pointerdown', () => root.removeAttribute('data-keyboard-nav'), true);

// The body is `user-select: none`, and Chromium keeps a selection when you press on such an element. So a press
// outside the text people can select (`.select-text`, messages, code, fields) clears it, as it would on a normal page.
// Not on the selection toolbar, whose actions need the selection still there when the click lands.
window.addEventListener(
  'mousedown',
  (event) => {
    if (event.target instanceof Element && event.target.closest(`${SELECTABLE}, ${KEEPS_SELECTION}, input, textarea, [contenteditable]`)) return;
    // Only text that is selected. A caret is left alone: without it a focused field takes keys and writes nothing, and a
    // press in the file editor (Monaco types through a hidden textarea) keeps that field focused.
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) selection.removeAllRanges();
  },
  true,
);

// Infinite animations (spinners, pulses, the working panel) pause while this window is in the background (styles.css).
watchWindowActivity({ bridge: window.seshboard, win: window, doc: document });

// `data-full-screen` on <html> while the window is in full screen, for the `full-screen:` variant (styles.css): the
// traffic lights hide there, so headers that leave room for them start at the edge.
const setFullScreen = (on: boolean) => (on ? root.setAttribute('data-full-screen', '') : root.removeAttribute('data-full-screen'));
setFullScreen(window.seshboard?.fullScreen ?? false);
window.seshboard?.onFullScreen?.(setFullScreen);

// The quick start panel's window is see-through around the panel (styles.css).
if (quickStartWindow) root.setAttribute('data-quick-start-window', '');

// A pop-out opens with the panels its session had open in the main window, from its first paint.
if (popoutSession) receiveSessionView(popoutSession, window.seshboard?.popoutView);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HighlightsProvider>
    {/* A pop-out window shows one session (`?popout=<id>`), a browser window one session's browser (`?browserpopout=<id>`), the menu bar's and quick start's panels only themselves (`?menubar=1`, `?quickstart=1`); the main window shows the whole app. */}
    {quickStartWindow ? <QuickStartApp /> : menuBarWindow ? <MenuBarApp /> : popoutSession ? <PopoutApp sessionId={popoutSession} /> : browserPopoutSession ? <BrowserPopoutApp sessionId={browserPopoutSession} /> : <App />}
    </HighlightsProvider>
  </StrictMode>,
);
