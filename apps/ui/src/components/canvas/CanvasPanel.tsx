import { AppWindow, ArrowUpFromLine, Ellipsis, FolderOpen, RefreshCw, RotateCw, ScrollText, Sparkles, Square, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { CanvasListed, CanvasLogLine, CanvasSendChoice, CanvasSendQuestion, ContextItem } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { engineConnection } from '../../engine/connection.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { openWebLink } from '../../state/browserActions.ts';
import { fileManagerName } from '../../lib/platform.ts';
import { PanelResizeEdge, PanelSize, sidePanelClass } from '../transcript/PanelSize.tsx';
import { useDark } from '../transcript/VisualBlock.tsx';
import { Menu, type MenuEntry } from '../Menu.tsx';
import { Notice } from '../ui/Notice.tsx';
import { CanvasConflict } from './CanvasConflict.tsx';
import { Button } from '../ui/Button.tsx';
import { canvasPageElement, canvasPageKey, dropCanvasPage, reloadCanvasPage, showCanvasPage } from './canvasPages.ts';
import { atLogEnd, canvasStartsItself, canvasView, changeContext, composeHere, logTime, logTone } from './canvasPanel.ts';
import { composeRoute } from './canvasView.ts';
import { composeElsewhere } from './composeElsewhere.ts';
import { CanvasSendDialog } from './CanvasSendDialog.tsx';
import { CanvasStartDialog, type CanvasStartAsk } from './CanvasStartDialog.tsx';
import { CanvasConfigure } from './CanvasConfigure.tsx';

/** What a canvas asked to put in a message box (`host.compose`). */
export interface CanvasComposed {
  text: string;
  items: ContextItem[];
  /** For another project (its folder), a repository none of your projects is (`repo`), or one of your companions. */
  target: { folder: string | null; repo: string | null; companion: { id: string; name: string } | null } | null;
}

interface CanvasPanelProps {
  /** The session beside it, or null (the activity bar's canvas view before a session started). */
  sessionId: string | null;
  /** The session's title, which the canvas hears (`host.context()`). */
  sessionTitle: string;
  /** This session's pane is the active one: what a canvas composes goes to its message box. */
  active: boolean;
  /** The folder it is used from: the session's (the canvas runs in its checkout), the project picked, or null. */
  cwd: string | null;
  /** The session's project, which a composed message for another project is told apart from. */
  projectRoot?: string | null;
  canvas: CanvasListed;
  /** `panel`: in a session's side panel. `view`: across the main area, from the activity bar. */
  variant?: 'panel' | 'view';
  /** The page's key (`canvasPageKey`); by default the session's. */
  pageKey?: string;
  /** More in the header, before its buttons (the view's project picker). */
  headerExtra?: ReactNode;
  /** The draft of the box `host.compose` fills: an open thread's, by default the session's. */
  composeKey?: string | undefined;
  /** Where `host.compose` goes, in place of the session's message box. */
  onCompose?(composed: CanvasComposed): void;
  /**
   * Change this canvas: where its chips go (the canvas's folder, and after a failure its log), in place of the
   * session's message box.
   */
  onChangeCanvas?(items: ContextItem[], text?: string): void;
  width?: number;
  onWidth?(width: number): void;
  /** Full: the panel takes the whole session area (`useRightPanel().full`). */
  full?: boolean;
  onFull?(full: boolean): void;
  onClose?(): void;
}

/** The width of the header's ⋯ menu. */
const MORE_WIDTH = 230;

const TONE = { quiet: 'text-muted', plain: 'text-text', warn: 'text-caution', error: 'text-error' } as const;

/** The canvas's log: what it wrote and what Seshboard did with it, newest last. It stays at its end while you are there. */
function CanvasLog({ lines, tall }: { lines: CanvasLogLine[]; tall: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);
  return (
    <div
      ref={box}
      role="log"
      aria-label="Canvas log"
      tabIndex={0}
      onScroll={(event) => (follow.current = atLogEnd(event.currentTarget.scrollTop, event.currentTarget.clientHeight, event.currentTarget.scrollHeight))}
      className={`shrink-0 overflow-y-auto border-t border-border bg-bg px-3 py-1.5 font-mono text-meta select-text ${tall ? 'min-h-24 flex-1' : 'h-40'}`}
      data-canvas-log
    >
      {lines.length === 0 ? (
        <p className="text-muted">Nothing in the log yet.</p>
      ) : (
        lines.map((line, index) => (
          <p key={`${line.at}-${index}`} className={`break-words whitespace-pre-wrap ${TONE[logTone(line)]}`} data-canvas-log-line={line.from} data-canvas-log-level={line.level}>
            <span className="text-muted">{logTime(line.at)}</span> {line.from === 'seshboard' ? <span className="text-muted">Seshboard: </span> : line.level !== 'info' ? `${line.level}: ` : ''}
            {line.text}
          </p>
        ))
      )}
    </div>
  );
}

/**
 * One of the project's canvases in the side panel (docs/canvases.md): a web app from `.seshboard/canvases`, which the
 * engine runs and whose page shows here, in a partition of its own. Before its first run (and after its file
 * changed) it asks, because a canvas is the project's code running with your rights. Its page lives outside the panel
 * (`canvasPages.ts`), so it is as you left it when the panel comes back to the front.
 */
export function CanvasPanel({ sessionId, sessionTitle, active, cwd, projectRoot, canvas, variant = 'panel', pageKey: givenKey, headerExtra, composeKey, onCompose, onChangeCanvas, width = 0, onWidth, full = false, onFull, onClose }: CanvasPanelProps) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [log, setLog] = useState<CanvasLogLine[]>([]);
  const slot = useRef<HTMLDivElement>(null);
  const view = canvasView(canvas, opening, error);
  const title = canvas.title ?? canvas.name;
  const pageKey = givenKey ?? canvasPageKey(sessionId ?? '', canvas.id);
  const asView = variant === 'view';

  const open = useCallback(async () => {
    if (!client) return;
    setOpening(true);
    setError(null);
    try {
      await client.call('canvases.open', { cwd, id: canvas.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setOpening(false);
    }
  }, [client, cwd, canvas.id]);

  // Trusted and not running: the panel starts it. A failure waits for Try again, a canvas you stopped for Start.
  const startsItself = canvasStartsItself(canvas, error) && !opening && client !== null;
  useEffect(() => {
    if (startsItself) void open();
  }, [startsItself, open]);

  const trust = async () => {
    if (!client) return;
    setError(null);
    try {
      await client.call('canvases.trust', { cwd, id: canvas.id, hash: canvas.hash });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  // Stop clears a failure and ends the process: the panel then starts it fresh.
  const restart = async () => {
    if (!client) return;
    setError(null);
    await client.call('canvases.stop', { cwd, id: canvas.id }).catch(() => {});
  };
  // Restart from the header: the canvas runs its latest code (after an agent changed it). A changed canvas.mjs asks for
  // trust first; otherwise the panel starts it again by itself.
  const [restarting, setRestarting] = useState(false);
  const restartNow = async () => {
    if (restarting) return;
    setRestarting(true);
    try {
      await restart();
    } finally {
      setRestarting(false);
    }
  };
  // Stop from the header: it stays stopped, here and in every other session, until Start.
  const stop = () => void client?.call('canvases.stop', { cwd, id: canvas.id, hold: true }).catch(() => {});

  // The page, over this panel's slot while it runs. Stopped, failed or changed, the page goes.
  const url = view === 'page' ? canvas.url : null;
  useEffect(() => {
    if (url && slot.current) return showCanvasPage(pageKey, canvas.id, url, canvas.partition, slot.current);
    if (view !== 'starting') dropCanvasPage(pageKey);
  }, [url, view, pageKey, canvas.partition, canvas.id]);

  // The log: read while it shows (the header's button, or under a failure), and again when the engine says it grew.
  const logShows = showLog || view === 'failed';
  const readLog = useCallback(() => {
    if (client) void client.call('canvases.log', { cwd, id: canvas.id }).then((r) => setLog(r.lines), () => {});
  }, [client, cwd, canvas.id]);
  // Where it runs for this session: its events name that folder.
  const runsIn = canvas.folder;
  useEffect(() => {
    if (!logShows || !client) return;
    readLog();
    return client.on('canvases.logged', (event) => event.id === canvas.id && event.folder === runsIn && readLog());
  }, [logShows, client, readLog, canvas.id, runsIn, canvas.state]);

  // The canvas hears which session shows it, and the look (`host.context()`), once it runs and when either changes.
  const dark = useDark();
  const running = view === 'page';
  useEffect(() => {
    if (client && running) void client.call('canvases.shown', { cwd, id: canvas.id, sessionId, title: sessionTitle.slice(0, 300), theme: dark ? 'dark' : 'light' }).catch(() => {});
  }, [client, running, cwd, canvas.id, sessionId, sessionTitle, dark]);

  // `host.compose`: text and chips for this session's message box, when the canvas is used here. Nothing is sent.
  useEffect(
    () =>
      client?.on('canvases.compose', (event) => {
        if (event.id !== canvas.id || event.folder !== runsIn) return;
        if (!composeHere(document.activeElement, canvasPageElement(pageKey), active)) return;
        if (onCompose) return onCompose({ text: event.text, items: event.items, target: event.target });
        if (!sessionId) return;
        // For another project: a new session there, as the VS Code companion sends one; a stranger's repository: clone it.
        const hereCompanion = useCompanions.getState().companions.find((c) => c.sessionId === sessionId)?.id ?? null;
        const route = composeRoute(event.target, projectRoot ?? null, hereCompanion);
        if (route.kind !== 'here') return composeElsewhere(route, { text: event.text, items: event.items });
        const box = composeKey ?? sessionId;
        if (event.items.length) useDrafts.getState().addContext(box, event.items);
        if (event.text.trim()) useDrafts.getState().requestQuote(box, event.text, { plain: true });
        else useDrafts.getState().requestFocus(box);
      }),
    [client, canvas.id, runsIn, sessionId, active, pageKey, composeKey, onCompose, projectRoot],
  );

  // `host.openUrl`: a web page in this session's browser, or across the main area the Browser view. Only the panel that
  // would take a compose opens it, so a canvas nobody looks at opens nothing.
  useEffect(
    () =>
      client?.on('canvases.openUrl', (event) => {
        if (event.id !== canvas.id || event.folder !== runsIn) return;
        if (!composeHere(document.activeElement, canvasPageElement(pageKey), active)) return;
        openWebLink(event.url, sessionId);
      }),
    [client, canvas.id, runsIn, sessionId, active, pageKey],
  );

  // `host.showSession`: the session comes to the front, as a click on its row does. The same panel as a compose takes it.
  useEffect(
    () =>
      client?.on('canvases.showSession', (event) => {
        if (event.id !== canvas.id || event.folder !== runsIn) return;
        if (!composeHere(document.activeElement, canvasPageElement(pageKey), active)) return;
        useSessions.getState().select(event.sessionId);
      }),
    [client, canvas.id, runsIn, active, pageKey],
  );

  // `host.startSessions`: the panel that would take a compose asks you. Another window's answer, or the wait running
  // out, closes the dialog here too.
  const [startAsk, setStartAsk] = useState<CanvasStartAsk | null>(null);
  useEffect(() => {
    if (!client) return;
    const asked = client.on('canvases.startAsk', (event) => {
      if (event.id !== canvas.id || event.folder !== runsIn) return;
      if (!composeHere(document.activeElement, canvasPageElement(pageKey), active)) return;
      setStartAsk({ askId: event.askId, name: event.name, starts: event.starts });
    });
    const done = client.on('canvases.startDone', ({ askId }) => setStartAsk((shown) => (shown?.askId === askId ? null : shown)));
    return () => {
      asked();
      done();
    };
  }, [client, canvas.id, runsIn, active, pageKey]);
  const answerStart = async (allow: boolean) => {
    const ask = startAsk;
    if (!ask || !client) return;
    try {
      await client.call('canvases.startAnswer', { askId: ask.askId, allow });
    } catch (e) {
      toast(`Couldn't answer ${ask.name}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setStartAsk((shown) => (shown?.askId === ask.askId ? null : shown));
    }
  };

  // `host.send`: the same panel asks you before a message goes.
  const [sendAsk, setSendAsk] = useState<(CanvasSendQuestion & { askId: string }) | null>(null);
  const openSend = useRef<string | null>(null);
  openSend.current = sendAsk?.askId ?? null;
  useEffect(() => {
    if (!client) return;
    const asked = client.on('canvases.sendAsk', (event) => {
      if (event.canvas.id !== canvas.id || event.folder !== runsIn) return;
      if (!composeHere(document.activeElement, canvasPageElement(pageKey), active)) return;
      setSendAsk(event);
    });
    const done = client.on('canvases.sendDone', ({ askId }) => setSendAsk((shown) => (shown?.askId === askId ? null : shown)));
    return () => {
      asked();
      done();
    };
  }, [client, canvas.id, runsIn, active, pageKey]);
  // The panel went with the question open: nobody can answer it any more.
  useEffect(
    () => () => {
      if (openSend.current) void client?.call('canvases.sendAnswer', { askId: openSend.current, answer: 'no' }).catch(() => {});
    },
    [client],
  );
  const answerSend = async (answer: CanvasSendChoice) => {
    const ask = sendAsk;
    if (!ask || !client) return;
    try {
      await client.call('canvases.sendAnswer', { askId: ask.askId, answer });
    } catch (e) {
      toast(`Couldn't answer ${ask.canvas.name}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSendAsk((shown) => (shown?.askId === ask.askId ? null : shown));
    }
  };

  // Change this canvas: the folder, and after a failure the reason and the log, in a message box. Nothing is sent.
  const failure = view === 'failed' ? (error ?? canvas.error ?? 'it stopped.') : null;
  const changeWith = (items: ContextItem[], text: string) => {
    if (onChangeCanvas) return onChangeCanvas(items, text);
    if (!sessionId) return;
    useDrafts.getState().addContext(sessionId, items);
    useDrafts.getState().requestQuote(sessionId, text, { plain: true });
  };
  const changeCanvas = () => changeWith(changeContext(canvas, failure, failure === null ? [] : log), onChangeCanvas ? '' : `Change the canvas "${canvas.name}". Call canvas_guide before you change it.`);
  const canChange = canvas.trusted && (onChangeCanvas !== undefined || sessionId !== null);

  // The header's ⋯ menu: what you do with the canvas less often than look at it.
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  // Show in Finder: the canvas's own folder (its code), through the file manager Seshboard lists.
  const finder = useHosts((s) => s.editors.find((editor) => editor.kind === 'finder'));
  const showFolder = () => {
    if (!client || !finder) return;
    client.call('editors.open', { path: canvas.dir, editorId: finder.id, keepDefault: true }).catch((e: unknown) => toast(`Couldn't open the folder: ${e instanceof Error ? e.message : String(e)}`));
  };
  const moreEntries: MenuEntry[] = [
    ...(canChange ? [{ label: 'Change with an agent…', icon: <Sparkles size={13} aria-hidden />, onSelect: changeCanvas, data: { 'data-canvas-change': true } } satisfies MenuEntry] : []),
    ...((view === 'page' || view === 'failed') && !restarting ? [{ label: 'Restart with its latest code', icon: <RefreshCw size={13} aria-hidden />, disabled: !client, onSelect: () => void restartNow(), data: { 'data-canvas-restart': true } } satisfies MenuEntry] : []),
    ...(view === 'page' ? [{ label: 'Reload the page', icon: <RotateCw size={13} aria-hidden />, onSelect: () => reloadCanvasPage(pageKey), data: { 'data-canvas-reload': true } } satisfies MenuEntry] : []),
    ...(finder ? [{ label: `Show in ${fileManagerName()}`, icon: <FolderOpen size={13} aria-hidden />, disabled: !client, onSelect: showFolder, data: { 'data-canvas-show-folder': true } } satisfies MenuEntry] : []),
    ...(canvas.trusted ? [{ label: showLog ? 'Hide the log' : 'Show the log', icon: <ScrollText size={13} aria-hidden />, onSelect: () => setShowLog((on) => !on), data: { 'data-canvas-log-toggle': true } } satisfies MenuEntry] : []),
    // A project's canvas becomes one of yours: a copy in your canvases folder that keeps working on this project.
    ...(canvas.source === 'project' && cwd ? [{ label: 'Promote to my canvases', icon: <ArrowUpFromLine size={13} aria-hidden />, disabled: !client, onSelect: () => promoteCanvas(cwd, canvas.id, canvas.name), data: { 'data-canvas-promote': canvas.id } } satisfies MenuEntry] : []),
  ];
  if (view === 'page' || view === 'starting') {
    if (moreEntries.length) moreEntries.push('separator');
    moreEntries.push({ label: 'Stop', icon: <Square size={12} aria-hidden />, disabled: !client, onSelect: stop, data: { 'data-canvas-stop': true } });
  }

  const onKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || view === 'page' || !onClose) return;
    if (event.defaultPrevented || document.querySelector('[role=menu], [role=dialog], [role=alertdialog]')) return;
    event.preventDefault();
    onClose();
  };

  return (
    <aside
      aria-label={title}
      tabIndex={-1}
      onKeyDown={onKey}
      className={asView ? 'relative flex min-h-0 min-w-0 flex-1 flex-col bg-bg outline-none' : sidePanelClass(full)}
      style={full || asView ? undefined : { width }}
      data-canvas-panel={canvas.id}
      data-canvas-view={view}
      data-canvas-variant={variant}
    >
      {!full && !asView && onWidth && <PanelResizeEdge width={width} onWidth={onWidth} label={`${title} panel width`} />}
      <header className="@container/toolbar flex h-10 shrink-0 items-center gap-1 border-b border-border px-3">
        <AppWindow size={14} aria-hidden className="mr-1 shrink-0 text-muted" />
        <h2 className={`min-w-0 grow truncate font-semibold text-text ${asView ? 'text-title' : 'text-ui'}`}>{title}</h2>
        {headerExtra}
        <CanvasConfigure canvas={canvas} cwd={cwd} />
        {restarting && (
          <span role="status" aria-label={`Restarting ${canvas.name}…`} data-tooltip="Restarting…" className="flex size-7 shrink-0 items-center justify-center text-muted" data-canvas-restarting>
            <RefreshCw size={14} aria-hidden className="animate-spin" />
          </span>
        )}
        {moreEntries.length > 0 && (
          <Button
            ref={moreButton}
            variant="quiet"
            size="sm"
            iconOnly
            icon={<Ellipsis size={15} aria-hidden />}
            aria-label={`More for ${canvas.name}`}
            aria-haspopup="menu"
            aria-expanded={more !== null}
            data-tooltip="More"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setMore(more ? null : { x: rect.right - MORE_WIDTH, y: rect.bottom + 4 });
            }}
            data-canvas-more
          />
        )}
        {onFull && <PanelSize full={full} onChange={onFull} />}
        {onClose && <Button variant="quiet" size="sm" iconOnly icon={<X size={14} aria-hidden />} aria-label={`Close ${title}`} onClick={onClose} data-canvas-close />}
      </header>
      {canvas.source === 'user' && <CanvasConflict canvasId={canvas.id} name={canvas.name} onMerge={changeWith} className="mx-3 mt-2 shrink-0" />}
      {canvas.newer && view === 'page' && (
        <Notice
          tone="info"
          className="mx-3 mt-2 shrink-0"
          actions={
            <Button size="sm" onClick={() => void restartNow()} disabled={!client || restarting} aria-busy={restarting} data-canvas-newer-restart>
              {restarting ? 'Restarting…' : 'Restart'}
            </Button>
          }
          data-canvas-newer
        >
          {`A newer version of ${canvas.name} is here. Restart to use it${canvas.trusted ? '' : ' (it asks for trust first)'}.`}
        </Notice>
      )}
      {more && moreEntries.length > 0 && <Menu x={more.x} y={more.y} entries={moreEntries} width={MORE_WIDTH} label={`More for ${canvas.name}`} anchor={moreButton} onClose={() => setMore(null)} />}
      {view === 'page' ? (
        <div ref={slot} className="min-h-0 flex-1 bg-white" data-canvas-slot />
      ) : (
        <div className={`flex flex-col gap-3 overflow-y-auto px-4 py-4 text-body ${view === 'failed' ? 'shrink-0' : 'min-h-0 flex-1'}`}>
          {view === 'trust' && (
            <>
              <h3 className="text-ui font-semibold text-text">Run this canvas?</h3>
              <p className="text-muted">A canvas is code from this project. It runs on your computer with your rights, like a script you start in a terminal. Seshboard asks again when its file changes.</p>
              <p className="rounded-md border border-border bg-bg px-2.5 py-1.5 font-mono text-meta break-all text-text select-text" data-canvas-dir>
                {canvas.dir}
              </p>
              {error && (
                <p role="alert" className="text-meta text-error">
                  {error}
                </p>
              )}
              <div className="flex items-center gap-2">
                <Button variant="primary" size="md" onClick={() => void trust()} disabled={!client} data-canvas-trust>
                  Trust and run
                </Button>
                <Button size="md" onClick={onClose}>
                  Not now
                </Button>
              </div>
            </>
          )}
          {view === 'starting' && (
            <p role="status" className="text-muted">
              Starting {canvas.name}…
            </p>
          )}
          {view === 'failed' && (
            <>
              <p role="alert" className="text-error" data-canvas-error>
                {`${canvas.name} didn't start: ${error ?? canvas.error ?? 'it stopped.'}`}
              </p>
              <div>
                <Button size="md" onClick={() => void restart()} disabled={!client} data-canvas-retry>
                  Try again
                </Button>
              </div>
            </>
          )}
          {view === 'stopped' && (
            <>
              <p role="status" className="text-muted" data-canvas-stopped>
                {canvas.held ? `${canvas.name} is stopped. It uses nothing until you start it.` : `${canvas.name} is not running.`}
              </p>
              <div>
                <Button variant="primary" size="md" onClick={() => void open()} disabled={!client} data-canvas-start>
                  Start
                </Button>
              </div>
            </>
          )}
        </div>
      )}
      {logShows && <CanvasLog lines={log} tall={view === 'failed'} />}
      {sendAsk && <CanvasSendDialog key={sendAsk.askId} ask={sendAsk} onAnswer={answerSend} />}
      {startAsk && <CanvasStartDialog key={startAsk.askId} ask={startAsk} onAnswer={answerStart} />}
    </aside>
  );
}

/**
 * Promote to my canvases: a copy of a project's canvas in your canvases folder, with a settings.json that keeps it on
 * this project (Configure in its header adds projects and companions). The project keeps its own.
 */
export function promoteCanvas(cwd: string, id: string, name: string): void {
  const connection = engineConnection.getSnapshot();
  if (connection.status !== 'connected') return;
  void connection.client.call('canvases.copyToMine', { cwd, id }).then(
    ({ id: mine }) =>
      toast(`${name} is one of your canvases now, as ${mine.slice(1)}`, {
        body: 'It works on this project. Configure in its header adds projects and companions. It asks for trust before it runs.',
        actions: [{ label: 'Open Settings › Canvases', onSelect: () => useSessions.getState().openSettings('canvases'), data: { 'data-canvas-promoted-settings': mine } }],
        data: { 'data-canvas-promoted': mine },
      }),
    (e: Error) => toast(`Couldn't promote ${name}: ${e.message}`),
  );
}
