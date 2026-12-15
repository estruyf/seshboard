import { useEffect, useMemo, useRef, useState } from 'react';
import type { CompanionProject, CompanionSessions, TabMode } from '@seshboard/protocol/companion-client';
import { connect, type Connection, type ConnectionState } from '../lib/connection.ts';
import { activePage, consoleErrors } from '../lib/page.ts';
import { consoleItem, defaultTarget, pageItems, screenshotImage, targetOptions, targetSummary, waitingSessions, type ConsoleEntry } from '../lib/payload.ts';
import { consoleRow, initialMode, mainAction, sharingCard, withRequester, type PopupMode, type Send } from '../lib/popupState.ts';
import { openedTabOrigins, scriptPermissions, type ShareRequest, type ShareReply } from '../lib/sharedPage.ts';
import { TargetPicker } from './TargetPicker.tsx';

const preference = 'seshboard.popup.mode';
const heading = 'text-meta font-semibold uppercase tracking-wider text-muted';
const secondary = 'h-8 rounded-md border border-border bg-card font-medium hover:border-faint disabled:opacity-50';

/** One recipient for copies and new shares. An existing share always keeps its own recipient. */
export function App() {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [state, setState] = useState<ConnectionState>({ kind: 'connecting' });
  const [sessions, setSessions] = useState<CompanionSessions | null>(null);
  const [projects, setProjects] = useState<{ projects: CompanionProject[]; matched: string | null } | null>(null);
  const [page, setPage] = useState<Awaited<ReturnType<typeof activePage>>>();
  const [include, setInclude] = useState({ selection: true, page: false, console: true, screenshot: false });
  const [errors, setErrors] = useState<ConsoleEntry[] | null>(null);
  const [shot, setShot] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [send, setSend] = useState<Send>({ kind: 'idle' });
  const [mode, setMode] = useState<PopupMode>('send');
  const [share, setShare] = useState<ShareReply | null>(null);
  const [busy, setBusy] = useState(false);
  const [level, setLevel] = useState<TabMode>('read');
  const [shareOpened, setShareOpened] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState('');
  const primary = useRef<HTMLButtonElement>(null);
  const fail = (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason));

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.defaultPrevented || event.repeat) return;
      event.preventDefault();
      primary.current?.click();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);

  const updateShare = async (request: ShareRequest) => {
    setBusy(true);
    setError('');
    try {
      const reply: ShareReply = await browser.runtime.sendMessage(request);
      if (!reply || reply.error) throw new Error(reply?.error || 'The extension did not answer.');
      setShare(reply);
      setNow(Date.now());
      setLevel(reply.mode ?? 'read');
      if (request.action === 'status') {
        if (reply.suggested) setTarget(`session:${reply.suggested.sessionId}`);
        setMode(initialMode(reply.openShare || reply.suggested ? 'share' : localStorage.getItem(preference), !!reply.target));
      } else if (request.action === 'share' || request.action === 'stop') {
        setMode('send');
        setShareOpened(false);
      }
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const conn = connect();
    setConnection(conn);
    const stop = conn.onState(setState);
    void activePage().then((tab) => {
      setPage(tab);
      if (!tab) return;
      if (/^https?:/.test(tab.url)) void updateShare({ type: 'tabSharing', action: 'status', tabId: tab.tabId, url: tab.url });
      setInclude((current) => ({ ...current, page: !tab.selection.trim() }));
      void consoleErrors(tab.tabId).then(setErrors);
    }, (reason: unknown) => { setPage(null); fail(reason); });
    return () => {
      stop();
      conn.close();
    };
  }, []);

  // Only while the popup is open: reflect desktop Stop, draft starts and reads without reading the page.
  useEffect(() => {
    if (!share?.id || !page || busy) return;
    let live = true;
    const timer = setInterval(async () => {
      try {
        const reply: ShareReply = await browser.runtime.sendMessage({ type: 'tabSharing', action: 'status', tabId: page.tabId } satisfies ShareRequest);
        if (!live) return;
        if (!reply || reply.error) throw new Error(reply?.error || 'The extension did not answer.');
        setNow(Date.now());
        setShare(reply);
        if (!reply.target) setLevel('read');
      } catch (reason) {
        if (live) fail(reason);
      }
    }, 1000);
    return () => { live = false; clearInterval(timer); };
  }, [share?.id, page, busy]);

  useEffect(() => {
    if (!connection || state.kind !== 'connected' || page === undefined) return;
    let live = true;
    void Promise.all([connection.client.call('sessions.list', { folders: [] }), connection.client.call('projects.list', { url: page && page.url.length <= 2000 ? page.url : undefined })]).then(
      ([list, found]) => {
        if (!live) return;
        setSessions(list);
        setProjects(found);
      },
      (reason: unknown) => { if (live) fail(reason); },
    );
    return () => { live = false; };
  }, [connection, state.kind, page]);

  const options = useMemo(() => sessions && projects
    ? withRequester(targetOptions(sessions.sessions, sessions.focused, projects.projects, projects.matched), share?.suggested)
    : [], [sessions, projects, share?.suggested]);
  const value = target ?? defaultTarget(options, sessions?.focused ?? null, projects?.matched ?? null);
  const chosen = options.find((o) => o.value === value) ?? null;
  const linked = share?.target;
  const pickerValue = mode === 'share' && linked ? (linked.kind === 'session' ? `session:${linked.sessionId}` : `new:${linked.cwd}`) : value;
  const card = sharingCard(share, now);
  const changeLevel = (next: TabMode) => {
    if (share?.id && page) void updateShare({ type: 'tabSharing', action: 'level', tabId: page.tabId, id: share.id, mode: next });
  };
  const toggleGroup = async (enabled: boolean) => {
    setError('');
    setBusy(true);
    try {
      if (enabled && !await browser.permissions.request({ origins: openedTabOrigins })) {
        setError('Site access was not granted. Share each new tab separately.');
        return;
      }
      if (share?.id && page) await updateShare({ type: 'tabSharing', action: 'group', tabId: page.tabId, id: share.id, enabled });
      else setShareOpened(enabled);
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(false);
    }
  };
  const owner = linked?.kind === 'session'
    ? options.find((o) => o.target.kind === 'session' && o.target.sessionId === linked.sessionId)?.label || share?.label
    : share?.label;
  const site = page && /^https?:/.test(page.url) ? new URL(page.url) : null;
  const words = page?.selection.trim().split(/\s+/).filter(Boolean).length ?? 0;
  const consoleOption = consoleRow(errors?.length ?? 0);
  const errorsItem = page && errors && include.console ? consoleItem(errors, page) : null;
  const items = page ? [...pageItems(page, include), ...(errorsItem ? [errorsItem] : [])] : [];
  const image = page && shot && include.screenshot ? screenshotImage(shot, page) : null;
  const waiting = sessions ? waitingSessions(sessions.sessions) : [];
  const reveal = (sessionId: string) => {
    void connection?.client.call('session.reveal', { sessionId }).then(() => window.close(), fail);
  };
  const locked = busy || send.kind === 'sending' || send.kind === 'sent';
  const groupOption = (
    <label className="flex cursor-pointer items-start gap-2">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent" disabled={locked} checked={share?.id ? !!share.shareOpened : shareOpened}
        onChange={(event) => void toggleGroup(event.target.checked)} />
      <span>Share tabs the agent opens
        <span className="block text-meta text-muted">Requires browser access to all websites. Only tabs this agent opens through Seshboard inherit Full control.</span>
      </span>
    </label>
  );
  const action = mainAction(mode, chosen, send, items.length > 0 || !!image, busy || !page || (mode === 'share' ? !site : include.screenshot && !image), share, level);

  const chooseMode = (next: PopupMode) => {
    setMode(next);
    localStorage.setItem(preference, next);
    setLevel(share?.mode ?? 'read');
    setSend({ kind: 'idle' });
  };

  const toggle = async (key: keyof typeof include, checked: boolean) => {
    setInclude((current) => ({ ...current, [key]: checked }));
    if (key !== 'screenshot' || !checked || shot) return;
    try {
      setError('');
      const url = await browser.tabs.captureVisibleTab(undefined, { format: 'jpeg', quality: 80 });
      if (!url) throw new Error("This page can't be captured.");
      setShot(url);
    } catch (reason) {
      setInclude((current) => ({ ...current, screenshot: false }));
      fail(reason);
    }
  };

  const submit = () => {
    if (action.disabled || !connection || !page) return;
    if (mode === 'share' && linked) return changeLevel(level);
    if (!chosen) return;
    if (mode === 'share') {
      void updateShare({ type: 'tabSharing', action: 'share', tabId: page.tabId, url: page.url, target: chosen.target, label: targetSummary(chosen), mode: level, shareOpened });
      return;
    }
    setSend({ kind: 'sending' });
    connection.client.call('context.add', { target: chosen.target, items, ...(image ? { images: [image] } : {}), reveal: true }).then(
      () => {
        setSend({ kind: 'sent' });
        setTimeout(() => window.close(), 900);
      },
      (reason: unknown) => setSend({ kind: 'failed', message: reason instanceof Error ? reason.message : String(reason) }),
    );
  };

  return (
    <main className="grid gap-3 p-3.5 text-ui" data-popup>
      <header className="flex items-center gap-2">
        <img src="/images/icon-32.png" alt="" className="size-6" />
        <h1 className="text-title font-semibold">Seshboard</h1>
        <StatusDot state={state} />
      </header>
      {state.kind !== 'connected' ? <Offline state={state} onLaunch={() => connection?.launch()} /> : (
        <>
          <div className="flex items-center justify-between gap-2 rounded-md bg-card px-2.5 py-1.5 text-meta">
            <span className="shrink-0 text-muted">This tab</span>
            <span className="truncate font-mono" title={page?.url}>{site?.host || page?.title || 'Unavailable'}</span>
          </div>
          {card && share?.id && page && (
            <section aria-label="Current share" data-current-share={share.mode} className="grid gap-2 rounded-lg border border-accent-ink bg-accent/10 p-2.5">
              <h2 className="flex items-center gap-2">
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-accent" />
                <strong className="min-w-0 flex-1 truncate" title={owner ?? undefined}>{card.pending ? 'Waiting for' : 'Shared with'} {owner}</strong>
                <span className="shrink-0 text-meta text-muted">{card.detail}</span>
              </h2>
              <p className="text-meta text-muted">{card.description}</p>
              {share.mode === 'control' && groupOption}
              {share.mode === 'control' && site && <ScriptAccess origin={site.origin} />}
              {share.mode === 'control' && share.networkError && <p role="alert" className="text-meta text-error">{share.networkError}</p>}
              {linked?.kind === 'session' && (
                <button type="button" className={secondary} disabled={locked} data-focus-shared-session
                  onClick={() => reveal(linked.sessionId)}>
                  Open in Seshboard
                </button>
              )}
              <div className="flex gap-2">
                {!card.pending && <button type="button" className={`${secondary} flex-1`} disabled={locked} onClick={() => changeLevel(share.mode === 'control' ? 'read' : 'control')}>{card.change}</button>}
                <button type="button" className="h-8 flex-1 rounded-md border border-warn bg-warn font-semibold text-white disabled:opacity-50" disabled={locked}
                  data-stop-sharing onClick={() => share.id && void updateShare({ type: 'tabSharing', action: 'stop', tabId: page.tabId, id: share.id })}>
                  {card.pending ? 'Cancel sharing' : 'Stop sharing'}
                </button>
              </div>
            </section>
          )}
          <fieldset className="grid min-w-0 gap-1" disabled={locked || (mode === 'share' && !!linked)}>
            <legend className={`${heading} mb-1`}>Session</legend>
            <TargetPicker options={options} value={pickerValue} onChange={setTarget} loading={!sessions || !projects} />
          </fieldset>
          <div role="tablist" aria-label="How to use this tab" className="flex gap-0.5 rounded-lg bg-card p-0.5">
            {(['send', 'share'] as const).map((kind) => (
              <button key={kind} type="button" role="tab" id={`tab-${kind}`} aria-controls="mode-options" aria-selected={mode === kind}
                tabIndex={mode === kind ? 0 : -1} data-mode={kind} disabled={locked || (kind === 'share' && !site)} onClick={() => chooseMode(kind)}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                  event.preventDefault();
                  const other = document.getElementById(kind === 'send' ? 'tab-share' : 'tab-send');
                  other?.focus();
                  other?.click();
                }}
                className={`h-8 flex-1 rounded-md border font-semibold disabled:opacity-50 ${mode === kind ? 'border-text/10 bg-text/10' : 'border-transparent text-muted hover:text-text'}`}>
                {kind === 'send' ? 'Send once' : 'Share live'}
              </button>
            ))}
          </div>
          {mode === 'send' ? (
            <fieldset role="tabpanel" id="mode-options" aria-labelledby="tab-send" className="min-w-0" disabled={locked}>
              <legend className="sr-only">Include in this copy</legend>
              {page ? (
                <>
                  <Row label="Page address" detail={site?.host || page.title} checked={include.page} onChange={(on) => toggle('page', on)} />
                  <Row label="Screenshot" detail="visible area" checked={include.screenshot} onChange={(on) => toggle('screenshot', on)} />
                  <Row label="Console errors" {...consoleOption} checked={!consoleOption.disabled && include.console} onChange={(on) => toggle('console', on)} />
                  {words > 0 && <Row label="Selection" detail={`${words} ${words === 1 ? 'word' : 'words'} selected`} checked={include.selection} onChange={(on) => toggle('selection', on)} />}
                  {include.screenshot && shot && <img src={shot} alt="Screenshot of the page" className="mt-1 max-h-28 w-full rounded border border-border object-cover object-top" />}
                </>
              ) : <p className="text-muted">This page can't be read.</p>}
            </fieldset>
          ) : (
            <div role="tabpanel" id="mode-options" aria-labelledby="tab-share" className="grid gap-2">
              {linked && <p>{card?.pending ? 'Waiting for the new session.' : `This tab is already shared with ${owner}.`}</p>}
              {share?.suggested && chosen?.value === `session:${share.suggested.sessionId}` && (
                <p className="text-meta text-muted">This session opened the tab. It can’t read it until you share.</p>
              )}
              <fieldset className="flex min-w-0 gap-2" disabled={locked || linked?.kind === 'new'}>
                <legend className="sr-only">Access level</legend>
                {(['read', 'control'] as const).map((item) => (
                  <label key={item} className="flex-1">
                    <input className="peer sr-only" type="radio" name="share-mode" value={item} checked={level === item} onChange={() => setLevel(item)}
                      aria-labelledby={`mode-${item}`} aria-describedby={`detail-${item}`} />
                    <span className="block h-full cursor-pointer rounded-lg border border-border bg-card p-2.5 hover:border-faint peer-checked:border-accent-ink peer-checked:bg-accent/10 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-accent-ink">
                      <span className="flex items-center justify-between font-semibold" id={`mode-${item}`}>
                        {item === 'read' ? 'Read only' : 'Full control'}
                        {level === item && <span aria-hidden className="text-accent-ink">✓</span>}
                      </span>
                      <span id={`detail-${item}`} className="mt-1 block text-meta leading-4 text-muted">
                        {item === 'read' ? 'Read live page text and textarea drafts.' : 'Also click, type, submit forms, open tabs and run scripts.'}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {!linked && level === 'control' && groupOption}
              {level === 'control' && share?.mode !== 'control' && site && <ScriptAccess origin={site.origin} />}
              {!linked && chosen?.group === 'new' && <p className="text-meta text-muted">Start the session in Seshboard within five minutes. No access until you start.</p>}
            </div>
          )}
          <div className="grid gap-1.5">
            <button type="button" ref={primary} aria-keyshortcuts="Meta+Enter Control+Enter" className="min-h-10 rounded-lg bg-accent px-3 py-1 font-semibold text-on-accent disabled:opacity-50"
              disabled={action.disabled} aria-busy={busy || send.kind === 'sending'} onClick={submit} data-primary>
              {action.label}
            </button>
            {mode === 'share' && <p className="text-center text-meta text-muted">Ends when you leave this page or press Stop.</p>}
            {send.kind === 'sent' && <p role="status" className="text-center text-meta text-muted">Added to the message box. Nothing goes to the agent until you send.</p>}
            {(error || send.kind === 'failed') && <p className="text-meta text-error" role="alert">{error || (send.kind === 'failed' && send.message)}</p>}
          </div>
          {waiting.length > 0 && (
            <section className="grid gap-1.5 border-t border-border pt-2" aria-label="Waiting for you">
              <h2 className={heading}>Waiting for you</h2>
              {waiting.slice(0, 5).map((s) => (
                <button key={s.id} type="button" className={`${secondary} truncate px-2 text-left`}
                  onClick={() => reveal(s.id)} data-waiting={s.id}>
                  Open {s.title}
                </button>
              ))}
            </section>
          )}
        </>
      )}
    </main>
  );
}

function ScriptAccess({ origin }: { origin: string }) {
  if (browser.runtime.getManifest().permissions?.includes('debugger')) {
    return <p data-script-debugger className="text-meta text-muted">Network inspection starts with Full control. The browser shows a debugging banner while attached.</p>;
  }
  return <FirefoxScriptAccess origin={origin} />;
}

function FirefoxScriptAccess({ origin }: { origin: string }) {
  const [needsAccess, setNeedsAccess] = useState(false);
  const [error, setError] = useState('');
  const fail = (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason));
  useEffect(() => {
    void browser.permissions.contains(scriptPermissions(origin)).then((allowed) => setNeedsAccess(!allowed), fail);
  }, [origin]);
  const grant = async () => {
    setError('');
    try {
      if (!await browser.permissions.request(scriptPermissions(origin))) throw new Error('Site or script access was not granted.');
      setNeedsAccess(false);
    } catch (reason) {
      fail(reason);
    }
  };
  return (
    <>
      {needsAccess && <button type="button" className={secondary} onClick={() => void grant()}>Grant browser access for scripts</button>}
      {error && <p role="alert" className="break-all text-error">{error}</p>}
    </>
  );
}

function Row({ label, detail, checked, disabled, onChange }: { label: string; detail: string; checked: boolean; disabled?: boolean; onChange(on: boolean): void }) {
  return (
    <label className={`flex h-8 items-center gap-2 ${disabled ? 'text-muted' : 'cursor-pointer'}`}>
      <input className="size-4 shrink-0 accent-accent" type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className="shrink-0">{label}</span>
      <span className="ml-auto truncate text-meta text-muted">{detail}</span>
    </label>
  );
}

function StatusDot({ state }: { state: ConnectionState }) {
  const colour = state.kind === 'connected' ? 'bg-ok' : state.kind === 'connecting' ? 'bg-faint' : 'bg-error';
  const label = state.kind === 'connected' ? 'Connected' : state.kind === 'connecting' ? 'Connecting' : 'Not connected';
  return (
    <span className="ml-auto flex items-center gap-1.5 text-meta text-muted" role="status">
      <span aria-hidden className={`size-2 rounded-full ${colour}`} />
      {label}
    </span>
  );
}

function Offline({ state, onLaunch }: { state: ConnectionState; onLaunch(): void }) {
  if (state.kind === 'connecting') return <p className="text-muted">Looking for Seshboard…</p>;
  if (state.kind === 'not-running')
    return (
      <div className="grid gap-2">
        <p>Seshboard is not running.</p>
        {state.canLaunch && (
          <button type="button" className="h-8 rounded-md bg-accent font-semibold text-on-accent" onClick={onLaunch}>
            Open Seshboard
          </button>
        )}
      </div>
    );
  if (state.kind === 'incompatible') return <p>{state.detail}</p>;
  if (state.kind === 'no-host')
    return (
      <div className="grid gap-1.5">
        <p>This browser can't reach Seshboard yet.</p>
        <p className="text-muted">In Seshboard, open Settings › Browser extension and press Connect browsers. Then open this again.</p>
      </div>
    );
  return null;
}
