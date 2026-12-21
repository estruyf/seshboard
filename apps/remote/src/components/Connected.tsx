import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Archive, Bell, Moon, MoreHorizontal, PanelLeftClose, PanelLeftOpen, RefreshCw, Settings, Zap } from 'lucide-react';
import { checkRemoteSessions, companionChatAccess, REMOTE_FEATURE_ARCHIVED, REMOTE_FEATURE_AUTOMATION, type RemoteContract, type RpcClient } from '@seshboard/protocol/remote-client';
import { featuresOf, keepDisconnected, nameOf, needsYouOf, pushComputers, sessionsNow, type Computer } from '../lib/computers.ts';
import { fromKey, listKey, mergeSessions, mergeUsage, runOnDefault } from '../lib/everywhere.ts';
import { companionOfPrompt, companionSessionKeys, listCompanions, type ListedCompanion } from '../lib/companions.ts';
import { placeNow } from '../lib/companionMemory.ts';
import { opening, placeOf, type Trail } from '../lib/trail.ts';
import { placeNewCompanions } from '../lib/companionOrderChoice.ts';
import { CompanionOrderSheet } from './CompanionOrderSheet.tsx';
import { CompanionsStrip } from './CompanionParts.tsx';
import { setFaviconDot } from '../lib/favicon.ts';
import { homeRoute, needsYouElsewhere } from '../lib/drawer.ts';
import { nextNeedsYou } from '../lib/groups.ts';
import { listTree } from '../lib/runs.ts';
import { inView, isTypingTarget, keyAction, nextIndex } from '../lib/keys.ts';
import { useFoldable, useWide } from '../lib/media.ts';
import { keys, MAC } from '../lib/platform.ts';
import { DECLINED } from '../lib/prompts.ts';
import { tabTitle } from '../lib/signals.ts';
import { lastRunOn } from '../lib/storage.ts';
import { moreItems, type NotifyState } from '../lib/more.ts';
import type { ModeChoice } from '../lib/theme.ts';
import { chooseMode, modeChoice, subscribeMode } from '../lib/themeApply.ts';
import { answer } from './answer.ts';
import { Home, type OpenSession } from './Home.tsx';
import { KeysSheet } from './KeysSheet.tsx';
import { NewSession, type RunOnComputer } from './NewSession.tsx';
import { Palette, type PaletteAction, type PaletteChoice } from './Palette.tsx';
import { SessionList, type ListComputer } from './SessionList.tsx';
import { RunView } from './RunView.tsx';
import { SessionView } from './SessionView.tsx';
import { ComputerChip, ComputerRow, ComputerTitle, ConnectionBanner, OfflineHelp, UnpairedBanner, UnreadableBanner, type ComputerProps } from './ConnectionStatus.tsx';
import { connectionOf } from './connectionOf.ts';
import { afterOverlays, ownPop, stepBack } from './overlayHistory.ts';
import { AutomationView, type AutomationComputer } from './AutomationView.tsx';
import { DoneView, type DoneComputer } from './DoneView.tsx';
import { DrawerButton, SessionsDrawer, useEdgeSwipe } from './SessionsDrawer.tsx';
import { AnchoredMenu, type MenuItem } from './Menu.tsx';
import { SettingsView } from './SettingsView.tsx';
import { toast, Toasts } from './Toasts.tsx';
import { NotificationsSheet, PushOffer, PushStrip, pushNote, shouldOffer, switchPush } from './Notifications.tsx';
import { UsageCard, useUsages } from './Usage.tsx';
import { SHORT_MODES, ThemeSheet } from './ThemeSheet.tsx';
import { UpdateBar } from './UpdateBar.tsx';
import { useUpdate } from './useUpdate.ts';
import { useAskSync } from './askStore.ts';
import { currentSupport, loadPrefs, offered, turnOn } from '../lib/push.ts';
import { Button, Message, RoundButton } from './ui.tsx';
import { anyMoment } from '../lib/pushSupport.ts';

/**
 * `list` and `home` are the roots of a wide screen, both the view next to the sidebar. A phone has one: the first
 * screen (the sessions, where the app opens), and a `home` entry shows it too. `settings` is the Settings page, `done`
 * the sessions in Done.
 */
export type Route = { kind: 'home' } | { kind: 'list' } | { kind: 'session'; sessionId: string; changes?: boolean; computer?: string; /** Whose chat it is: it leads to that companion's chat, also once that is another session. */ companion?: string; /** Picked from a list of sessions (`Place`). */ asIs?: boolean; /** You came back to it: where you were in it comes back too. Not in the history entry. */ returned?: boolean } | { kind: 'new'; projectId?: string; computer?: string; /** New session from a selection: the quote for its box. */ prompt?: string } | { kind: 'settings' } | { kind: 'done' } | { kind: 'automation' };

/** An answer from a notification's Deny or Allow (public/sw.js), sent once connected if the prompt is still open. */
export interface NotificationAnswer {
  sessionId: string;
  requestId: string;
  behavior: 'allow' | 'deny';
}

/**
 * What a notification asks for, on the computer it came from: open a session, or answer a prompt. `launch`: the app
 * opened with it, so the session goes on top of the list rather than of what was on screen.
 */
export interface OpenRequest {
  id: number;
  computer: string;
  sessionId?: string;
  answer?: NotificationAnswer;
  launch?: boolean;
}

/** The last request the view took, so StrictMode's second mount doesn't take it again. */
let handledRequest = 0;

/**
 * Every paired computer at once (App.tsx keeps them all connected): their sessions in one list, as Seshboard's
 * sidebar shows another computer's sessions among its own, each row saying which computer it runs on once there is
 * more than one. A session and New session are on one computer (their route carries it), and so is what they show;
 * the list, Home, the palette and usage are every computer's. On a phone one view at a time, opening on the sessions
 * (its only home), with the other sessions in a drawer (the round menu button at the top left of Home and of every
 * session, or a swipe from the left edge), which has Settings and the computer at its bottom; picking a session there
 * swaps it in place, so the back gesture goes back to the sessions, not through every session you looked at. Home's
 * `⋯` has the quick settings (Theme, Notifications, Refresh) and All settings. On a wide screen the list stays on the left, as the sidebar does on the computer, with Home
 * next to it while no session is open; below 1024px it can fold away (⌘B), and then it is the drawer. With more than
 * one computer, a chip per computer in the list's header has its menu (Disconnect, Forget), and New session has Run
 * on to pick where it starts.
 */
export function Connected({
  computers,
  focus,
  onFocus,
  onSessions: setSessions,
  onSyncThemes,
  request,
  onAdd,
  onForget,
}: {
  /** Every paired computer. */
  computers: readonly Computer[];
  /** The computer looked at last (App.tsx keeps it): what isn't on a computer of its own is on this one. */
  focus: string;
  /** A session or New session on another computer is on screen now. */
  onFocus: (id: string) => void;
  /** A computer's list asked for here (pull to refresh, after an answer). */
  /** A list asked for here, as it came: `Computers.setSessions` checks it. */
  onSessions: (computer: string, sessions: unknown) => void;
  /** Sync now in Theme: `Computers.syncThemes`. */
  onSyncThemes: () => Promise<boolean>;
  request: OpenRequest | null;
  onAdd: () => void;
  onForget: (computer: string) => void;
}) {
  const multi = computers.length > 1;
  const byId = (computer: string | null | undefined) => (computer ? computers.find((c) => c.id === computer) : undefined);
  // A reload keeps the history entry's state: back on the screen you were on (Reload after an update).
  const [entry, setRoute] = useState<Route>(() => routeOf(history.state, computers));
  // An entry of a companion's chat shows its chat of now, whatever session it was when you opened it.
  const route = useMemo(() => currentRoute(entry, computers), [entry, computers]);
  const routeComputer = route.kind === 'session' || route.kind === 'new' ? route.computer : undefined;
  /** The computer of what is on screen: the open session's, New session's, else the one looked at last. */
  const current = byId(routeComputer) ?? byId(focus) ?? computers[0]!;
  const { id, state, paired } = current;
  const sessions = useMemo(() => sessionsNow(current), [current]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  /** How far an edge swipe has pulled the drawer out, while the finger is down. */
  const [edge, setEdge] = useState<number | null>(null);
  const [folded, setFolded] = useState(wasFolded);
  /** The computer whose Help sheet is open. */
  const [help, setHelp] = useState<string | null>(null);
  const [notifications, setNotifications] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  /** The drawer was opened from Home's search button: its search takes the focus. */
  const [searchDrawer, setSearchDrawer] = useState(false);
  /** The notification switches, for the `⋯` menu and Settings. */
  const [pushPrefs, setPushPrefs] = useState(loadPrefs);
  const themeMode = useSyncExternalStore(subscribeMode, modeChoice);
  const [offer, setOffer] = useState(() => shouldOffer(offered()));
  const [palette, setPalette] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [fromNotification, setFromNotification] = useState<(NotificationAnswer & { computer: string }) | null>(null);
  const wide = useWide();
  const foldable = useFoldable();
  /** The sessions are in a drawer: on a phone, and on a wide screen whose sidebar folded away. */
  const drawerMode = !wide || (foldable && folded);

  /** Disconnect: closes the connection and keeps the pairing, until Connect. A reload stays disconnected (sessionStorage). */
  const disconnect = (computer: Computer) => {
    keepDisconnected(computer.id, true);
    computer.connection.disconnect();
  };
  const reconnect = (computer: Computer) => {
    keepDisconnected(computer.id, false);
    computer.connection.reconnect();
  };

  const client = clientOf(current);
  const features = featuresOf(current);
  const computer = nameOf(current);
  /** Every computer's sessions and prompts, keyed by computer (`lib/everywhere.ts`). */
  const everything = useMemo(() => mergeSessions(computers.map((c) => ({ id: c.id, sessions: c.sessions }))), [computers]);
  // Companions (#424): their chats sit in the strip and the drawer's group, not among the sessions.
  const companions = useMemo(() => listCompanions(computers.map((c) => ({ id: c.id, sessions: c.sessions }))), [computers]);
  useEffect(() => placeNewCompanions(companions.map((c) => c.key)), [companions]);
  const [ordering, setOrdering] = useState(false);
  const companionLabel = (c: string) => (multi ? computerOf(c).name || 'Your computer' : undefined);
  const merged = useMemo(() => {
    const own = companionSessionKeys(companions);
    return own.size ? { ...everything, sessions: everything.sessions.filter((s) => !own.has(s.id)) } : everything;
  }, [everything, companions]);
  const listComputers = useMemo(() => new Map(computers.map((c): [string, ListComputer] => [c.id, { client: clientOf(c), features: featuresOf(c), name: nameOf(c), online: c.state.kind === 'connected' }])), [computers]);
  const computerOf = (computer: string): ListComputer => listComputers.get(computer) ?? NOWHERE;
  /** What the list's connection is: with more than one computer, a connected one's while there is one. */
  const listState = multi ? (computers.find((c) => c.state.kind === 'connected') ?? current).state : state;
  const listOffline = listState.kind !== 'connected';
  /** What waits on you, for the tab's title and the drawer button: not what an offline computer last said. */
  const counted = multi ? merged.sessions.filter((s) => computerOf(s.computer).online) : merged.sessions;
  // A tree counts once: a run's parent that waits at Push, or whose step asks, is one thing that needs you (#179).
  const needsYou = useMemo(() => listTree(counted, merged.runs).roots.filter((s) => s.status === 'needs-you').length, [counted, merged.runs]);
  const push = pushComputers(computers);
  const usages = useUsages(computers.map((c) => ({ id: c.id, client: clientOf(c) })));
  const usage = useMemo(() => mergeUsage(computers.map((c) => ({ id: c.id, name: nameOf(c), usage: usages.get(c.id) ?? null }))), [computers, usages]);
  const update = useUpdate();
  /** Loads the newer remote app, on this screen: the route is in the history entry, which a reload keeps. */
  const reloadApp = () => {
    keepEntry(route);
    location.reload();
  };
  useAskSync(client, id);

  // What is on screen is on this computer: the app opens there next time.
  useEffect(() => {
    if (routeComputer && routeComputer !== focus && byId(routeComputer)) onFocus(routeComputer);
  }, [routeComputer]);
  // A forgotten computer's session or New session goes, back to the sessions.
  useEffect(() => {
    if (routeComputer && !byId(routeComputer)) root('list');
  }, [routeComputer, computers]);

  // The tab's title counts what waits on you, so it shows from another tab or the app switcher; its icon gets a dot.
  const openTitle = route.kind === 'session' ? (sessions.sessions.find((s) => s.id === route.sessionId)?.title ?? sessions.runs?.find((r) => r.run.id === route.sessionId)?.run.title ?? null) : null;
  useEffect(() => {
    document.title = tabTitle(needsYou, openTitle);
  }, [needsYou, openTitle]);
  useEffect(() => void setFaviconDot(needsYou > 0), [needsYou]);

  // A computer pushes nothing to a device that has the app on screen: every computer's sessions are on screen, so
  // each one is told when that changes, and that it isn't once its connection or the app goes.
  const connections = computers.map((c) => `${c.id}#${connectionOf(clientOf(c))}`).join(' ');
  const latestComputers = useRef(computers);
  latestComputers.current = computers;
  useEffect(() => {
    const clients = latestComputers.current.map(clientOf).filter((c): c is NonNullable<Client> => c !== null);
    const tell = (visible: boolean) => clients.forEach((c) => void c.call('device.visibility', { visible }).catch(() => {}));
    const changed = () => tell(document.visibilityState === 'visible');
    changed();
    document.addEventListener('visibilitychange', changed);
    return () => {
      document.removeEventListener('visibilitychange', changed);
      tell(false);
    };
  }, [connections]);

  /** Every connected computer's list again; done when they are all in. */
  const reload = () =>
    Promise.all(
      computers.map((c) => {
        const there = clientOf(c);
        return there ? there.call('sessions.list', {}).then((list) => setSessions(c.id, list)) : undefined;
      }),
    );
  const refresh = () => void reload().catch(() => {});
  /** Pull to refresh, and ⋯ › Refresh: the lists again, or the newer remote app once there is one. */
  const pullRefresh = async () => (update.state === 'none' ? reload() : reloadApp());

  // Back to an entry shows its screen, on its computer.
  useEffect(() => {
    const back = (event: PopStateEvent) => {
      if (!ownPop(event.state)) setRoute(cameBack(event.state));
    };
    window.addEventListener('popstate', back);
    // Reloaded with a sheet or the drawer open: its entry is a step of nothing now.
    ownPop(history.state);
    return () => window.removeEventListener('popstate', back);
  }, []);

  const cameBack = (state: unknown): Route => {
    const to = routeOf(state, latestComputers.current);
    return to.kind === 'session' ? { ...to, returned: true } : to;
  };
  /** On top of the entry the browser is at. */
  const addEntry = (next: Route) => {
    const under = history.state as (Route & Trail) | null;
    history.pushState({ ...stored(next), step: (under?.step ?? 0) + 1, under: placeOf(currentRoute(routeOf(under, latestComputers.current), latestComputers.current)) }, '');
  };
  /** In the entry the browser is at, which stays the same step (and an open sheet's own entry). */
  const keepEntry = (next: Route) => {
    const { step, under, sheet } = (history.state ?? {}) as Trail & { sheet?: number };
    history.replaceState({ ...stored(next), ...(step === undefined ? {} : { step }), ...(under === undefined ? {} : { under }), ...(sheet === undefined ? {} : { sheet }) }, '');
  };
  const go = (next: Route) => {
    addEntry(next);
    setRoute(next);
  };
  const swap = (next: Route) => {
    keepEntry(next);
    setRoute(next);
  };
  // The entry follows: which companion's chat it is, and its session of now.
  useEffect(() => {
    if (route !== entry) swap(route);
  }, [route]);
  /** Opens a screen as `opening` (`lib/trail.ts`) says: the one way to a session, a companion's chat or New session. */
  const show = (next: Route, { fromDrawer = false, waited = false }: { fromDrawer?: boolean; waited?: boolean } = {}): void => {
    const { under, sheet } = (history.state ?? {}) as Trail & { sheet?: number };
    // Picked in a sheet that closes with it: its own entry goes first.
    if (sheet !== undefined && !waited) return void setTimeout(() => afterOverlays(() => show(next, { fromDrawer, waited: true })));
    switch (opening({ target: placeOf(next), here: placeOf(route), under, atRoot, wide, fromDrawer, companionHere: route.kind === 'session' && route.companion !== undefined })) {
      case 'stay':
        return;
      case 'on-top':
        return go(next);
      case 'replace':
        return swap(next);
      case 'back':
        setRoute(next.kind === 'session' ? { ...next, returned: true } : next);
        return void stepBack().then(() => {
          // That entry has what was opened since: on top of it then.
          if (placeOf(currentRoute(routeOf(history.state, latestComputers.current), latestComputers.current)) === placeOf(next)) setRoute(cameBack(history.state));
          else addEntry(next);
        });
      case 'instead':
        setRoute(next);
        // One step back and on again, so what was on screen isn't ahead either: a swipe forward would bring it back.
        if (!(history.state as Trail | null)?.step) return keepEntry(next);
        return void stepBack().then((stepped) => (stepped ? addEntry(next) : keepEntry(next)));
    }
  };
  const sessionRoute = (on: string, sessionId: string, options: { changes?: boolean; asIs?: boolean } = {}): Route => currentRoute({ kind: 'session', sessionId, computer: on, ...(options.changes ? { changes: true } : {}), ...(options.asIs ? { asIs: true } : {}) }, latestComputers.current);

  // A notification, on the computer it came from: that session, or its answer. Opened with one, the list is one step back.
  useEffect(() => {
    if (!request || request.id <= handledRequest || !byId(request.computer)) return;
    handledRequest = request.id;
    if (request.sessionId && !request.answer) {
      if (request.launch) history.replaceState({ kind: 'list' }, '');
      const next = sessionRoute(request.computer, request.sessionId);
      if (placeOf(next) !== placeOf(route)) {
        // Over an open drawer, it closes first, as for a session picked in it.
        setDrawerOpen(false);
        setTimeout(() => afterOverlays(() => go(next)));
      }
    }
    if (request.answer) setFromNotification({ ...request.answer, computer: request.computer });
  }, [request, computers]);

  // Only on a fresh list: the cached one may still have a prompt someone answered meanwhile.
  const notified = fromNotification ? byId(fromNotification.computer) : undefined;
  const notifiedClient = notified ? clientOf(notified) : null;
  useEffect(() => {
    if (!notifiedClient || !fromNotification) return;
    const asked = fromNotification;
    setFromNotification(null);
    void notifiedClient.call('sessions.list', {}).then(async (sent) => {
      setSessions(asked.computer, sent);
      const list = checkRemoteSessions(sent)?.list;
      if (!list) return;
      const prompt = list.prompts.find((p) => p.requestId === asked.requestId);
      const title = list.sessions.find((s) => s.id === asked.sessionId)?.title;
      if (!prompt) return toast('Already answered', { detail: title });
      await answer(notifiedClient, prompt, asked.behavior === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: DECLINED }, title);
      refresh();
    }, () => toast("The answer didn't reach your computer.", { tone: 'error' }));
  }, [notifiedClient, fromNotification]);
  const back = () => history.back();
  /** Back to the list: one step back on a phone, the empty view on a wide screen (where picking replaces the entry). */
  const leave = () => {
    if (!wide) return back();
    swap({ kind: 'list' });
  };
  const atRoot = route.kind === 'home' || route.kind === 'list';
  /** Home or the list in the root's place, without a history entry: they are not steps of each other. */
  const root = (kind: 'home' | 'list') => swap({ kind });
  /** Home on a wide screen, the view next to the sidebar. A phone's home is the list: back to it from a session. */
  const goHome = () => (wide ? root('home') : atRoot ? root('list') : back());
  // A phone has one home: a `home` entry (from a wide screen, an iPad turned, or an older version) is the list.
  useEffect(() => {
    if (!wide && route.kind === 'home') root('list');
  }, [wide, route.kind]);

  const forget = (target: Computer) => {
    if (!confirm(`Forget ${nameOf(target) || 'this computer'}? You can pair again from Settings › Remote.`)) return;
    onForget(target.id);
  };
  /** The Settings page: a step of its own on a phone (Back returns), in the main view's place on a wide screen. */
  const openSettings = () => {
    if (route.kind === 'settings') return;
    if (wide) swap({ kind: 'settings' });
    else go({ kind: 'settings' });
  };
  /** The Done page, as Settings: a step of its own on a phone, in the main view's place on a wide screen. */
  const openDone = () => {
    if (route.kind === 'done') return;
    if (wide) swap({ kind: 'done' });
    else go({ kind: 'done' });
  };
  /** The Triggers page, as Done: a step of its own on a phone, in the main view's place on a wide screen. */
  const openAutomation = () => {
    if (route.kind === 'automation') return;
    if (wide) swap({ kind: 'automation' });
    else go({ kind: 'automation' });
  };
  /** Some connected computer lists its triggers and flips their switches (`REMOTE_FEATURE_AUTOMATION`). */
  const automationHere = computers.some((c) => clientOf(c) && featuresOf(c).includes(REMOTE_FEATURE_AUTOMATION));
  /** Some connected computer can list its sessions in Done (`REMOTE_FEATURE_ARCHIVED`). */
  const doneHere = computers.some((c) => clientOf(c) && featuresOf(c).includes(REMOTE_FEATURE_ARCHIVED));
  /** Another computer is the one on screen: what is open on this one goes, back to Home. */
  const switchTo = (target: string) => {
    onFocus(target);
    if (routeComputer && routeComputer !== target) goHome();
  };
  const doneItem: MenuItem[] = [...(doneHere ? [{ label: 'Done sessions', onSelect: openDone, hook: 'done' }] : []), ...(automationHere ? [{ label: 'Triggers and schedules', onSelect: openAutomation, hook: 'automation' }] : [])];
  /** The wide sidebar's `⋯`: the sheets, Settings and pairing. A phone has Home's `⋯` and the Settings page instead. */
  const menu: MenuItem[] = multi
    ? [{ label: 'Notifications', onSelect: () => setNotifications(true) }, { label: 'Theme', onSelect: () => setThemeOpen(true) }, ...doneItem, { label: 'Settings', onSelect: openSettings, hook: 'settings' }, { kind: 'separator' }, { label: 'Pair another computer…', onSelect: onAdd }]
    : [
        { label: 'Notifications', onSelect: () => setNotifications(true) },
        { label: 'Theme', onSelect: () => setThemeOpen(true) },
        ...doneItem,
        { label: 'Settings', onSelect: openSettings, hook: 'settings' },
        { kind: 'separator' },
        { kind: 'note', label: `Paired as ${paired.name}` },
        { label: 'Pair another computer…', onSelect: onAdd },
        { label: 'Forget this computer…', danger: true, onSelect: () => void forget(current) },
      ];
  const notifyState: NotifyState = currentSupport() !== 'ready' ? 'unavailable' : pushPrefs.on && anyMoment(pushPrefs) ? 'on' : 'off';
  /** ⋯ › Notifications: on or off at once (on asks the browser first), or why it can't change here. */
  const toggleNotifications = () => {
    const note = pushNote(currentSupport(), push.targets.length > 0);
    if (note) return toast(note);
    void switchPush(push, notifyState !== 'on').then(
      (prefs) => {
        setPushPrefs(prefs);
        toast(prefs.on ? 'Notifications are on' : 'Notifications are off');
      },
      (error: Error) => toast(error.message, { tone: 'error' }),
    );
  };
  /** Home's `⋯` on a phone (`lib/more.ts`). */
  const moreMenu: MenuItem[] = moreItems({ notifications: notifyState, archived: doneHere }).flatMap((item): MenuItem[] => {
    switch (item.id) {
      case 'theme':
        return [{ kind: 'segmented', label: 'Theme', icon: <Moon aria-hidden />, options: SHORT_MODES, value: themeMode, onChange: (value) => chooseMode(value as ModeChoice), hook: 'theme' }];
      case 'notifications':
        return [{ label: 'Notifications', icon: <Bell aria-hidden />, hint: item.state, onSelect: toggleNotifications, hook: 'notifications' }];
      case 'refresh':
        return [{ label: 'Refresh', icon: <RefreshCw aria-hidden />, onSelect: () => void pullRefresh().catch(() => toast("The list didn't come.", { tone: 'error' })), hook: 'refresh' }];
      case 'archived':
        return [{ label: 'Done sessions', icon: <Archive aria-hidden />, onSelect: openDone, hook: 'done' }];
      case 'settings':
        return [{ label: 'All settings', icon: <Settings aria-hidden />, onSelect: openSettings, hook: 'settings' }];
      case 'separator':
        return [{ kind: 'separator' }];
    }
  });
  /** A computer's connection under the header: why it is away, or with more than one, that it refused this phone. */
  const bannerOf = (c: Computer) => (
    <Fragment key={c.id}>
      <ConnectionBanner state={c.state} computer={nameOf(c)} onHelp={() => setHelp(c.id)} onRetry={() => c.connection.retryNow()} onConnect={() => reconnect(c)} />
      {multi && <UnpairedBanner state={c.state} computer={nameOf(c)} onForget={() => forget(c)} />}
      <UnreadableBanner problem={c.problem} />
    </Fragment>
  );
  /** The list is every computer's, so it says how each one is; a session or New session only its own. */
  const listBanner = multi ? <>{computers.map(bannerOf)}</> : bannerOf(current);
  const withUpdate = (connection: ReactNode) => (
    <>
      {update.state === 'ready' && <UpdateBar onReload={reloadApp} onLater={update.later} />}
      {connection}
    </>
  );
  const banner = withUpdate(bannerOf(current));
  const listTopBanner = withUpdate(listBanner);
  const propsOf = (c: Computer): ComputerProps => ({ state: c.state, computer: nameOf(c), strip: multi, needsYou: needsYouOf(c), onDisconnect: () => disconnect(c), onConnect: () => reconnect(c), onForget: () => forget(c) });
  /** The computer on screen, with the others to switch to: Home's title and the drawer's computer row. */
  const currentProps: ComputerProps = {
    ...propsOf(current),
    strip: false,
    others: computers.filter((c) => c.id !== current.id).map((c) => ({ id: c.id, name: nameOf(c), state: c.state, needsYou: needsYouOf(c), onSwitch: () => switchTo(c.id) })),
  };
  const chip = multi ? null : <ComputerChip {...propsOf(current)} />;
  const strip = multi ? computers.map((c) => <ComputerChip key={c.id} {...propsOf(c)} />) : undefined;
  const title = multi ? (
    <span className="flex min-h-11 items-center truncate px-2 text-title font-semibold" data-remote-list-title>
      Sessions
    </span>
  ) : (
    <ComputerTitle {...currentProps} />
  );
  const computerStates = computers.map((c) => ({ id: c.id, connected: c.state.kind === 'connected' }));
  /**
   * New session, on the computer asked for (Run on, the palette), else where it started last (or, the first time, the
   * one looked at last) while that one is connected, else a connected one.
   */
  const newRoute = (projectId?: string, on?: string, prompt?: string): Route => ({ kind: 'new', ...(projectId ? { projectId } : {}), computer: runOnDefault(computerStates, on, lastRunOn() ?? focus) ?? id, ...(prompt ? { prompt } : {}) });
  const startNew = (projectId?: string, on?: string) => (wide && !atRoot ? swap(newRoute(projectId, on)) : go(newRoute(projectId, on)));
  const openSession = (on: string, sessionId: string, { fromDrawer = false, ...options }: { changes?: boolean; asIs?: boolean; fromDrawer?: boolean } = {}) => show(sessionRoute(on, sessionId, options), { fromDrawer });
  /** A session by its key in the list (`lib/everywhere.ts`). */
  const showSession: OpenSession = (key, options = {}) => {
    const at = fromKey(key);
    if (at) openSession(at.computer, at.id, { ...options, asIs: true });
  };
  const currentKey = route.kind === 'session' ? listKey(id, route.sessionId) : null;
  /**
   * A companion's chat: its session, started again when it has none. `focus` (Message Nova) puts the cursor in its
   * message box once it is on screen.
   */
  const openCompanion = (companion: ListedCompanion, { focus = false, fromDrawer = false }: { focus?: boolean; fromDrawer?: boolean } = {}) => {
    const afterOpen = () => focus && requestAnimationFrame(() => setTimeout(() => document.querySelector<HTMLElement>('[data-remote-composer]')?.focus(), 150));
    const there = listComputers.get(companion.computer);
    // Only a list from the computer says whether the chat can be read there; an old copy doesn't.
    const from = computers.find((c) => c.id === companion.computer);
    const list = from?.fresh ? from.sessions : undefined;
    const access = companion.sessionId && list && there?.online ? companionChatAccess(list, companion.sessionId, there?.features ?? []) : null;
    // An older computer leaves a chat idle past its archive days in Done, and reads it only once it is reopened.
    if (companion.sessionId && access === 'reopen' && there?.client) {
      const sessionId = companion.sessionId;
      void there.client.call('session.setFlags', { sessionId, archived: false }).then(
        () => {
          openSession(companion.computer, sessionId, { fromDrawer });
          afterOpen();
        },
        (error: Error) => toast(`${companion.name}'s chat could not open: ${error.message}`, { tone: 'error' }),
      );
      return;
    }
    if (access === 'missing') return toast(`${companion.name}'s chat can't be opened here. Update Seshboard on that computer, or open it there.`, { tone: 'error' });
    if (companion.sessionId) {
      openSession(companion.computer, companion.sessionId, { fromDrawer });
      return afterOpen();
    }
    const on = there?.client;
    if (!on) return toast("That didn't reach your computer.", { tone: 'error' });
    void on.call('companion.start', { id: companion.id }).then(
      ({ sessionId }) => {
        openSession(companion.computer, sessionId, { fromDrawer });
        afterOpen();
      },
      (error: Error) => toast(`${companion.name} could not start: ${error.message}`, { tone: 'error' }),
    );
  };
  const nextKey = nextNeedsYou({ sessions: counted, prompts: merged.prompts }, currentKey);

  /** What you pick in the drawer opens (`show`) once the drawer has closed and taken back its own entry. */
  const fromDrawer = (run: () => void) => {
    setDrawerOpen(false);
    setTimeout(() =>
      afterOverlays(() => {
        refocusDrawer.current = true;
        run();
      }),
    );
  };
  // After a pick, the new view's drawer button takes the focus back, where it was before the drawer opened.
  const refocusDrawer = useRef(false);
  useEffect(() => {
    if (!refocusDrawer.current) return;
    refocusDrawer.current = false;
    document.querySelector<HTMLElement>('[data-remote-drawer-button]')?.focus({ preventScroll: true });
  }, [route]);
  const pick = (key: string) =>
    fromDrawer(() => {
      const at = fromKey(key);
      if (at) openSession(at.computer, at.id, { asIs: true, fromDrawer: true });
    });
  /** The drawer's Home row: Home on a wide screen, the first screen on a phone (its only home). */
  const pickHome = () => fromDrawer(() => swap(homeRoute(wide)));
  const pickSettings = () => fromDrawer(openSettings);
  const pickDone = () => fromDrawer(openDone);
  const pickAutomation = () => fromDrawer(openAutomation);
  /**
   * The drawer's New session row: in place of the open session or page, as a picked session is, so Back goes to the
   * list; from the list, Home or a companion's chat it is a step of its own. Already on New session, the drawer only
   * closes.
   */
  const pickNew = () => fromDrawer(() => (route.kind === 'new' ? undefined : show(newRoute(), { fromDrawer: true })));
  /** ⌘B, or the toggle in the session's header: the sidebar folds into the drawer, or comes back. */
  const toggleFold = () => {
    setFolded((current) => {
      keepFolded(!current);
      return !current;
    });
    setDrawerOpen(false);
  };
  // A screen that turns wide (an iPad rotated) has its sidebar again.
  useEffect(() => {
    if (!drawerMode) setDrawerOpen(false);
  }, [drawerMode]);
  // An edge swipe opens the drawer where its button is: Home and a session on a phone (Settings too, which has Back
  // there), anywhere on a folded wide screen. Not over New session, a step of its own with Back.
  const drawerHere = drawerMode && (wide || route.kind !== 'new');
  useEdgeSwipe({ enabled: drawerHere && !drawerOpen, onDrag: setEdge, onSettle: setDrawerOpen });

  // The wide layout's keys (lib/keys.ts): one handler, reading the latest state through a ref.
  const onKey = useRef<(event: KeyboardEvent) => void>(() => {});
  onKey.current = (event) => {
    if (event.defaultPrevented) return;
    const action = keyAction(event, { mac: MAC, inField: isTypingTarget(document.activeElement as HTMLElement | null) });
    if (!action || action === 'escape') return;
    if (action === 'palette') {
      event.preventDefault();
      setPalette((open) => !open);
      return;
    }
    if (action === 'sidebar') {
      if (!foldable) return;
      event.preventDefault();
      toggleFold();
      return;
    }
    // Under the palette, a sheet or a menu, the letters are theirs.
    if (palette || document.querySelector('[role=dialog],[role=menu],[role=listbox]:not([data-remote-files])')) return;
    if (action === 'next-needs-you') {
      event.preventDefault();
      if (nextKey) showSession(nextKey);
      else toast('Nothing needs you');
    } else if (action === 'new') {
      if (listOffline) return;
      event.preventDefault();
      startNew();
    } else if (action === 'help') {
      event.preventDefault();
      setKeysOpen(true);
    } else if (action === 'down' || action === 'up') {
      event.preventDefault();
      moveFocus(action === 'down' ? 1 : -1, atRoot);
    } else if (action === 'allow' || action === 'deny') {
      if (pressPrompt(action, route.kind === 'session')) event.preventDefault();
    } else if (action === 'open') {
      const card = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-remote-nav]');
      const open = card && card === document.activeElement ? card.querySelector<HTMLButtonElement>('[data-remote-open]') : null;
      if (open) {
        event.preventDefault();
        open.click();
      }
    }
  };
  useEffect(() => {
    if (!wide) return;
    const listener = (event: KeyboardEvent) => onKey.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [wide]);

  // After every hook: the only computer refused this device, so that is all there is to say. With more than one, its banner says it.
  if (!multi && state.kind === 'unpaired') {
    return (
      <Message title={computer ? `Pair again with ${computer}` : 'Pair again'} actions={<Button variant="danger" onClick={() => onForget(id)}>Forget this computer</Button>}>
        {state.message}
      </Message>
    );
  }

  const unread = merged.sessions.filter((s) => s.unread && computerOf(s.computer).client);
  const paletteActions: PaletteAction[] = [
    ...(nextKey ? [{ id: 'next', title: 'Next that needs you' }] : []),
    { id: 'new', title: 'New session' },
    { id: 'home', title: 'Go to Home' },
    ...(currentSupport() === 'ready' && !loadPrefs().on ? [{ id: 'notify', title: 'Turn on notifications' }] : []),
    ...(unread.length ? [{ id: 'read-all', title: 'Mark all as read' }] : []),
    { id: 'theme', title: 'Theme' },
    ...(doneHere ? [{ id: 'done', title: 'Done sessions' }] : []),
    ...(automationHere ? [{ id: 'automation', title: 'Triggers and schedules' }] : []),
    ...companions.flatMap((c) => [
      { id: `message-companion:${c.key}`, title: `Message ${c.name}` },
      { id: `go-companion:${c.key}`, title: `Go to ${c.name}` },
    ]),
    { id: 'settings', title: 'Settings' },
    { id: 'add', title: 'Pair another computer' },
    ...(multi ? [] : [{ id: 'forget', title: 'Forget this computer' }]),
  ];
  const choose = (item: PaletteChoice) => {
    setPalette(false);
    if (item.kind === 'session') return showSession(item.session.id);
    if (item.kind === 'start') return startNew(item.project.projectId, item.project.computer);
    const companionAction = /^action:(message|go)-companion:(.+)$/.exec(item.id);
    if (companionAction) {
      const companion = companions.find((c) => c.key === companionAction[2]);
      if (companion) openCompanion(companion, { focus: companionAction[1] === 'message' });
      return;
    }
    switch (item.id) {
      case 'action:next':
        if (nextKey) showSession(nextKey);
        return;
      case 'action:new':
        return startNew();
      case 'action:home':
        return goHome();
      case 'action:notify':
        if (push.targets.length)
          void turnOn(push).then(
            () => toast('Notifications are on'),
            (error: Error) => toast(error.message, { tone: 'error' }),
          );
        return;
      case 'action:read-all':
        void Promise.all(unread.map((s) => computerOf(s.computer).client?.call('session.markRead', { sessionId: s.sessionId }))).then(
          () => toast(unread.length === 1 ? 'Marked 1 session as read' : `Marked ${unread.length} sessions as read`),
          () => toast("That didn't reach your computer.", { tone: 'error' }),
        );
        return;
      case 'action:theme':
        return setThemeOpen(true);
      case 'action:done':
        return openDone();
      case 'action:automation':
        return openAutomation();
      case 'action:settings':
        return openSettings();
      case 'action:add':
        return onAdd();
      case 'action:forget':
        return forget(current);
    }
  };
  const drawerButton = <DrawerButton needsYou={needsYouElsewhere(counted, currentKey)} onOpen={() => setDrawerOpen(true)} />;
  const closeDrawer = () => {
    setDrawerOpen(false);
    setSearchDrawer(false);
  };
  /** Home's `⋯` on a phone: a round button with the quick settings under it. */
  const more = (
    <AnchoredMenu label="More" items={moreMenu} align="right">
      {(trigger) => (
        <RoundButton {...trigger} aria-label="More" data-remote-more>
          <MoreHorizontal aria-hidden />
        </RoundButton>
      )}
    </AnchoredMenu>
  );
  /** The session header's left corner: the drawer button, or where the sidebar can fold, its toggle. */
  const sessionLead = drawerMode ? (
    drawerButton
  ) : foldable ? (
    <Button variant="quiet" onClick={toggleFold} aria-label="Hide the sessions" title={`Hide the sessions (${keys('mod+b')})`} className="px-2!" data-remote-fold>
      <PanelLeftClose className="size-5" aria-hidden />
    </Button>
  ) : null;
  /** Home's and New session's on a wide screen whose sidebar folded away. */
  const viewLead = wide && drawerMode ? drawerButton : null;
  const started = (on: string, sessionId: string) => swap({ kind: 'session', sessionId, computer: on });
  const runOn: RunOnComputer[] = computers.map((c) => ({ id: c.id, name: nameOf(c), state: c.state, client: clientOf(c), features: featuresOf(c), sessions: c.sessions.sessions }));
  const automationComputers: AutomationComputer[] = computers.map((c) => ({ id: c.id, name: nameOf(c), client: clientOf(c), features: featuresOf(c) }));
  const doneComputers: DoneComputer[] = computers.map((c) => ({ id: c.id, name: nameOf(c), client: clientOf(c), features: featuresOf(c), list: c.sessions }));
  // A pipeline run (#179) has the session route too: a run row's id (from the list or a notification) opens the run.
  const openRun = route.kind === 'session' && sessions.runs?.some((r) => r.run.id === route.sessionId);
  const main =
    route.kind === 'session' && openRun ? (
      <RunView
        key={`${id}:${route.sessionId}`}
        client={client}
        computerId={id}
        runId={route.sessionId}
        sessions={sessions}
        banner={wide ? null : banner}
        lead={sessionLead}
        onLeave={leave}
        onOpenSession={(sessionId, options = {}) => (options.replace ? swap({ kind: 'session', sessionId, computer: id }) : openSession(id, sessionId))}
        computerName={multi ? computer || 'Your computer' : undefined}
      />
    ) : route.kind === 'session' ? (
      <SessionView
        key={`${id}:${route.sessionId}`}
        client={client}
        computerId={id}
        features={features}
        sessionId={route.sessionId}
        sessions={sessions}
        banner={wide ? null : banner}
        lead={sessionLead}
        onLeave={leave}
        onRefresh={refresh}
        wide={wide}
        initialChanges={route.changes ?? false}
        returned={route.returned ?? false}
        computerName={multi ? computer || 'Your computer' : undefined}
        onOpenSession={(sessionId) => openSession(id, sessionId)}
        onMoved={(sessionId) => swap({ ...route, sessionId })}
        // New session from a selection: on the session's computer, in its project, with the quote in the box.
        onNewSession={(prompt, projectId) => go(newRoute(projectId ?? undefined, id, prompt))}
      />
    ) : route.kind === 'settings' ? (
      <SettingsView
        computers={computers}
        current={current}
        push={push}
        prefs={pushPrefs}
        onPrefs={setPushPrefs}
        onSyncThemes={onSyncThemes}
        onSwitch={switchTo}
        onAdd={onAdd}
        onDisconnect={() => disconnect(current)}
        onConnect={() => reconnect(current)}
        onForget={() => forget(current)}
        onBack={wide ? () => root('home') : back}
        banner={wide ? null : banner}
        companions={companions.map((c) => ({ companion: c, ...(multi ? { computer: computerOf(c.computer).name || 'Your computer' } : {}) }))}
      />
    ) : route.kind === 'automation' ? (
      <AutomationView computers={automationComputers} labels={multi} onBack={wide ? () => root('home') : back} banner={wide ? null : listTopBanner} />
    ) : route.kind === 'done' ? (
      <DoneView computers={doneComputers} labels={multi} onOpen={(on, sessionId) => openSession(on, sessionId, { asIs: true })} onBack={wide ? () => root('home') : back} banner={wide ? null : listTopBanner} />
    ) : route.kind === 'new' ? (
      <NewSession
        key={route.projectId ?? ''}
        computers={runOn}
        computer={id}
        onComputer={(next) => swap({ ...route, computer: next })}
        banner={wide ? null : banner}
        onBack={wide ? null : back}
        lead={viewLead}
        onStarted={started}
        initialProject={route.projectId ?? null}
        initialPrompt={route.prompt ?? null}
      />
    ) : null;
  // A wide screen offers notifications in a strip over the main view; an iPad outside the Home Screen keeps the card,
  // which explains how to add it.
  const offering = offer && !listOffline;
  const stripOffer = wide && currentSupport() === 'ready';
  const list = (
    <SessionList
      mode={wide ? 'sidebar' : 'phone'}
      sessions={merged}
      state={listState}
      banner={wide ? null : listTopBanner}
      computerOf={computerOf}
      labels={multi}
      chip={chip}
      strip={strip}
      title={title}
      lead={drawerButton}
      more={more}
      onSearch={() => {
        setSearchDrawer(true);
        setDrawerOpen(true);
      }}
      menu={menu}
      selectedId={currentKey}
      newOpen={route.kind === 'new'}
      onOpen={(key) => showSession(key)}
      onNew={() => startNew()}
      onHome={goHome}
      homeOpen={wide && atRoot}
      onRefresh={pullRefresh}
      update={update.state !== 'none'}
      onArchived={(key) => key === currentKey && leave()}
      top={
        offering &&
        !stripOffer && (
          <PushOffer
            push={push}
            onDone={() => {
              setOffer(false);
              setPushPrefs(loadPrefs());
            }}
          />
        )
      }
      usage={<UsageCard usage={usage} offline={listOffline} />}
      onPalette={() => setPalette(true)}
      companionOf={(sessionKey) => companionOfPrompt(companions, sessionKey)}
      companions={<CompanionsStrip companions={companions} variant={wide ? 'rows' : 'chips'} labelOf={companionLabel} selectedKey={currentKey} onOpen={(c) => openCompanion(c)} onOrder={() => setOrdering(true)} />}
    />
  );
  const drawer = drawerMode && (
    <SessionsDrawer open={drawerOpen} edge={edge} onClose={closeDrawer} focusSearch={searchDrawer}>
      <SessionList
        mode="drawer"
        sessions={merged}
        state={listState}
        banner={listBanner}
        computerOf={computerOf}
        labels={multi}
        chip={null}
        menu={menu}
        selectedId={currentKey}
        newOpen={route.kind === 'new'}
        onOpen={pick}
        companions={<CompanionsStrip companions={companions} variant="rows" labelOf={companionLabel} selectedKey={currentKey} onOpen={(c) => fromDrawer(() => openCompanion(c, { fromDrawer: true }))} onOrder={() => setOrdering(true)} />}
        onNew={pickNew}
        onHome={pickHome}
        homeOpen={atRoot}
        onClose={closeDrawer}
        footer={
          <div className="safe-bottom flex shrink-0 flex-col gap-0.5 border-t border-border pt-1">
            {/* Triggers, Done and Settings side by side, an icon over a short name, so the list keeps the height. */}
            <div className="mx-2 flex gap-1" role="group" aria-label="Pages">
              {automationHere && (
                <DrawerPage icon={<Zap />} label="Triggers" name="Triggers and schedules" current={route.kind === 'automation'} onClick={pickAutomation} hook={{ 'data-remote-drawer-automation': '' }} />
              )}
              {doneHere && <DrawerPage icon={<Archive />} label="Done" name="Done sessions" current={route.kind === 'done'} onClick={pickDone} hook={{ 'data-remote-drawer-done': '' }} />}
              <DrawerPage icon={<Settings />} label="Settings" name="Settings" current={route.kind === 'settings'} onClick={pickSettings} hook={{ 'data-remote-drawer-settings': '' }} />
            </div>
            <ComputerRow {...currentProps} />
          </div>
        }
        onRefresh={reload}
        onArchived={(key) => key === currentKey && leave()}
        headerEnd={
          wide && (
            <Button variant="quiet" size="md" onClick={toggleFold} aria-label="Keep the sessions open" title={`Keep the sessions open (${keys('mod+b')})`} className="px-2!" data-remote-unfold-sidebar>
              <PanelLeftOpen className="size-4" aria-hidden />
            </Button>
          )
        }
      />
    </SessionsDrawer>
  );
  const helpFor = byId(help);
  const overlays = (
    <>
      <Toasts />
      {notifications && (
        <NotificationsSheet
          push={push}
          onClose={() => {
            setNotifications(false);
            setPushPrefs(loadPrefs());
          }}
        />
      )}
      {ordering && <CompanionOrderSheet companions={companions} labelOf={companionLabel} onClose={() => setOrdering(false)} />}
      {themeOpen && <ThemeSheet computers={computers} onSync={onSyncThemes} onClose={() => setThemeOpen(false)} />}
      {helpFor && <OfflineHelp state={helpFor.state} computer={nameOf(helpFor)} address={helpFor.paired.address} onClose={() => setHelp(null)} onRetry={() => helpFor.connection.retryNow()} />}
      {keysOpen && <KeysSheet onClose={() => setKeysOpen(false)} />}
      {palette && <Palette computers={computers.map((c) => ({ id: c.id, name: nameOf(c), client: clientOf(c) }))} labels={multi} sessions={merged.sessions} actions={paletteActions} onChoose={choose} onClose={() => setPalette(false)} />}
    </>
  );

  if (!wide)
    return (
      <>
        {main ?? list}
        {drawer}
        {overlays}
      </>
    );
  return (
    <div className="flex h-full">
      {!drawerMode && (
        <aside className="flex w-[300px] shrink-0 flex-col border-r border-border bg-sidebar" data-remote-sidebar>
          {list}
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {offering && stripOffer && <PushStrip push={push} onDone={() => setOffer(false)} />}
        {main ? banner : listTopBanner}
        <div className="min-h-0 flex-1">{main ?? <Home sessions={merged} usage={usage} offline={listOffline} computerOf={computerOf} labels={multi} onOpen={showSession} onNew={() => startNew()} onRefresh={refresh} lead={viewLead} companions={<CompanionsStrip companions={companions} variant="chips" onOpen={(c) => openCompanion(c)} />} />}</div>
      </div>
      {drawer}
      {overlays}
    </div>
  );
}

const clientOf = (computer: Computer): Client => (computer.state.kind === 'connected' ? computer.state.client : null);
/** A computer that isn't paired any more, for a row that outlived it by a render. */
const NOWHERE: ListComputer = { client: null, features: [], name: '', online: false };

/**
 * A history entry's route (a sheet or the drawer adds its own entry on top of one). The first entry, with none yet, is
 * the sessions; so is one of a computer this phone isn't paired with any more.
 */
function routeOf(state: unknown, computers: readonly Computer[]): Route {
  const route = state as Route | null;
  if (route && (route.kind === 'session' || route.kind === 'new') && route.computer && !computers.some((c) => c.id === route.computer)) return { kind: 'list' };
  return route && (route.kind === 'session' || route.kind === 'new' || route.kind === 'home' || route.kind === 'settings' || route.kind === 'done' || route.kind === 'automation') ? route : { kind: 'list' };
}

/** A route as its history entry has it: without what only counts while it is on screen. */
function stored(route: Route): Route {
  if (route.kind !== 'session') return route;
  const { returned: _, ...rest } = route;
  return rest;
}

/** A session's route with the companion whose chat it is, and that companion's chat of now (`placeNow`). The same route when nothing changed. */
function currentRoute(route: Route, computers: readonly Computer[]): Route {
  if (route.kind !== 'session') return route;
  const computer = computers.find((c) => c.id === route.computer);
  if (!computer) return route;
  const now = placeNow(route, sessionsNow(computer).companions ?? [], computer.known);
  if (now.sessionId === route.sessionId && (now.companion ?? undefined) === route.companion) return route;
  const { companion: _, ...rest } = route;
  return { ...rest, sessionId: now.sessionId, ...(now.companion ? { companion: now.companion } : {}) };
}

/** The sidebar folded away where it can (an iPad in portrait), kept in this browser. */
const FOLDED = 'switchboard-remote:sidebar-folded';

function wasFolded(): boolean {
  try {
    return localStorage.getItem(FOLDED) === '1';
  } catch {
    return false;
  }
}

function keepFolded(on: boolean): void {
  try {
    localStorage.setItem(FOLDED, on ? '1' : '0');
  } catch {
    // Storage is off: it stays the way it is until the page closes.
  }
}

export type Client = RpcClient<RemoteContract> | null;

/**
 * J and K: the next or previous card on the home view, or session in the sidebar (also from the sidebar on the home
 * view). With nothing focused yet, the sidebar starts at the open session.
 */
function moveFocus(step: 1 | -1, home: boolean): void {
  const active = document.activeElement as HTMLElement | null;
  const scope = home && !active?.closest('[data-remote-sidebar]') ? 'card' : 'row';
  const items = [...document.querySelectorAll<HTMLElement>(`[data-remote-nav="${scope}"]`)].filter((el) => !el.closest('[data-leaving]'));
  let at = items.findIndex((el) => el === active || el.contains(active));
  if (at < 0 && scope === 'row') at = items.findIndex((el) => el.getAttribute('aria-current') === 'page');
  const next = items[nextIndex(at, items.length, step)];
  next?.focus();
  next?.scrollIntoView({ block: 'nearest' });
}

/**
 * A and D: the focused card's Allow or Deny on the home view, or the docked prompt's in a session. Only when that
 * button is in view: allowing something you can't see is never what a key should do. True when it pressed one.
 */
function pressPrompt(kind: 'allow' | 'deny', inSession: boolean): boolean {
  const card = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-remote-prompt-card]');
  const target = card ?? (inSession ? document.querySelector<HTMLElement>('[data-remote-prompt]') : null);
  const button = target?.querySelector<HTMLButtonElement>(kind === 'allow' ? '[data-remote-allow]' : '[data-remote-deny]');
  if (!button || button.disabled) return false;
  const scroller = target!.closest('[data-remote-scroll]');
  const viewport = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  if (!inView(button.getBoundingClientRect(), viewport)) return false;
  button.click();
  return true;
}

/** A page in the drawer's footer: an icon over a short name, in a row with the others. `name` is what it reads out. */
function DrawerPage({ icon, label, name, current, onClick, hook }: { icon: ReactNode; label: string; name: string; current: boolean; onClick: () => void; hook: Record<string, string> }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={name}
      aria-current={current ? 'page' : undefined}
      className="flex min-h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg px-1 text-muted hover:bg-border/45 active:bg-selected aria-[current=page]:bg-accent/15 aria-[current=page]:font-semibold aria-[current=page]:text-text"
      {...hook}
    >
      <span aria-hidden className="flex size-4 items-center justify-center [&>svg]:size-4">
        {icon}
      </span>
      <span className="max-w-full truncate text-meta">{label}</span>
    </button>
  );
}
