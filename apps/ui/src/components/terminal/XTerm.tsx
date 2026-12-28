import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { Clipboard, Copy, ExternalLink, Globe, Link, MessageSquareText, Plus, Wrench } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useThemes } from '../../state/themeStore.ts';
import { appKeyInTerminal, formatKeys, keysFor, matches } from '../../lib/shortcuts.ts';
import { startFromSelection } from '../../state/startUnderStore.ts';
import { currentPlatform } from '../../lib/platform.ts';
import { contextMenuPoint, isContextMenuKey, type ContextMenuPoint } from '../../lib/contextMenu.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { showMessageBox } from '../../state/showMessageBox.ts';
import { useTerminals } from '../../state/terminalsStore.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { Menu, type MenuEntry } from '../Menu.tsx';
import { clickOpensLink, fromPointer, inAppAddress, linkAddress, misleadingLink, PLAIN_LINK, shownText, wantsSystemBrowser, wholeAddress, type LinkRange, type TerminalLink } from './linkRules.ts';
import { openTerminalLink } from './terminalLinks.ts';
import { terminalPrompt } from './terminalPrompt.ts';
import { attachFailed, isAnswer, replaced, takesKeys } from './terminalReplay.ts';
import { releaseWebglContexts } from './releaseWebgl.ts';
import { terminalFontFamily, type DetectedFont } from './terminalFont.ts';
import { lettersSpread } from './letterSpacing.ts';
import { mayUseWebgl, NO_LOSSES, recordLoss } from './webglPolicy.ts';

/** Fallbacks after the user's own terminal font: system monospace, then common Nerd Fonts for prompt glyphs. */
const FALLBACK_FONTS = '"SF Mono", ui-monospace, Menlo, "Symbols Nerd Font Mono", "MesloLGS NF", "Hack Nerd Font Mono", "JetBrainsMono Nerd Font Mono", monospace';

let userFont: Promise<DetectedFont> | undefined;

const HIDE_CURSOR = '\x1b[?25l';
const SHOW_CURSOR = '\x1b[?25h';

/**
 * Terminal colours from the active theme's dark mode (the panel is always dark, in light mode too):
 * its `terminal` colours where it has them, otherwise the panel's background, the dark text and
 * accent, and Demo Time's ANSI palette (see `resolveTerminal`).
 */
function terminalTheme(): ITheme {
  const { background, foreground, cursor, selection, ansi } = useThemes.getState().active.resolved.terminal;
  const [black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite] = ansi;
  return {
    background,
    foreground,
    cursor,
    cursorAccent: background,
    selectionBackground: selection,
    ...{ black, red, green, yellow, blue, magenta, cyan, white },
    ...{ brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite },
  };
}

/**
 * Measures the letters again and draws every row. `refresh` alone draws with the widths xterm kept, and the DOM
 * renderer keeps its rows' default spacing until the font, its size or the pixel ratio changes: this is the reset
 * xterm runs for a new font size. It is private in xterm 6.0; 6.1 measures letters without the DOM and needs none of it.
 */
function measureAgain(term: Terminal) {
  (term as unknown as { _core?: { _renderService?: { handleCharSizeChanged?(): void } } })._core?._renderService?.handleCharSizeChanged?.();
  term.refresh(0, term.rows - 1);
}

/** What a terminal of a session on another computer does its own way (#551): the terminal runs there, the rest is here. */
export interface TerminalThere {
  /** That computer's name. */
  name: string;
  /** It can't be reached (yet): what is typed would go nowhere. */
  away: boolean;
  /** The message box the Claude items fill; null when it has none (a read-only session). */
  draftKey: string | null;
  /** Opens a link, one to that computer's localhost too. `system`: in the system browser. */
  openLink(address: string, system: boolean): void;
  /** New session from selection: on that computer. */
  newSession(selection: string): void;
}

/**
 * One terminal view. Attaching replays the terminal's recent output, so
 * switching tabs or sessions (or an engine reconnect) never loses history.
 */
export function XTerm({ id, sessionId, active, exited, onClose, there, onNotSent }: { id: string; /** The session whose message box the Claude items fill; null for the window's own terminal. */ sessionId: string | null; active: boolean; exited: boolean; onClose: () => void; /** The session is on another computer. */ there?: TerminalThere; /** What was typed didn't reach the other computer. */ onNotSent?: () => void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  // Read from xterm's handlers, which are set up once per terminal.
  const exitedRef = useRef(exited);
  exitedRef.current = exited;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const away = there?.away ?? false;
  const awayRef = useRef(away);
  awayRef.current = away;
  const onNotSentRef = useRef(onNotSent);
  onNotSentRef.current = onNotSent;
  /** Its recent output is there. On another computer nothing takes keys before that, first or after it was away. */
  const shownRef = useRef(false);
  /** Attaches a terminal of another computer that couldn't be before; nothing once it is attached. */
  const attachRef = useRef(() => {});
  // New session from selection (⌥⌘N, and the menu): the session's project, with what is selected here.
  const newFromSelection = (selection: string) => {
    if (there && selection.trim()) there.newSession(selection);
    else if (sessionId && selection.trim()) startFromSelection(selection, { kind: 'terminal', sessionId });
  };
  const newFromSelectionRef = useRef(newFromSelection);
  newFromSelectionRef.current = newFromSelection;
  const [menu, setMenu] = useState<(ContextMenuPoint & { selection: string; link: TerminalLink | null }) | null>(null);
  // The link under the pointer, for its address at the terminal's edge (`top`: the link itself is at the bottom) and the menu.
  const [hovered, setHovered] = useState<(TerminalLink & { top: boolean }) | null>(null);
  const hoveredRef = useRef<TerminalLink | null>(null);
  // A link that shows one address and opens another, waiting for an answer.
  const [asking, setAsking] = useState<{ address: string; system: boolean; shown: string; opens: string } | null>(null);
  const browserEnabled = usePreferences((s) => s.prefs.browserEnabled);

  const openAddress = (address: string, system: boolean) => (there ? there.openLink(address, system) : openTerminalLink(address, sessionId, system));
  const openLink = (link: TerminalLink, system: boolean) => {
    const misleading = misleadingLink(link);
    if (misleading) setAsking({ address: link.address, system, ...misleading });
    else openAddress(link.address, system);
  };
  const openLinkRef = useRef(openLink);
  openLinkRef.current = openLink;

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !client) return;
    // Where the button went down, to tell a click on a link from a drag that selects its text.
    let pressed: { clientX: number; clientY: number } | null = null;
    const onPress = (event: MouseEvent) => (pressed = { clientX: event.clientX, clientY: event.clientY });
    host.addEventListener('mousedown', onPress, true);
    const linkAt = (uri: string, range: LinkRange, marked: boolean): TerminalLink | null => {
      const address = linkAddress(marked ? uri : wholeAddress(term.buffer.active, uri, range));
      return address ? { address, text: marked ? shownText(term.buffer.active, range) : null } : null;
    };
    const hoverLink = (link: TerminalLink | null, range: LinkRange) => {
      hoveredRef.current = link;
      setHovered(link && { ...link, top: range.end.y - 1 - term.buffer.active.viewportY >= term.rows / 2 });
    };
    const leaveLink = () => {
      hoveredRef.current = null;
      setHovered(null);
    };
    // xterm calls this for every button it sees released on the link.
    const activateLink = (event: MouseEvent, link: TerminalLink | null) => {
      if (link && clickOpensLink(event, pressed, term.hasSelection())) openLinkRef.current(link, wantsSystemBrowser(event));
    };
    const term = new Terminal({
      fontFamily: FALLBACK_FONTS,
      fontSize: 12,
      lineHeight: 1.2,
      cursorBlink: true,
      allowProposedApi: true,
      scrollback: 10_000,
      macOptionIsMeta: true,
      // A right-click keeps the selection it opens the menu on.
      rightClickSelectsWord: false,
      theme: terminalTheme(),
      // Links the program marked itself (OSC 8). Without a handler xterm asks with a dialog of its own. Anything but
      // http and https is no link at all (`allowNonHttpProtocols` stays off).
      linkHandler: {
        activate: (event, uri, range) => activateLink(event, linkAt(uri, range, true)),
        hover: (_event, uri, range) => hoverLink(linkAt(uri, range, true), range),
        leave: leaveLink,
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // Addresses written out as text. A click comes without its place: the link under the pointer is the one clicked.
    term.loadAddon(
      new WebLinksAddon((event) => activateLink(event, hoveredRef.current), {
        urlRegex: PLAIN_LINK,
        // Typed as a viewport range, but it is the link's range in the buffer, as for a link handler.
        hover: (_event, uri, range) => hoverLink(linkAt(uri, range, false), range),
        leave: leaveLink,
      }),
    );
    term.open(host);
    host.dataset.renderer = 'dom';
    // For the smoke test, which checks a row's width against its cells.
    host.dataset.cols = String(term.cols);
    const resized = term.onResize(({ cols }) => (host.dataset.cols = String(cols)));

    // WebGL only while the terminal is on screen. Every tab stays mounted, and each WebGL context counts against
    // Chromium's limit of 16 live ones: past it the oldest is dropped and that terminal would stay on the slower DOM
    // renderer for good. A hidden terminal draws nothing, so it gives its context back and asks for a new one when it shows.
    let webgl: WebglAddon | null = null;
    let webglHistory = NO_LOSSES;
    const unloadWebgl = () => {
      if (!webgl) return;
      const addon = webgl;
      webgl = null;
      // Disposing takes the canvases out of the host but leaves their contexts alive until garbage collection; free
      // them right after (the canvases are collected first, they are gone from the host afterwards).
      const canvases = [...host.querySelectorAll('canvas')];
      addon.dispose();
      releaseWebglContexts(canvases);
      host.dataset.renderer = 'dom';
    };
    const loadWebgl = () => {
      if (webgl || !mayUseWebgl(webglHistory)) return;
      let addon: WebglAddon | undefined;
      try {
        addon = new WebglAddon();
        const loaded = addon;
        // After a loss the terminal draws with the DOM renderer until it shows again, then tries once more (a few times at most).
        loaded.onContextLoss(() => {
          if (webgl !== loaded) return;
          webglHistory = recordLoss(webglHistory, Date.now());
          unloadWebgl();
        });
        term.loadAddon(loaded);
        webgl = loaded;
        host.dataset.renderer = 'webgl';
      } catch {
        // The DOM renderer is fine; WebGL is just faster. Counted like a loss, so a failing driver isn't tried on every show.
        webglHistory = recordLoss(webglHistory, Date.now());
        addon?.dispose();
      }
    };
    // A terminal that is on screen now loads WebGL right away; one that mounts hidden waits for the size observer below.
    let hidden = !host.offsetParent;
    if (!hidden) loadWebgl();
    termRef.current = term;
    fitRef.current = fit;

    // Use the font from the user's own terminal when we can find it (asked once per window).
    userFont ??= client.call('terminal.font', {}).then((r): DetectedFont => r, () => ({ fontFamily: null }));
    void userFont.then((font) => {
      if (termRef.current !== term || (!font.fontFamily && !font.fontFamilies?.length)) return;
      term.options.fontFamily = terminalFontFamily(font, FALLBACK_FONTS);
      fit.fit();
    });

    // App shortcuts (⌘J, ⌘N, ⌘O…) must reach the window instead of the shell.
    term.attachCustomKeyEventHandler((event) => {
      // Nothing runs any more, so Escape closes the tab (as its × does).
      if (exitedRef.current && event.key === 'Escape') {
        if (event.type === 'keydown') onCloseRef.current();
        return false;
      }
      // ⌘K clears the screen and scrollback, as in Terminal and iTerm; the palette opens with ⌘⇧P here.
      // `data-cleared` counts the clears, for the smoke test (the WebGL renderer keeps the text out of the DOM).
      if (matches(event, 'terminal.clear')) {
        if (event.type === 'keydown') {
          term.clear();
          host.dataset.cleared = String(Number(host.dataset.cleared ?? 0) + 1);
        }
        return false;
      }
      if (matches(event, 'session.new-from-selection') && sessionId && term.hasSelection()) {
        if (event.type === 'keydown') newFromSelectionRef.current(term.getSelection());
        return false;
      }
      // Shift+F10 and the menu key open the same menu as a right-click, at the terminal's top left.
      if (isContextMenuKey(event)) {
        if (event.type === 'keydown') setMenu({ ...contextMenuPoint(null, host.getBoundingClientRect(), window.innerHeight), selection: term.getSelection(), link: null });
        return false;
      }
      // ⌃⇥ and ⌃⇧⇥ move between sessions, as everywhere else in the window; ⌃` hides the terminal, as in VS Code.
      if (matches(event, 'session.next') || matches(event, 'session.previous') || matches(event, 'terminal.toggle')) return false;
      if (currentPlatform() !== 'darwin') {
        // As in Windows Terminal: Ctrl+C copies what is selected (and stops the program when nothing is), Ctrl+V
        // and Ctrl+Shift+V paste through the browser (the shell would get ^V), Ctrl+Shift+C copies.
        const key = event.key.toLowerCase();
        const plainCtrl = event.ctrlKey && !event.altKey && !event.metaKey;
        if (plainCtrl && key === 'c' && (event.shiftKey || term.hasSelection())) {
          if (event.type === 'keydown') void navigator.clipboard.writeText(term.getSelection()).catch(() => {});
          return false;
        }
        if (plainCtrl && key === 'v') return false;
      }
      // The rest of the app's keys (⌘ on macOS, Ctrl+Shift elsewhere) go to the window; ⌘C, ⌘V and ⌘A stay here.
      return !(appKeyInTerminal(event) && !(currentPlatform() === 'darwin' && ['c', 'v', 'a'].includes(event.key.toLowerCase())));
    });

    let disposed = false;
    // The replay holds queries (background color, cursor position) that programs asked long ago. xterm answers them again,
    // and those answers must not reach the shell, which would show them as typed text. What you type meanwhile does: a
    // terminal on another computer that prints a lot is replayed again and again.
    let replaying = 0;
    const offData = client.on('terminal.data', (message) => {
      if (message.id !== id) return;
      if (message.replay) showRecent(message.data);
      else if (message.data) term.write(message.data);
      if (!message.ended) return;
      // It takes no keys any more, and is asked for again once its computer was away and is back.
      attached = false;
      shownRef.current = false;
      term.options.disableStdin = true;
      term.write(HIDE_CURSOR);
    });
    const offNotSent = client.on('terminal.notSent', (message) => message.id === id && onNotSentRef.current?.());
    // Everything shown makes way for the recent output. The reset goes through the same queue as the output, so what
    // was still waiting to be drawn can't come after it.
    const showRecent = (recent: string) => {
      replaying++;
      term.write(replaced(recent), () => replaying--);
      // The replay shows the cursor again.
      if (exitedRef.current) term.write(HIDE_CURSOR);
      shownRef.current = true;
      term.options.disableStdin = exitedRef.current;
      // Hidden behind another tab it has no size of its own, and would give the terminal there a wrong one. It fits once it shows.
      if (!host.offsetParent) return;
      fit.fit();
      void client.call('terminal.resize', { id, cols: term.cols, rows: term.rows }).catch(() => {});
    };
    let attached = false;
    shownRef.current = false;
    attachRef.current = () => {
      if (attached || disposed) return;
      attached = true;
      void client
        .call('terminal.attach', { id })
        .then(({ replay }) => void (disposed || showRecent(replay)))
        .catch((error: Error) => {
          if (disposed) return;
          term.write(attachFailed(error, there !== undefined));
          attached = false;
        });
    };
    if (!awayRef.current) attachRef.current();
    const input = term.onData((data) => {
      if (!replaying || !isAnswer(data)) void client.call('terminal.write', { id, data }).catch(() => disposed || onNotSentRef.current?.());
    });

    // Follow the panel's size; tell the process its new dimensions (debounced while dragging).
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      if (!host.offsetParent) {
        hidden = true;
        unloadWebgl();
        return;
      }
      fit.fit();
      // Without WebGL (it was given up, or its context was lost), xterm draws rows as text, spaced to fit each letter's
      // measured width. Rows drawn while the terminal was hidden (another tab, the panel closed) measured 0px letters
      // and came out spread wide; draw them all again now that letters measure. WebGL comes back first, after the fit.
      if (hidden) {
        hidden = false;
        loadWebgl();
        term.refresh(0, term.rows - 1);
      }
      checkSpacing();
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => void client.call('terminal.resize', { id, cols: term.cols, rows: term.rows }).catch(() => {}), 80);
    });
    observer.observe(host);

    // The redraw above needs the size observer to see the terminal hide and show. xterm 6.0 also draws a hidden
    // terminal's rows on a blur, a scroll or a renderer swap, and keeps the rows' default spacing from when it was
    // set up hidden (xterm.js #6208). So look at the spacing itself: after each draw, and whenever the terminal comes
    // into view. Rows spaced from 0px letters are measured and drawn again. `data-respaced` counts it, to tell when it happened.
    let spacingFrame = 0;
    let spacingTimer: ReturnType<typeof setTimeout> | undefined;
    let respacedAt = 0;
    const respaceIfSpread = () => {
      spacingFrame = 0;
      if (webgl || !host.offsetParent) return;
      const rows = host.querySelector<HTMLElement>('.xterm-rows');
      const screen = host.querySelector('.xterm-screen');
      if (!rows || !screen || !term.cols) return;
      const spacings = [rows.style.letterSpacing, ...[...rows.querySelectorAll<HTMLElement>('span')].map((span) => span.style.letterSpacing)];
      if (!lettersSpread(screen.getBoundingClientRect().width / term.cols, spacings)) return;
      // Once a second at most, so letters that still measure 0px can't keep it redrawing.
      const wait = respacedAt + 1000 - Date.now();
      if (wait > 0) {
        clearTimeout(spacingTimer);
        spacingTimer = setTimeout(checkSpacing, wait);
        return;
      }
      respacedAt = Date.now();
      measureAgain(term);
      host.dataset.respaced = String(Number(host.dataset.respaced ?? 0) + 1);
    };
    function checkSpacing() {
      spacingFrame ||= requestAnimationFrame(respaceIfSpread);
    }
    const rendered = term.onRender(checkSpacing);
    const inView = new IntersectionObserver((entries) => {
      if (entries.at(-1)?.isIntersecting) checkSpacing();
    });
    inView.observe(host);

    // A new theme (or an edit to its file) recolours open terminals.
    const offTheme = useThemes.subscribe((state, previous) => {
      if (state.active !== previous.active) term.options.theme = terminalTheme();
    });

    return () => {
      disposed = true;
      host.removeEventListener('mousedown', onPress, true);
      leaveLink();
      clearTimeout(resizeTimer);
      clearTimeout(spacingTimer);
      cancelAnimationFrame(spacingFrame);
      observer.disconnect();
      inView.disconnect();
      rendered.dispose();
      resized.dispose();
      offTheme();
      input.dispose();
      offData();
      offNotSent();
      void client.call('terminal.detach', { id }).catch(() => {});
      // Disposing takes the WebGL canvas out of the host but leaves its context alive until garbage collection;
      // free it right after, or toggling the terminal fast runs into Chromium's limit on live contexts.
      const canvases = [...host.querySelectorAll('canvas')];
      webgl = null;
      term.dispose();
      releaseWebglContexts(canvases);
      termRef.current = null;
    };
  }, [client, id]);

  // An exited terminal takes no input, nor does one whose computer is away: hide the cursor so it doesn't look like it does. Restart shows it again.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    if (away) shownRef.current = false;
    const types = takesKeys({ exited, there: there !== undefined, shown: shownRef.current });
    term.options.disableStdin = !types;
    term.write(types ? SHOW_CURSOR : HIDE_CURSOR);
  }, [exited, away, client, id]);

  // Its computer is back: a terminal that couldn't be shown yet is now. One that was shown comes back by itself.
  useEffect(() => {
    if (!away) attachRef.current();
  }, [away]);

  // One on another computer can come up by itself while you type elsewhere: it takes the keys only when you asked for it.
  const remote = there !== undefined;
  const asked = useTerminals((s) => remote && (s.keysFor === sessionId || s.keysFor === id));
  useEffect(() => {
    if (!active) return;
    if (asked) useTerminals.getState().giveKeys(null);
    requestAnimationFrame(() => {
      fitRef.current?.fit();
      if (!remote || asked) termRef.current?.focus();
    });
  }, [active, remote, asked]);
  // Its view goes while it has the keys (another dock, `/clear` there): the view that takes its place gets them.
  useLayoutEffect(() => {
    const host = hostRef.current;
    return () => {
      if (remote && host?.contains(document.activeElement)) useTerminals.getState().giveKeys(id);
    };
  }, [remote, id]);

  const copy = (text: string) => void navigator.clipboard.writeText(text).catch(() => {});
  const paste = () => void navigator.clipboard.readText().then((text) => text && termRef.current?.paste(text), () => {});
  const messageBox = there ? there.draftKey : sessionId;
  const askClaude = (ask: 'explain' | 'fix', selection: string) => {
    if (!messageBox || !sessionId) return;
    showMessageBox(sessionId);
    useDrafts.getState().requestQuote(messageBox, terminalPrompt(ask, selection), { plain: true });
  };
  const entries = (selection: string, link: TerminalLink | null): MenuEntry[] => {
    const has = selection.trim().length > 0;
    return [
      ...(link
        ? ([
            { label: 'Open link', icon: <Globe size={14} />, onSelect: () => openLink(link, false), data: { 'data-terminal-open-link': true } },
            { label: 'Copy link', icon: <Link size={14} />, onSelect: () => copy(link.address), data: { 'data-terminal-copy-link': true } },
            ...(inAppAddress(link.address, browserEnabled)
              ? [{ label: 'Open in the system browser', icon: <ExternalLink size={14} />, onSelect: () => openLink(link, true), data: { 'data-terminal-open-link-system': true } }]
              : []),
            'separator',
          ] satisfies MenuEntry[])
        : []),
      { label: 'Copy', icon: <Copy size={14} />, disabled: !has, onSelect: () => copy(selection) },
      { label: 'Paste', icon: <Clipboard size={14} />, disabled: exited || away, onSelect: paste },
      { label: 'Select all', onSelect: () => termRef.current?.selectAll() },
      ...(sessionId
        ? ([
            'separator',
            ...(messageBox
              ? [
                  { label: 'Explain with Claude', icon: <MessageSquareText size={14} />, disabled: !has, onSelect: () => askClaude('explain', selection) },
                  { label: 'Fix with Claude', icon: <Wrench size={14} />, disabled: !has, onSelect: () => askClaude('fix', selection) },
                ]
              : []),
            { label: 'New session from selection', icon: <Plus size={14} />, disabled: !has, hint: formatKeys(keysFor('session.new-from-selection')), onSelect: () => newFromSelection(selection), data: { 'data-terminal-new-session': true } },
          ] satisfies MenuEntry[])
        : []),
    ];
  };

  // The padding sits on a wrapper: the fit addon sizes the terminal to its parent's box and would count padding there as room.
  // `isolate`: xterm stacks its own layers with z-index (the WebGL addon's full-size link canvas is z-index 2); kept
  // inside the terminal, they can't cover anything the panel puts next to it.
  return (
    <>
      <div
        className="relative isolate h-full w-full px-4 py-2.5"
        onContextMenu={(event) => {
          event.preventDefault();
          setMenu({ x: event.clientX, y: event.clientY, above: event.clientY > window.innerHeight / 2, selection: termRef.current?.getSelection() ?? '', link: fromPointer(event) ? hoveredRef.current : null });
        }}
      >
        <div ref={hostRef} className="h-full w-full" data-terminal={id} />
        {/* Where the link goes, at the edge away from it, as a browser shows it. Above xterm's own layers. */}
        {hovered && (
          <div
            className={`overlay pointer-events-none absolute left-2 z-20 max-w-[calc(100%-1rem)] rounded-md border px-2 py-1 font-mono text-meta text-muted ${hovered.top ? 'top-2' : 'bottom-2'}`}
            data-terminal-link-address={hovered.address}
          >
            <span className="line-clamp-3 break-all">{hovered.address}</span>
          </div>
        )}
      </div>
      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          above={menu.above}
          label="Terminal"
          entries={entries(menu.selection, menu.link)}
          onClose={() => {
            setMenu(null);
            termRef.current?.focus();
          }}
        />
      )}
      {asking && (
        <ConfirmDialog
          title="This link opens another site"
          body={
            <>
              The terminal shows <b className="text-text [overflow-wrap:anywhere]">{asking.shown}</b>, but the link opens <b className="text-text [overflow-wrap:anywhere]">{asking.opens}</b>.
            </>
          }
          details={
            <p className="max-h-40 overflow-y-auto rounded-md bg-code p-2.5 font-mono text-meta break-all select-text" data-terminal-link-target>
              {asking.address}
            </p>
          }
          confirmLabel="Open"
          secondary={{
            label: 'Copy link',
            onSelect: () => {
              copy(asking.address);
              setAsking(null);
            },
            data: { 'data-terminal-link-copy': true },
          }}
          data={{ 'data-terminal-link-question': true }}
          onConfirm={async () => openAddress(asking.address, asking.system)}
          onClose={() => setAsking(null)}
        />
      )}
    </>
  );
}
