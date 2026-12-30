import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { BROWSER_POPOUT_QUERY, ENGINE_PORT_MESSAGE, IpcChannel, MENU_BAR_QUERY, POPOUT_QUERY, QUICK_START_QUERY, type MenuBarCommand, type QuickStartKey, type QuickStartScreenshot, type QuickStartStatus, type AppInfo, type DraftsChange, type ForwardedKeys, type MainWindowRequest, type DeepLinkMessage, type NotificationPermission, type OpenAtLogin, type PickedPath, type Preferences, type RendererReadyReport, type SessionView, type ThreadRequest, type BrowserTabsHandoff, type BrowserMessageItem, type SaveImageRequest, type ShellCommandResult, type BrowserExtensionHostResult, type SoundList, type SeshboardBridge, type ThemeCommand, type UpdateState, type WebPreviewKeys, type WebPreviewEvent, type PickedElement, type PageNavigation, type BrowserAgentTarget, type BrowserAgentTargetRequest } from '@seshboard/protocol/bridge';
import type { ThemeFileCheck, ThemeState } from '@seshboard/protocol/theme-format';

// MessagePorts can't cross contextBridge, so forward them to the page with window.postMessage.
ipcRenderer.on(IpcChannel.enginePort, (event) => {
  window.postMessage(ENGINE_PORT_MESSAGE, '*', event.ports);
});

const theme = (command: ThemeCommand) => ipcRenderer.invoke(IpcChannel.themeCommand, command);

// Whether the window can be seen, from main: kept here from the start, so the page reads the latest whenever it asks.
let windowShown = ipcRenderer.sendSync(IpcChannel.getWindowShown) as boolean;
ipcRenderer.on(IpcChannel.windowShown, (_event, shown: boolean) => {
  windowShown = shown;
});

const bridge: SeshboardBridge = {
  platform: process.platform,
  requestEnginePort: () => ipcRenderer.send(IpcChannel.requestEnginePort),
  onEngineRestarted(listener) {
    const handler = () => listener();
    ipcRenderer.on(IpcChannel.engineRestarted, handler);
    return () => ipcRenderer.off(IpcChannel.engineRestarted, handler);
  },
  reportReady: (report: RendererReadyReport) => ipcRenderer.send(IpcChannel.rendererReady, report),
  pickFolder: (defaultPath?: string) => ipcRenderer.invoke(IpcChannel.pickFolder, defaultPath) as Promise<string | null>,
  pasteClipboard: () => ipcRenderer.invoke(IpcChannel.pasteClipboard) as Promise<void>,
  pickImage: (defaultPath?: string) => ipcRenderer.invoke(IpcChannel.pickImage, defaultPath) as Promise<string | null>,
  pickContextFiles: (defaultPath?: string) => ipcRenderer.invoke(IpcChannel.pickContextFiles, defaultPath) as Promise<PickedPath[]>,
  chooseExportFile: (defaultName: string) => ipcRenderer.invoke(IpcChannel.chooseExportFile, defaultName) as Promise<string | null>,
  chooseImportFile: () => ipcRenderer.invoke(IpcChannel.chooseImportFile) as Promise<string | null>,
  chooseMemoryExport: () => ipcRenderer.invoke(IpcChannel.chooseMemoryExport) as Promise<string[]>,
  saveImage: (request: SaveImageRequest) => ipcRenderer.invoke(IpcChannel.saveImage, request) as Promise<string | null>,
  saveTextFile: (request: { fileName: string; content: string }) => ipcRenderer.invoke(IpcChannel.saveTextFile, request) as Promise<string | null>,
  showSavedImage: (path: string) => ipcRenderer.send(IpcChannel.showSavedImage, path),
  showRemoteLog: () => ipcRenderer.send(IpcChannel.showRemoteLog),
  showLogs: () => ipcRenderer.send(IpcChannel.showLogs),
  reportEngineStalled: (stalled: boolean) => ipcRenderer.send(IpcChannel.engineStalled, stalled),
  // File.path is gone from Electron; webUtils is how a sandboxed page learns where a dropped file lives.
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  reportFocus: (sessionId: string | null) => ipcRenderer.send(IpcChannel.focusSession, sessionId),
  focusWindow: () => ipcRenderer.send(IpcChannel.focusWindow),
  onSelectSession(listener) {
    const handler = (_event: unknown, sessionId: string) => listener(sessionId);
    ipcRenderer.on(IpcChannel.selectSession, handler);
    return () => ipcRenderer.off(IpcChannel.selectSession, handler);
  },
  onQuitRequested(listener) {
    const handler = () => listener();
    ipcRenderer.on(IpcChannel.quitRequested, handler);
    return () => ipcRenderer.off(IpcChannel.quitRequested, handler);
  },
  answerQuit: (answer) => ipcRenderer.send(IpcChannel.quitAnswer, answer),
  setQuitContext: (ask) => ipcRenderer.send(IpcChannel.quitContext, ask),
  // Tiny and read once at startup; synchronous so the first paint has the right layout.
  preferences: ipcRenderer.sendSync(IpcChannel.getPreferences) as Preferences,
  setPreferences: (patch) => ipcRenderer.send(IpcChannel.setPreferences, patch),
  onPreferencesChanged(listener) {
    const handler = (_event: unknown, preferences: Preferences) => listener(preferences);
    ipcRenderer.on(IpcChannel.preferencesChanged, handler);
    return () => ipcRenderer.off(IpcChannel.preferencesChanged, handler);
  },
  onOpenSettings(listener) {
    const handler = (_event: unknown, section: unknown) => listener(section === 'about' || section === 'sync' || section === 'worktree-cleanup' ? section : null);
    ipcRenderer.on(IpcChannel.openSettings, handler);
    return () => ipcRenderer.off(IpcChannel.openSettings, handler);
  },
  onToggleShortcuts(listener) {
    const handler = () => listener();
    ipcRenderer.on(IpcChannel.toggleShortcuts, handler);
    return () => ipcRenderer.off(IpcChannel.toggleShortcuts, handler);
  },
  appInfo: ipcRenderer.sendSync(IpcChannel.getAppInfo) as AppInfo,
  updateState: ipcRenderer.sendSync(IpcChannel.getUpdateState) as UpdateState,
  onUpdateState(listener) {
    const handler = (_event: unknown, state: UpdateState) => listener(state);
    ipcRenderer.on(IpcChannel.updateState, handler);
    return () => ipcRenderer.off(IpcChannel.updateState, handler);
  },
  update: (command) => ipcRenderer.send(IpcChannel.updateCommand, command),
  // The channel is a preference; main checks again as soon as it changes.
  setUpdateChannel: (channel) => ipcRenderer.send(IpcChannel.setPreferences, { updateChannel: channel }),
  onDeepLink(listener) {
    const handler = (_event: unknown, message: DeepLinkMessage) => listener(message);
    ipcRenderer.on(IpcChannel.deepLink, handler);
    return () => ipcRenderer.off(IpcChannel.deepLink, handler);
  },
  startFromPage: (request) => ipcRenderer.send(IpcChannel.startFromPage, request),
  // With the preferences, so the first paint already has the theme's colours.
  themes: ipcRenderer.sendSync(IpcChannel.getThemes) as ThemeState,
  onThemesChanged(listener) {
    const handler = (_event: unknown, state: ThemeState) => listener(state);
    ipcRenderer.on(IpcChannel.themesChanged, handler);
    return () => ipcRenderer.off(IpcChannel.themesChanged, handler);
  },
  chooseThemeFile: () => theme({ kind: 'choose-file' }) as Promise<string | null>,
  checkThemeFile: (path) => theme({ kind: 'check-file', path }) as Promise<ThemeFileCheck>,
  addTheme: (raw, how) => theme({ kind: 'add', raw, how }) as Promise<string>,
  removeTheme: (id) => theme({ kind: 'remove', id }) as Promise<void>,
  duplicateTheme: (id) => theme({ kind: 'duplicate', id }) as Promise<string>,
  exportTheme: (fileName, content) => theme({ kind: 'export', fileName, content }) as Promise<string | null>,
  mcpAppDocument: (html, csp) => ipcRenderer.invoke(IpcChannel.mcpAppDocument, html, csp) as Promise<string>,
  openThemesFolder: () => void theme({ kind: 'open-folder' }),
  showThemeFile: (id) => void theme({ kind: 'show-file', id }),
  listSounds: () => ipcRenderer.invoke(IpcChannel.listSounds) as Promise<SoundList>,
  appIcon: (path: string) => ipcRenderer.invoke(IpcChannel.appIcon, path) as Promise<string | null>,
  playSound: (id, volume) => ipcRenderer.send(IpcChannel.playSound, id, volume),
  notificationPermission: () => ipcRenderer.invoke(IpcChannel.notificationPermission) as Promise<NotificationPermission>,
  openNotificationSettings: () => ipcRenderer.send(IpcChannel.openNotificationSettings),
  testNotification: () => ipcRenderer.send(IpcChannel.testNotification),
  openAtLogin: () => ipcRenderer.invoke(IpcChannel.getOpenAtLogin) as Promise<OpenAtLogin>,
  setOpenAtLogin: (on) => ipcRenderer.invoke(IpcChannel.setOpenAtLogin, on) as Promise<OpenAtLogin>,
  keepAwakeStatus: () => ipcRenderer.invoke(IpcChannel.keepAwakeStatus) as Promise<boolean>,
  openLoginItemsSettings: () => ipcRenderer.send(IpcChannel.openLoginItemsSettings),
  shellCommand: (action) => ipcRenderer.invoke(IpcChannel.shellCommand, action) as Promise<ShellCommandResult>,
  browserExtensionHost: (action) => ipcRenderer.invoke(IpcChannel.browserExtensionHost, action) as Promise<BrowserExtensionHostResult>,
  windowActive: ipcRenderer.sendSync(IpcChannel.getWindowActive) as boolean,
  onWindowActive(listener) {
    const handler = (_event: unknown, active: boolean) => listener(active);
    ipcRenderer.on(IpcChannel.windowActive, handler);
    return () => ipcRenderer.off(IpcChannel.windowActive, handler);
  },
  windowShown: () => windowShown,
  onWindowShown(listener) {
    const handler = (_event: unknown, shown: boolean) => listener(shown);
    ipcRenderer.on(IpcChannel.windowShown, handler);
    return () => ipcRenderer.off(IpcChannel.windowShown, handler);
  },
  fullScreen: ipcRenderer.sendSync(IpcChannel.getWindowFullScreen) as boolean,
  onFullScreen(listener) {
    const handler = (_event: unknown, fullScreen: boolean) => listener(fullScreen);
    ipcRenderer.on(IpcChannel.windowFullScreen, handler);
    return () => ipcRenderer.off(IpcChannel.windowFullScreen, handler);
  },
  popout: new URLSearchParams(window.location.search).get(POPOUT_QUERY),
  popouts: ipcRenderer.sendSync(IpcChannel.getPopouts) as string[],
  onPopoutsChanged(listener) {
    const handler = (_event: unknown, sessionIds: string[]) => listener(sessionIds);
    ipcRenderer.on(IpcChannel.popoutsChanged, handler);
    return () => ipcRenderer.off(IpcChannel.popoutsChanged, handler);
  },
  popOut: (sessionId, view) => ipcRenderer.send(IpcChannel.popOut, sessionId, view ?? null),
  popoutView: new URLSearchParams(window.location.search).get(POPOUT_QUERY) === null ? null : (ipcRenderer.sendSync(IpcChannel.getPopoutView) as SessionView | null),
  reportView: (view) => ipcRenderer.send(IpcChannel.reportView, view),
  onViewReturned(listener) {
    const handler = (_event: unknown, message: { sessionId: string; view: SessionView }) => listener(message.sessionId, message.view);
    ipcRenderer.on(IpcChannel.viewReturned, handler);
    return () => ipcRenderer.off(IpcChannel.viewReturned, handler);
  },
  popIn: () => ipcRenderer.send(IpcChannel.popIn),
  browserPopout: new URLSearchParams(window.location.search).get(BROWSER_POPOUT_QUERY),
  browserPopouts: ipcRenderer.sendSync(IpcChannel.getBrowserPopouts) as Record<string, number>,
  onBrowserPopoutsChanged(listener) {
    const handler = (_event: unknown, tabs: Record<string, number>) => listener(tabs);
    ipcRenderer.on(IpcChannel.browserPopoutsChanged, handler);
    return () => ipcRenderer.off(IpcChannel.browserPopoutsChanged, handler);
  },
  popOutBrowser: (sessionId, tabs, url) => ipcRenderer.send(IpcChannel.popOutBrowser, sessionId, tabs ?? null, url ?? null),
  browserPopoutTabs: new URLSearchParams(window.location.search).get(BROWSER_POPOUT_QUERY) === null ? null : (ipcRenderer.sendSync(IpcChannel.getBrowserPopoutTabs) as BrowserTabsHandoff | null),
  reportBrowserTabs: (tabs) => ipcRenderer.send(IpcChannel.reportBrowserTabs, tabs),
  popInBrowser: () => ipcRenderer.send(IpcChannel.popInBrowser),
  keepBrowserPages: (pages) => void ipcRenderer.sendSync(IpcChannel.keepBrowserPages, pages),
  onBrowserReturned(listener) {
    const handler = (_event: unknown, message: { sessionId: string; tabs: BrowserTabsHandoff; show: boolean }) => listener(message.sessionId, message.tabs, message.show);
    ipcRenderer.on(IpcChannel.browserReturned, handler);
    return () => ipcRenderer.off(IpcChannel.browserReturned, handler);
  },
  onBrowserOpenUrl(listener) {
    const handler = (_event: unknown, url: string) => listener(url);
    ipcRenderer.on(IpcChannel.browserOpenUrl, handler);
    return () => ipcRenderer.off(IpcChannel.browserOpenUrl, handler);
  },
  browserToMessage: (item, sessionId) => ipcRenderer.send(IpcChannel.browserToMessage, item, sessionId),
  onBrowserMessage(listener) {
    const handler = (_event: unknown, message: { sessionId: string; item: BrowserMessageItem }) => listener(message.sessionId, message.item);
    ipcRenderer.on(IpcChannel.browserMessage, handler);
    return () => ipcRenderer.off(IpcChannel.browserMessage, handler);
  },
  menuBar: new URLSearchParams(window.location.search).has(MENU_BAR_QUERY),
  menuBarCommand: (command: MenuBarCommand) => ipcRenderer.send(IpcChannel.menuBarCommand, command),
  menuBarResize: (height) => ipcRenderer.send(IpcChannel.menuBarResize, height),
  onMenuBarShown(listener) {
    const handler = () => listener();
    ipcRenderer.on(IpcChannel.menuBarShown, handler);
    return () => ipcRenderer.off(IpcChannel.menuBarShown, handler);
  },
  quickStart: new URLSearchParams(window.location.search).has(QUICK_START_QUERY),
  quickStartClose: () => ipcRenderer.send(IpcChannel.quickStartCommand, 'close'),
  quickStartPassClicks: (pass) => ipcRenderer.send(IpcChannel.quickStartPassClicks, pass),
  quickStartReady: () => ipcRenderer.send(IpcChannel.quickStartReady),
  onQuickStartShown(listener) {
    const handler = (_event: unknown, keepDraft: boolean) => listener(keepDraft === true);
    ipcRenderer.on(IpcChannel.quickStartShown, handler);
    return () => ipcRenderer.off(IpcChannel.quickStartShown, handler);
  },
  onQuickStartKey(listener) {
    const handler = (_event: unknown, key: QuickStartKey) => listener(key);
    ipcRenderer.on(IpcChannel.quickStartKey, handler);
    return () => ipcRenderer.off(IpcChannel.quickStartKey, handler);
  },
  quickStartScreenshot: () => ipcRenderer.invoke(IpcChannel.quickStartScreenshot) as Promise<QuickStartScreenshot>,
  openScreenRecordingSettings: () => ipcRenderer.send(IpcChannel.openScreenRecordingSettings),
  ...(process.platform === 'darwin' ? { quickStartFinderFolder: () => ipcRenderer.invoke(IpcChannel.quickStartFinderFolder) as Promise<string | null> } : {}),
  quickStartActionUsed: (id) => ipcRenderer.send(IpcChannel.quickStartActionUsed, id),
  quickStartActionScores: () => ipcRenderer.invoke(IpcChannel.quickStartActionScores) as Promise<Record<string, number>>,
  takeScreenshot: () => ipcRenderer.invoke(IpcChannel.takeScreenshot) as Promise<QuickStartScreenshot>,
  quickStartStatus: () => ipcRenderer.invoke(IpcChannel.getQuickStartStatus) as Promise<QuickStartStatus>,
  onQuickStartStatus(listener) {
    const handler = (_event: unknown, status: QuickStartStatus) => listener(status);
    ipcRenderer.on(IpcChannel.quickStartStatus, handler);
    return () => ipcRenderer.off(IpcChannel.quickStartStatus, handler);
  },
  showSession: (sessionId) => ipcRenderer.send(IpcChannel.showSession, sessionId),
  forwardKeys: (keys) => ipcRenderer.send(IpcChannel.forwardKeys, keys),
  onKeysForwarded(listener) {
    const handler = (_event: unknown, keys: ForwardedKeys) => listener(keys);
    ipcRenderer.on(IpcChannel.keysForwarded, handler);
    return () => ipcRenderer.off(IpcChannel.keysForwarded, handler);
  },
  onWebPreviewKeys(listener) {
    const handler = (_event: unknown, keys: WebPreviewKeys) => listener(keys);
    ipcRenderer.on(IpcChannel.webPreviewKeys, handler);
    return () => ipcRenderer.off(IpcChannel.webPreviewKeys, handler);
  },
  onWebPreviewEvent(listener) {
    const handler = (_event: unknown, event: WebPreviewEvent) => listener(event);
    ipcRenderer.on(IpcChannel.webPreviewEvent, handler);
    return () => ipcRenderer.off(IpcChannel.webPreviewEvent, handler);
  },
  onBrowserAgentTarget(listener) {
    const handler = (_event: unknown, request: BrowserAgentTargetRequest) => {
      const reply = (target: BrowserAgentTarget) => ipcRenderer.send(IpcChannel.browserAgentTargetReply, { ...target, requestId: request.requestId });
      listener(request).then(reply, (error: Error) => reply({ contentsId: null, url: null, error: error.message }));
    };
    ipcRenderer.on(IpcChannel.browserAgentTarget, handler);
    return () => ipcRenderer.off(IpcChannel.browserAgentTarget, handler);
  },
  setAddressFocus: (focused) => ipcRenderer.send(IpcChannel.webPreviewAddressFocus, focused === true),
  keysToWindow: (contentsId) => ipcRenderer.send(IpcChannel.webPreviewKeysToWindow, typeof contentsId === 'number' ? contentsId : null),
  markSessionPage: (contentsId) => ipcRenderer.send(IpcChannel.webPreviewSessionPage, contentsId),
  setPageOnScreen: (contentsId, onScreen) => ipcRenderer.send(IpcChannel.webPreviewOnScreen, contentsId, onScreen === true),
  pickElement: (contentsId) => ipcRenderer.invoke(IpcChannel.webPreviewPickElement, contentsId) as Promise<PickedElement | null>,
  cancelPick: (contentsId) => ipcRenderer.send(IpcChannel.webPreviewCancelPick, contentsId),
  pageNavigation: (contentsId) => ipcRenderer.invoke(IpcChannel.webPreviewNavigation, contentsId) as Promise<PageNavigation | null>,
  showDownload: (path) => ipcRenderer.send(IpcChannel.webPreviewShowDownload, path),
  browserFilePage: (path) => ipcRenderer.invoke(IpcChannel.browserFilePage, typeof path === 'string' ? path : null) as Promise<{ url: string } | { error: string }>,
  openFileInSystemBrowser: (path) => ipcRenderer.invoke(IpcChannel.browserFileExternal, typeof path === 'string' ? path : null) as Promise<boolean>,
  clearBrowsingData: (origin, partition) => ipcRenderer.invoke(IpcChannel.webPreviewClearData, typeof origin === 'string' ? origin : null, typeof partition === 'string' ? partition : null) as Promise<void>,
  resetBrowserPartition: (partition, parts) =>
    ipcRenderer.invoke(IpcChannel.webPreviewResetPartition, partition, { cookies: parts?.cookies === true, siteData: parts?.siteData === true, cache: parts?.cache === true }) as Promise<void>,
  showInMain: (request) => ipcRenderer.send(IpcChannel.showInMain, request),
  openThread: (request) => ipcRenderer.send(IpcChannel.openThread, request),
  onThreadOpened(listener) {
    const handler = (_event: unknown, request: ThreadRequest) => listener(request);
    ipcRenderer.on(IpcChannel.threadOpened, handler);
    return () => ipcRenderer.off(IpcChannel.threadOpened, handler);
  },
  onMainRequest(listener) {
    const handler = (_event: unknown, request: MainWindowRequest) => listener(request);
    ipcRenderer.on(IpcChannel.mainRequested, handler);
    return () => ipcRenderer.off(IpcChannel.mainRequested, handler);
  },
  relayDrafts: (change) => ipcRenderer.send(IpcChannel.relayDrafts, change),
  onDraftsRelayed(listener) {
    const handler = (_event: unknown, change: DraftsChange) => listener(change);
    ipcRenderer.on(IpcChannel.draftsRelayed, handler);
    return () => ipcRenderer.off(IpcChannel.draftsRelayed, handler);
  },
  requestDrafts: () => ipcRenderer.send(IpcChannel.requestDrafts),
  onDraftsRequested(listener) {
    const handler = () => listener();
    ipcRenderer.on(IpcChannel.draftsRequested, handler);
    return () => ipcRenderer.off(IpcChannel.draftsRequested, handler);
  },
};

contextBridge.exposeInMainWorld('seshboard', bridge);
