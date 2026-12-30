import { appIconLabel, DEFAULT_PREFERENCES, mergePreferences, SEARCH_ENGINES, SUB_SESSION_FOLDS, tierLabel, type Preferences, type PreferencesPatch } from '@seshboard/protocol/client';
import { MODE_LABEL } from '../../lib/modes.ts';
import { fileManagerName } from '../../lib/platform.ts';
import { formatKeys } from '../../lib/shortcuts.ts';
import { groupLabel } from '../../state/sidebarRows.ts';
import { EFFORT_LABEL } from '../newSession/route.ts';

/**
 * What Settings › Overview says you changed: every preference with a place in Settings, compared with its default.
 * Pure, so the test can check that each preference is either described here or named as no setting.
 */

/** Names only the app knows: a model's, a theme's. */
export interface SettingNames {
  model(value: string): string;
  theme(id: string): string;
}

interface Setting {
  /** The setting's entry in `settingsIndex.ts`: its label, its page and where it is. */
  entry: string;
  /** The preference it belongs to. */
  key: keyof Preferences;
  /** The part of that preference the setting is; compared with the default's. */
  read(prefs: Preferences): unknown;
  /** That part in the words its page uses. */
  show(prefs: Preferences, names: SettingNames): string;
  /** Puts only that part back. */
  reset(prefs: Preferences): PreferencesPatch;
}

/** A setting that isn't as Seshboard ships it. */
export interface ChangedSetting {
  entry: string;
  value: string;
  byDefault: string;
}

const D = DEFAULT_PREFERENCES;
const onOff = (on: boolean) => (on ? 'On' : 'Off');
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** A setting that is one whole preference. */
const whole = <K extends keyof Preferences>(entry: string, key: K, show: (value: Preferences[K], names: SettingNames) => string): Setting => ({
  entry,
  key,
  read: (p) => p[key],
  show: (p, names) => show(p[key], names),
  reset: () => ({ [key]: D[key] }) as PreferencesPatch,
});

type Switches = { [K in keyof Preferences]: Preferences[K] extends boolean ? K : never }[keyof Preferences];
const toggle = (entry: string, key: Switches): Setting => whole(entry, key, (value) => onOff(value as boolean));
const choice = <K extends keyof Preferences>(entry: string, key: K, labels: Record<Preferences[K] & string, string>): Setting => whole(entry, key, (value) => labels[value as Preferences[K] & string]);

/** One field of a preference that holds several settings (notifications, sounds, Auto model…). */
const field = <K extends 'notifications' | 'sounds' | 'contextWarning' | 'autoModel' | 'attention' | 'replyHighlights', F extends keyof Preferences[K]>(entry: string, key: K, name: F, show: (value: Preferences[K][F]) => string): Setting => ({
  entry,
  key,
  read: (p) => p[key][name],
  show: (p) => show(p[key][name]),
  // The whole object, as Auto model and Attention are replaced rather than merged.
  reset: (p) => ({ [key]: { ...p[key], [name]: D[key][name] } }) as PreferencesPatch,
});

const sound = (entry: string, event: keyof Preferences['sounds']['byEvent']): Setting => ({
  entry,
  key: 'sounds',
  read: (p) => p.sounds.byEvent[event],
  show: (p) => (p.sounds.byEvent[event] === 'none' ? 'None' : p.sounds.byEvent[event]),
  reset: (p) => ({ sounds: { ...p.sounds, byEvent: { ...p.sounds.byEvent, [event]: D.sounds.byEvent[event] } } }),
});

const CLAUDE_CODE = "Claude Code's default";

/** The settings, page by page in the menu's order: the list shows them in this order too. */
export const SETTINGS: readonly Setting[] = [
  // General
  choice('startup', 'startupView', { home: 'Home', last: 'The last session', new: 'New session' }),
  toggle('keep-awake', 'keepAwake'),
  toggle('menu-bar', 'menuBar'),
  toggle('keep-running', 'keepRunning'),
  toggle('hide-dock', 'hideDock'),
  whole('quick-start-shortcut', 'quickStartShortcut', (keys) => (keys ? formatKeys(keys) : 'None')),
  toggle('quick-start-background', 'quickStartBackground'),
  toggle('quick-start-needs-you', 'quickStartNeedsYou'),
  toggle('browser', 'browserEnabled'),
  toggle('confirm-quit', 'confirmQuit'),
  // Appearance
  choice('appearance', 'colorScheme', { system: 'Follow the system', light: 'Light', dark: 'Dark' }),
  whole('theme', 'themeId', (id, names) => names.theme(id)),
  toggle('minimal-mode', 'minimalMode'),
  toggle('code-highlighting', 'codeHighlighting'),
  whole('file-icons', 'fileIconTheme', (id) => (id ? 'An icon theme' : 'Off')),
  toggle('project-colors', 'projectColors'),
  whole('app-icon', 'appIcon', (key) => appIconLabel(key)),
  choice('dock-activity', 'dockActivity', { off: 'Off', light: 'Light', smooth: 'Smooth' }),
  toggle('app-icon-remote', 'appIconOnRemote'),
  choice('sidebar-style', 'sidebarStyle', { large: 'Large icons', standard: 'Standard', compact: 'Compact' }),
  whole('session-scope', 'sessionScope', (scope) => onOff(scope === 'all')),
  toggle('quick-actions', 'quickActions'),
  choice('quick-actions-show', 'quickActionsShow', { archive: 'Done only', all: 'New, Read, Pin and Done' }),
  toggle('sub-session-groups', 'subSessionGroups'),
  whole('sub-session-groups-open', 'subSessionGroupsClosed', (closed) => (closed.length === SUB_SESSION_FOLDS.length ? 'None' : closed.length === 0 ? 'All' : SUB_SESSION_FOLDS.filter((g) => !closed.includes(g)).map((g) => groupLabel(g)).join(', '))),
  // Attention
  {
    entry: 'attention',
    key: 'attention',
    read: (p) => [p.attention.mode, p.attention.byState],
    show: (p) => capital(p.attention.mode),
    reset: (p) => ({ attention: { ...p.attention, mode: D.attention.mode, byState: D.attention.byState } }),
  },
  field('attention-show-waiting', 'attention', 'showWaiting', onOff),
  field('attention-nudge', 'attention', 'nudgeAfterMinutes', (minutes) => (minutes === null ? 'Off' : `${minutes} minutes`)),
  field('notifications', 'notifications', 'enabled', onOff),
  field('notifications-reminders', 'notifications', 'reminders', onOff),
  field('notifications-badge-reminders', 'notifications', 'badgeReminders', onOff),
  sound('sounds', 'question'),
  sound('sound-needs-you', 'needsYou'),
  sound('sound-finished', 'finished'),
  sound('sound-error', 'error'),
  {
    entry: 'sound-action-ended',
    key: 'sounds',
    read: (p) => [p.sounds.projectActions, p.sounds.byEvent.actionEnded],
    show: (p) => (!p.sounds.projectActions ? 'Off' : p.sounds.byEvent.actionEnded === 'none' ? 'None' : p.sounds.byEvent.actionEnded),
    reset: (p) => ({ sounds: { ...p.sounds, projectActions: D.sounds.projectActions, byEvent: { ...p.sounds.byEvent, actionEnded: D.sounds.byEvent.actionEnded } } }),
  },
  field('sound-volume', 'sounds', 'volume', (volume) => `${Math.round(volume * 100)}%`),
  whole('focus-limit', 'focusLimit', (limit) => (limit === null ? 'Off' : plural(limit, 'session'))),
  choice('focus-mode', 'focusMode', { nudge: 'Nudge', strict: 'Strict' }),
  toggle('focus-external', 'focusCountExternal'),
  toggle('focus-remote', 'focusCountRemote'),
  // Browser
  toggle('browser-control', 'browserControl'),
  toggle('browser-scripts', 'browserScripts'),
  whole('browser-search', 'browserSearch', (engine) => (engine === 'off' ? 'Off' : engine === 'custom' ? 'Custom' : SEARCH_ENGINES[engine].name)),
  whole('site-actions', 'siteActions', (actions) => plural(actions.length, 'action')),
  // Projects and sessions
  choice('project-order', 'projectOrder', { recent: 'Recent', yours: 'Your order' }),
  whole('mark-read-after', 'markReadAfter', (after) => (after.enabled ? plural(after.seconds, 'second') : 'Off')),
  whole('auto-archive', 'archiveAfterDays', (days) => plural(days, 'day')),
  whole('auto-delete', 'deleteArchived', (gone) => (gone.enabled ? `After ${plural(gone.afterDays, 'day')}` : 'Off')),
  toggle('done-on-merge', 'doneOnMerge'),
  // New sessions
  whole('new-session-mode', 'newSessionMode', (mode) => (mode === 'remember' ? 'Remember last' : MODE_LABEL[mode])),
  whole('new-session-model', 'newSessionModel', (model, names) => (model ? names.model(model) : CLAUDE_CODE)),
  whole('new-session-effort', 'newSessionEffort', (effort) => (effort ? EFFORT_LABEL[effort] : CLAUDE_CODE)),
  whole('new-session-fallback-model', 'newSessionFallbackModel', (model, names) => (model ? names.model(model) : 'Off')),
  toggle('chrome', 'chrome'),
  toggle('agent-visuals', 'agentVisuals'),
  toggle('web-preview', 'webPreview'),
  toggle('project-tags', 'projectTags'),
  field('auto-model', 'autoModel', 'enabled', onOff),
  field('auto-model-allowed', 'autoModel', 'allowed', (tiers) => tiers.map(tierLabel).join(', ')),
  field('auto-model-lean', 'autoModel', 'lean', capital),
  field('auto-model-suggest', 'autoModel', 'suggest', onOff),
  // Conversation
  choice('tool-activity', 'toolActivity', { summary: 'Summarised', steps: 'Every step' }),
  choice('conversation-view', 'conversationView', { skim: 'Skim', full: 'Full' }),
  toggle('skim-marks', 'skimMarks'),
  field('reply-highlights', 'replyHighlights', 'enabled', onOff),
  field('reply-highlights-cap', 'replyHighlights', 'cap', (cap) => (cap === 0 ? 'No limit' : plural(cap, 'block'))),
  whole('reply-highlights-profiles', 'replyHighlightProfiles', (profiles) => (profiles === null ? 'All profiles' : plural(profiles.length, 'profile'))),
  {
    entry: 'reply-highlights-blocks',
    key: 'replyHighlights',
    read: (p) => [p.replyHighlights.overrides, p.replyHighlights.own],
    show: (p) => plural(p.replyHighlights.own.length, 'block') + ' of your own' + (p.replyHighlights.overrides.length ? ', blocks changed' : ''),
    reset: (p) => ({ replyHighlights: { ...p.replyHighlights, overrides: [], own: [] } }),
  },
  toggle('show-thinking', 'showThinking'),
  toggle('prompt-outline', 'promptOutline'),
  choice('turn-details', 'turnDetails', { none: 'Nothing', time: 'Time', duration: 'Time and duration', tokens: 'Time, duration and tokens' }),
  toggle('fade-panes', 'fadeInactivePanes'),
  toggle('side-panel-on-new', 'sidePanelOnNewSession'),
  whole('file-link-click', 'fileLinkClick', (click) => (click === 'switchboard' ? 'Open in Seshboard' : click === 'editor' ? 'Open in editor' : `Show in ${fileManagerName()}`)),
  choice('while-working', 'whileWorking', { queue: 'Queue', steer: 'Steer' }),
  toggle('answer-while-working', 'midTurnReplies'),
  toggle('escape-twice', 'escapeTwiceToStop'),
  toggle('quick-replies', 'quickReplies'),
  choice('resume-at-limit', 'resumeAtLimit', { ask: 'Ask each time', always: 'Always' }),
  toggle('catchup-summaries', 'catchUpSummaries'),
  toggle('activity-summaries', 'activitySummaries'),
  whole('helper-model', 'helperModel', (model) => model?.model ?? 'Claude Haiku'),
  // Usage
  toggle('show-cost', 'showCost'),
  toggle('show-bar-cost', 'showBarCost'),
  whole('cost-currency', 'costCurrency', (code) => code),
  field('large-context', 'contextWarning', 'enabled', onOff),
  field('large-context-percent', 'contextWarning', 'percent', (percent) => `${percent}%`),
  field('large-context-notify', 'contextWarning', 'notifyExpiry', onOff),
  field('large-context-quit', 'contextWarning', 'onQuit', onOff),
  // Remote, Create and About
  toggle('remote-idle-line', 'remoteIdleLine'),
  choice('companion-animations', 'companionAnimations', { lively: 'Lively', calm: 'Calm', off: 'Off' }),
  whole('canvases-folder', 'canvasesFolder', (folder) => folder || '~/.seshboard/canvases'),
  whole('canvas-idle', 'canvasIdleMinutes', (minutes) => plural(minutes, 'minute')),
  toggle('show-mods', 'showMods'),
  toggle('auto-update', 'autoUpdate'),
  choice('update-channel', 'updateChannel', { stable: 'Stable', beta: 'Beta' }),
];

/**
 * Preferences that aren't settings: what the app remembers (tips seen, widths, the version of a file), and choices
 * made where they show (the sidebar's View button, the rails, one mod or canvas), which a Reset here would surprise.
 * A new preference goes in `SETTINGS` or here; the test asks for it.
 */
export const NOT_SETTINGS: readonly (keyof Preferences)[] = [
  'fileLinkClickRevision',
  'whatsNewSeen',
  'welcomeShown',
  'browserSearchUrl',
  'colorThemeId',
  'browserIntro',
  'companionsIntro',
  'projectTagsIntro',
  'notificationsPausedUntil',
  'catchUpFolded',
  'hiddenMods',
  'githubHintSeen',
  'providerOffersDismissed',
  'companionRulesHintDismissed',
  'companionTabs',
  'companionThreadWidth',
  'companionThreadSizing',
  'sidebarSort',
  'sidebarGroup',
  'sidebarShowDone',
  'railHidden',
  'railHiddenCanvases',
  'railOrder',
  'navRailOrder',
  'navRailHidden',
  'navRailRemoteCompanions',
  'companionOrder',
  'railApps',
  'canvasPrefs',
  'navCanvases',
  'canvasSessions',
  'githubStar',
  'setupCompletedAt',
];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The settings that differ from their defaults, in the menu's order. */
export function changedSettings(prefs: Preferences, names: SettingNames): ChangedSetting[] {
  return SETTINGS.filter((s) => !same(s.read(prefs), s.read(D))).map((s) => ({ entry: s.entry, value: s.show(prefs, names), byDefault: s.show(D, names) }));
}

/** What puts these settings back to their defaults, in one change: several can be parts of the same preference. */
export function resetPatch(prefs: Preferences, entries: readonly string[]): PreferencesPatch {
  let now = prefs;
  let patch: Record<string, unknown> = {};
  for (const setting of SETTINGS) {
    if (!entries.includes(setting.entry)) continue;
    now = mergePreferences(now, setting.reset(now)) as unknown as Preferences;
    patch = { ...patch, [setting.key]: now[setting.key] };
  }
  return patch as PreferencesPatch;
}

/** The change that brings back what `patch` replaces, for Undo. */
export function undoPatch(prefs: Preferences, patch: PreferencesPatch): PreferencesPatch {
  return Object.fromEntries(Object.keys(patch).map((key) => [key, prefs[key as keyof Preferences]])) as PreferencesPatch;
}

/** What a change does to the settings, for a preview: only the ones that end up different. */
export function previewPatch(prefs: Preferences, patch: PreferencesPatch, names: SettingNames): Array<{ entry: string; now: string; then: string }> {
  const after = mergePreferences(prefs, patch) as unknown as Preferences;
  return SETTINGS.filter((s) => !same(s.read(prefs), s.read(after))).map((s) => ({ entry: s.entry, now: s.show(prefs, names), then: s.show(after, names) }));
}
