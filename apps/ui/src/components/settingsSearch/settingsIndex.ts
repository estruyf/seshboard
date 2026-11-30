import { clickKeysFor, formatKeys, keysFor } from '../../lib/shortcuts.ts';
import { fileManagerName, trashName } from '../../lib/platform.ts';
import { HIDE_DOCK_DETAIL, HIDE_DOCK_LABEL, KEEP_RUNNING_LABEL, keepRunningDetail, MENU_BAR_KEYWORDS, menuBarDetail, menuBarLabel } from '../general/menuBarCopy.ts';
import { keepAwakeDetail, keepAwakeLabel } from '../general/keepAwake.ts';
import { BACKGROUND_LABEL, backgroundDetail, NEEDS_YOU_DETAIL, NEEDS_YOU_LABEL, QUICK_START_KEYWORDS, SHORTCUT_DETAIL } from '../general/quickStartCopy.ts';
import { openAtLoginDetail } from '../general/openAtLogin.ts';
import { shellCommandDetail } from '../general/shellCommand.ts';
import { CODE_HIGHLIGHTING_DETAIL, FILE_ICONS_DETAIL, MINIMAL_MODE_DETAIL, PROJECT_COLORS_DETAIL } from '../theme/minimalCopy.ts';
import { appIconDetail, DOCK_ACTIVITY_DETAIL, DOCK_ACTIVITY_LABEL } from '../theme/appIconCopy.ts';
import { GLOBAL_EFFORT_DETAIL, GLOBAL_FALLBACK_DETAIL, GLOBAL_MODE_DETAIL, GLOBAL_MODEL_DETAIL } from '../../lib/modes.ts';
import { SIDE_PANEL_DETAIL, SIDE_PANEL_HALF_DETAIL } from '../transcript/sidePanelCopy.ts';
import { ESCAPE_TWICE_DETAIL } from '../composer/escapeStop.ts';
import { QUICK_REPLY_DETAIL } from '../composer/quickReply.ts';
import { BROWSER_CONTROL_DETAIL, BROWSER_SCRIPTS_DETAIL, BROWSER_DETAIL, SITE_ACTIONS_DETAIL, VISUALS_DETAIL, WEB_PREVIEW_DETAIL } from '../general/visualsCopy.ts';
import type { SettingEntry } from './searchSettings.ts';

/**
 * Everything Settings' search can find, page by page in the order of the Settings list. Labels and the
 * lines under them are the ones the page shows; `keywords` are the other words people search for.
 * A new setting gets an entry here; the smoke test opens every entry and checks it lands on its setting.
 * Built when called, so shortcuts and the Trash's name match the platform.
 */
export function settingsIndex(): SettingEntry[] {
  const quit = formatKeys(keysFor('quit'));
  const trash = trashName();
  return [
    // General
    { id: 'open-at-login', page: 'general', label: 'Open at login', detail: openAtLoginDetail(), keywords: 'launch start startup boot restart login item sign in automatically virtual machine vm', target: '[data-open-at-login]' },
    { id: 'startup', page: 'general', label: 'On startup', detail: 'What Seshboard shows when it opens: Home, the last session or New session.', keywords: 'launch open start', target: '[data-startup-view]' },
    { id: 'setup-again', page: 'general', label: 'Run setup again', detail: 'The first launch setup: your agents, your sessions, the look and notifications.', keywords: 'first launch setup wizard onboarding welcome start over tour', target: '[data-setup-again]' },
    { id: 'keep-awake', page: 'general', label: keepAwakeLabel(), detail: keepAwakeDetail(), keywords: 'caffeinate sleep awake power insomnia prevent idle lid battery vm virtual machine schedules triggers remote', target: '[data-keep-awake]' },
    { id: 'menu-bar', page: 'general', label: menuBarLabel(), detail: menuBarDetail(), keywords: MENU_BAR_KEYWORDS, target: '[data-menu-bar-setting]' },
    { id: 'keep-running', page: 'general', label: KEEP_RUNNING_LABEL, detail: keepRunningDetail(), keywords: `${MENU_BAR_KEYWORDS} close window quit exit background`, target: '[data-keep-running]' },
    { id: 'quick-start-shortcut', page: 'general', label: 'Quick start shortcut', detail: SHORTCUT_DETAIL, keywords: `${QUICK_START_KEYWORDS} keys record change`, target: '[data-quick-start-shortcut]' },
    { id: 'quick-start-background', page: 'general', label: BACKGROUND_LABEL, detail: backgroundDetail(), keywords: `${QUICK_START_KEYWORDS} open bring forward`, target: '[data-quick-start-background]' },
    { id: 'quick-start-needs-you', page: 'general', label: NEEDS_YOU_LABEL, detail: NEEDS_YOU_DETAIL, keywords: `${QUICK_START_KEYWORDS} waiting permission`, target: '[data-quick-start-needs-you]' },
    { id: 'hide-dock', page: 'general', os: 'darwin', label: HIDE_DOCK_LABEL, detail: HIDE_DOCK_DETAIL, keywords: `${MENU_BAR_KEYWORDS} hide accessory`, target: '[data-hide-dock]' },
    { id: 'shell-command', page: 'general', label: 'Shell command', detail: shellCommandDetail(), keywords: 'terminal cli command line path code . switchboard seshboard sesh open folder install bin', target: '[data-shell-command]' },
    {
      id: 'new-session-mode',
      page: 'general',
      label: 'Global permission mode',
      detail: GLOBAL_MODE_DETAIL,
      keywords: 'new session default ask first before edits accept edits plan auto mode permissions profile project remember last',
      target: '[data-new-session-mode]',
    },
    {
      id: 'new-session-model',
      page: 'general',
      label: 'Global model',
      detail: GLOBAL_MODEL_DETAIL,
      keywords: 'new session default model opus sonnet haiku auto claude code profile project',
      target: '[data-new-session-model]',
    },
    {
      id: 'new-session-effort',
      page: 'general',
      label: 'Global effort',
      detail: GLOBAL_EFFORT_DETAIL,
      keywords: 'new session default effort thinking reasoning low medium high extra max claude code profile project',
      target: '[data-new-session-effort]',
    },
    {
      id: 'new-session-fallback-model',
      page: 'general',
      label: 'Global fallback model',
      detail: GLOBAL_FALLBACK_DETAIL,
      keywords: 'fallback backup model overloaded unavailable busy switch retry opus sonnet haiku claude code profile project',
      target: '[data-new-session-fallback-model]',
    },
    {
      id: 'chrome',
      page: 'general',
      label: 'Use Claude in Chrome',
      detail: 'Sessions get the browser tools of the Claude in Chrome extension, which needs to be installed in Chrome. Applies to sessions you start or resume after you change it.',
      keywords: 'browser chrome extension mcp tools claude-in-chrome --chrome web',
      target: '[data-chrome-setting]',
    },
    {
      id: 'agent-visuals',
      page: 'general',
      label: 'Visuals in replies',
      detail: VISUALS_DETAIL,
      keywords: 'visual diagram chart widget draw mcp app show_widget visualize codex copilot antigravity',
      target: '[data-agent-visuals-setting]',
    },
    {
      id: 'web-preview',
      page: 'general',
      label: 'Allow browser previews',
      detail: WEB_PREVIEW_DETAIL,
      keywords: 'web preview dev server localhost site page',
      target: '[data-web-preview-setting]',
    },
    {
      id: 'browser',
      page: 'general',
      label: 'Allow browser',
      detail: BROWSER_DETAIL,
      keywords: 'web page tabs pin github pull request url internet',
      target: '[data-browser-setting]',
    },
    { id: 'confirm-quit', page: 'general', label: 'Ask before quitting', detail: `${quit} shows a prompt first; pressing ${quit} again quits.`, keywords: 'quit exit close confirm', target: '[data-confirm-quit]' },

    // Browser (only while the browser is on)
    {
      id: 'browser-control',
      page: 'browser',
      label: 'Allow Seshboard to control the browser',
      detail: BROWSER_CONTROL_DETAIL,
      keywords: 'agent claude copilot codex browser tools control click type test check page sites dev server',
      target: '[data-browser-control-setting]',
    },
    {
      id: 'browser-scripts',
      page: 'browser',
      label: 'Allow scripts in pages',
      detail: BROWSER_SCRIPTS_DETAIL,
      keywords: 'agent evaluate javascript script run network requests responses fetch api devtools token sharepoint',
      target: '[data-browser-scripts-setting]',
    },
    {
      id: 'browser-profiles',
      page: 'browser',
      label: 'Browser profiles',
      detail: 'Each profile keeps its own logins, site data and cache, so you can use one site with several accounts side by side.',
      keywords: 'browser profile account accounts login logins sign in cookies storage partition container separate test users admin customer reset delete new',
      target: '[data-new-browser-profile]',
    },
    {
      id: 'site-actions',
      page: 'browser',
      label: 'Site actions',
      detail: SITE_ACTIONS_DETAIL,
      keywords: 'start session page github pull request issue sentry jira url pattern prompt template button address bar right click menu extension',
      target: '[data-add-site-action]',
    },

    // Theme
    { id: 'appearance', page: 'theme', label: 'Light or dark', detail: 'Light, Dark or Follow the system.', keywords: 'appearance dark mode light mode night colour color scheme match system', target: '[data-color-scheme]' },
    { id: 'appearance-theme', page: 'theme', label: 'Theme', detail: 'Seshboard, Black and white, or Black and white, light.', keywords: 'appearance black white greys grey gray monochrome colours colors', target: '[data-appearance-cards]' },
    { id: 'minimal-mode', page: 'theme', label: 'Minimal mode', detail: MINIMAL_MODE_DETAIL, keywords: 'quiet calm minimalist less clutter one line chips badges counts borders', target: '[data-minimal-mode]' },
    { id: 'code-highlighting', page: 'theme', label: 'Code highlighting', detail: CODE_HIGHLIGHTING_DETAIL, keywords: 'syntax colours colors code blocks diffs one colour plain monochrome', target: '[data-code-highlighting]' },
    { id: 'file-icons', page: 'theme', label: 'File icons', detail: FILE_ICONS_DETAIL, keywords: 'icon theme icon pack vs code vscode material seti explorer files tree folders', target: '[data-file-icon-theme]' },
    { id: 'project-colors', page: 'theme', label: 'Project colours', detail: PROJECT_COLORS_DETAIL, keywords: 'project colors tiles letters icons grey gray', target: '[data-project-colors]' },
    { id: 'theme', page: 'theme', label: 'Seshboard themes', detail: 'Colours for the app, the code blocks and the terminal. Themes are JSON files you can share.', keywords: 'color colors palette syntax', target: '[data-theme-picker]' },
    { id: 'theme-import', page: 'theme', label: 'Import…', detail: 'Add a theme from a .json file.', keywords: 'theme file json drop', target: '[data-theme-import]' },
    { id: 'theme-folder', page: 'theme', label: 'Open themes folder', detail: 'Where imported themes are kept.', keywords: 'theme files', target: '[data-theme-folder]' },
    { id: 'app-icon', page: 'theme', label: 'App icon', detail: appIconDetail(), keywords: 'icon dock taskbar logo app switcher colourway colorway', target: '[data-app-icon-picker]' },
    { id: 'dock-activity', page: 'theme', label: DOCK_ACTIVITY_LABEL, detail: DOCK_ACTIVITY_DETAIL, keywords: 'dock icon animation animate working busy running activity progress lights cables light smooth off cpu battery', target: '[data-dock-activity]', os: 'darwin' },
    {
      id: 'app-icon-remote',
      page: 'theme',
      label: 'Use it on your phone too',
      detail: "The remote app's icon and the browser tab. On a phone, add it to the Home Screen again to see the change.",
      keywords: 'app icon logo remote phone home screen favicon tab',
      target: '[data-app-icon-remote]',
      // Only with Remote set up.
      fallback: '[data-app-icon-picker]',
    },

    // Sidebar
    { id: 'sidebar-style', page: 'sidebar', label: 'Sidebar style', detail: 'Large icons, Standard or Compact. Large icons makes each session’s project easy to spot.', keywords: 'density rows size', target: '[data-sidebar-style]' },
    {
      id: 'session-scope',
      page: 'sidebar',
      label: 'Show sessions from other apps',
      detail: 'Also list sessions from Terminal, Claude desktop and your editor. Off shows only sessions you started or continued in Seshboard.',
      keywords: 'external vs code all sessions',
      target: '[data-session-scope]',
    },
    {
      id: 'quick-actions',
      page: 'sidebar',
      label: 'Quick actions on hover',
      detail: 'Mark read, Pin and Done appear on a row under the pointer.',
      keywords: 'hover archive done quick actions mark as read unread pin unpin stop buttons row one click',
      target: '[data-quick-actions-setting]',
    },
    {
      id: 'quick-actions-show',
      page: 'sidebar',
      label: 'Show',
      detail: 'Quick actions on hover: Done only, or New · Read · Pin · Done.',
      keywords: 'hover archive done quick actions mark as read pin buttons done only',
      target: '[data-quick-actions-show]',
      // Only while Quick actions on hover is on.
      fallback: '[data-quick-actions-setting]',
    },

    // Sessions
    {
      id: 'mark-read-after',
      page: 'sessions',
      label: 'Mark as read after',
      detail: 'A session you open unread is marked read once it has been in front of you for the seconds you set.',
      keywords: 'unread read seen viewed delay seconds outlook',
      target: '[data-mark-read-after]',
    },
    {
      id: 'auto-archive',
      page: 'sessions',
      label: 'Move finished sessions to Done after',
      detail: 'Working, needs you, unread and pinned sessions stay in the list. New activity brings a session back.',
      keywords: 'archive archived done inactive days old clean up',
      target: '[data-auto-archive-value]',
    },
    {
      id: 'auto-delete',
      page: 'sessions',
      label: 'Delete Done sessions',
      detail: `A session in Done goes to the ${trash} after the days you set. Pinned and working sessions, and ones with a queued prompt or an unsent message, are kept.`,
      keywords: 'remove trash recycle bin clean up disk space old',
      target: '[data-auto-delete]',
    },
    {
      id: 'done-on-merge',
      page: 'sessions',
      label: 'Move to Done when its pull request merges',
      detail: 'A session whose pull request merged goes to Done, unless it is pinned, working, open in Seshboard or active since.',
      keywords: 'merged pull request pr github done archive automatically',
      target: '[data-done-on-merge]',
    },
    {
      id: 'claude-cleanup',
      page: 'sessions',
      label: 'Claude Code’s own cleanup',
      detail: 'Claude Code deletes old transcripts on its own, after the days set in each profile (cleanupPeriodDays).',
      keywords: 'cleanupPeriodDays transcripts delete',
      target: '[data-claude-cleanup]',
      fallback: '[data-sessions-settings]',
    },
    { id: 'all-sessions', page: 'sessions', label: 'All sessions', detail: 'Every session, grouped by month, with filters. Reopen them or move them to the ' + trash + '.', keywords: 'manage overview table disk size unarchive', target: '[data-session-manager]' },

    // Projects
    {
      id: 'project-order',
      page: 'projects',
      label: 'Project order',
      detail: 'How New session, Home and the command palette list your projects: the ones you used last first, or the order you set in Projects.',
      keywords: 'sort recent your order',
      target: '[data-project-order]',
    },
    {
      id: 'clone-github',
      page: 'projects',
      label: 'Clone from GitHub',
      detail: 'Start a project from a GitHub URL. New session clones it into the folder below, adds it to your projects and runs your first prompt there.',
      keywords: 'git clone repository repo url download',
      target: '[data-clone-enabled]',
    },
    { id: 'clone-folder', page: 'projects', label: 'Clone into', detail: 'The folder new projects go in, such as ~/Developer.', keywords: 'clone folder developer code location', target: '[data-clone-folder-choose]' },

    // Mods
    {
      id: 'show-mods',
      page: 'mods',
      label: 'Show mods',
      detail: "Bands, panes, statuses, toasts and replaced views from your plugins. Off, sessions use only Seshboard's own views.",
      keywords: 'mods plugins panes status line statusline bands toasts ui surfaces extensions',
      target: '[data-show-mods]',
    },
    {
      id: 'mods-list',
      page: 'mods',
      label: 'Mods',
      detail: 'Each mod from your enabled plugins, with a switch that shows or hides its UI here.',
      keywords: 'mods plugins panes status line hide show ui enabledPlugins managed marketplace',
      target: '[data-mods-list]',
      fallback: '[data-mods-settings]',
    },

    // Canvases
    { id: 'canvases-folder', page: 'canvases', label: 'Your canvases folder', detail: 'Where your canvases live: ~/.seshboard/canvases unless you pick another folder.', keywords: 'canvas canvases folder apps dashboard seshboard', target: '[data-canvases-folder-change]' },
    { id: 'canvas-idle', page: 'canvases', label: 'Stop a canvas after it is idle for', detail: 'A canvas nobody has open stops after this long.', keywords: 'canvas idle stop minutes keep running resources', target: '[data-canvas-idle-default]' },
    { id: 'my-canvases', page: 'canvases', label: 'Your canvases', detail: 'Each canvas with Trust, On, Offer on the activity bar and Stop when idle.', keywords: 'canvas canvases trust on off activity bar pin', target: '[data-my-canvases]', fallback: '[data-canvases-settings]' },

    // Conversation
    {
      id: 'tool-activity',
      page: 'conversation',
      label: 'Tool activity',
      detail: 'Summarised shows each run of tool calls as one line, like Claude Code. Every step shows each one.',
      keywords: 'summarised summarized every step tools steps',
      target: '[data-tool-activity]',
    },
    {
      id: 'conversation-view',
      page: 'conversation',
      label: 'Conversation view',
      detail: 'Skim folds Claude\'s messages between tool calls and shows what changed once a turn has finished. Full shows everything.',
      keywords: 'skim full fold less reading stats',
      target: '[data-conversation-view]',
    },
    {
      id: 'skim-marks',
      page: 'conversation',
      label: 'Let the agent mark its key sentences',
      detail: 'In Skim, the agent ends a long reply with a hidden line that names its key sentences, and the rest fade. It costs a few tokens per turn.',
      keywords: 'skim fade highlight marks key sentences important reply system prompt keep',
      target: '[data-skim-marks-setting]',
    },
    {
      id: 'prompt-outline',
      page: 'conversation',
      label: 'Show prompt outline',
      detail: 'A thin rail beside the conversation with a mark for each of your prompts. Click a mark to go back to it.',
      keywords: 'outline prompts rail marks minimap jump previous next long conversation navigate',
      target: '[data-prompt-outline-setting]',
    },
    {
      id: 'fade-panes',
      page: 'conversation',
      label: 'Fade inactive panes',
      detail: "With sessions side by side, the panes you aren't working in are faded until you point at one. Off, they look the same as the active pane, which keeps its line along the top.",
      keywords: 'split view panes tiles dim faded opacity inactive active focus side by side',
      target: '[data-fade-panes-setting]',
    },
    {
      id: 'side-panel-on-new',
      page: 'conversation',
      label: 'Open the side panel in new sessions',
      detail: SIDE_PANEL_DETAIL,
      keywords: 'side panel right panel open default new session start launcher tools layout',
      target: '[data-side-panel-on-new-setting]',
    },
    {
      id: 'side-panel-half',
      page: 'conversation',
      label: 'Panels at half width',
      detail: SIDE_PANEL_HALF_DETAIL,
      keywords: 'side panel right panel width half split 50 resize size wide layout changes browser ask',
      target: '[data-side-panel-half-setting]',
    },
    {
      id: 'turn-details',
      page: 'conversation',
      label: 'Under each reply',
      detail: 'Shows next to the actions when you hover a reply. Nothing, Time, Time and duration, or Time, duration and tokens.',
      keywords: 'timestamp time duration tokens turn ended took how long clock usage reply line',
      target: '[data-turn-details-setting]',
    },
    {
      id: 'file-link-click',
      page: 'conversation',
      label: 'Clicking a file link',
      detail: `What a click does on a file in Claude’s replies. Markdown, HTML and code files open in Seshboard, other files in ${fileManagerName()}. ${formatKeys(clickKeysFor('transcript.file-link-other'))} opens the editor, and right-click lists every way.`,
      keywords: `file link path click open show reveal preview markdown html seshboard switchboard editor ${fileManagerName()} finder explorer shift context menu`,
      target: '[data-file-link-click]',
    },
    {
      id: 'while-working',
      page: 'conversation',
      label: 'Enter',
      detail: `Queue holds your message in Up next until Claude finishes the turn. Steer gives it to Claude now, and Claude reads it at its next step. ${formatKeys(keysFor('composer.send-now'))} always stops Claude and sends at once.`,
      keywords: 'while working queue steer message send busy up next',
      target: '[data-while-working]',
    },
    {
      id: 'escape-twice',
      page: 'conversation',
      label: 'Press Esc twice to stop',
      detail: ESCAPE_TWICE_DETAIL,
      keywords: 'escape esc stop interrupt cancel twice double accident accidental working',
      target: '[data-escape-twice-setting]',
    },
    {
      id: 'quick-replies',
      page: 'conversation',
      label: 'Suggested replies',
      detail: QUICK_REPLY_DETAIL,
      keywords: 'suggestion suggested reply quick answer go yes continue tab chip predict next message',
      target: '[data-quick-replies-setting]',
    },
    {
      id: 'resume-at-limit',
      page: 'conversation',
      label: 'Resume after a usage limit resets',
      detail: 'Ask each time offers Resume when it resets on a session a usage limit stopped. Always resumes it by itself, shortly after the limit resets.',
      keywords: 'usage limit rate limit plan reset continue resume automatically wait 5-hour weekly',
      target: '[data-resume-at-limit]',
    },
    {
      id: 'catchup-summaries',
      page: 'conversation',
      label: 'Write catch-up summaries with Haiku',
      detail: 'A short briefing when a session finishes, and a plain answer to Why? on a permission.',
      keywords: 'catch-up briefing banner summary what happened review why permission model tokens',
      target: '[data-catchup-summaries]',
    },
    {
      id: 'activity-summaries',
      page: 'conversation',
      label: 'Write the day in short with Haiku',
      detail: 'A few lines on what you did each day, on Activity and Home.',
      keywords: 'activity day summary yesterday standup model tokens',
      target: '[data-activity-summaries]',
    },
    { id: 'auto-model', page: 'conversation', label: 'Auto model', detail: 'Shows Auto in the model menu. Haiku reads only your prompt, never your files or memory.', keywords: 'automatic routing pick choose', target: '[data-auto-model-enabled]' },
    { id: 'auto-model-allowed', page: 'conversation', label: 'Models it can pick', detail: 'Haiku, Sonnet and Opus. At least one.', keywords: 'auto model', target: '[data-auto-model-allowed]' },
    { id: 'auto-model-lean', page: 'conversation', label: 'When in doubt', detail: 'Which way to lean on a close call: Cheaper, Balanced or Stronger.', keywords: 'auto model cost', target: '[data-auto-model-lean]' },
    { id: 'auto-model-suggest', page: 'conversation', label: 'Suggest a stronger model later', detail: 'More effort first, then the next model, when a session grows past its first prompt. Never switches by itself.', keywords: 'auto model upgrade', target: '[data-auto-model-suggest]' },

    // Notifications and sounds
    {
      id: 'notifications',
      page: 'notifications',
      label: 'Notifications',
      detail: 'A system notification when Claude needs you, finishes or stops with an error, and when a project action ends.',
      keywords: 'notification alerts banner notification centre center do not disturb needs you finished error action blocked permission system settings',
      target: '[data-notifications-toggle]',
    },
    { id: 'notifications-reminders', page: 'notifications', label: 'Reminders', detail: 'When a session you asked to be reminded about comes back.', keywords: 'reminder remind later snooze notification', target: '[data-notifications-reminders]' },
    { id: 'notifications-badge-reminders', page: 'notifications', label: 'Count reminders in the badge', detail: "Due reminders count with what needs you, on the app's icon.", keywords: 'badge dock taskbar count reminders', target: '[data-notifications-badge-reminders]' },
    { id: 'notifications-test', page: 'notifications', label: 'Check that they come through.', detail: 'Send a test notification', keywords: 'notification test try', target: '[data-notifications-test]' },
    { id: 'sounds', page: 'notifications', label: 'Sounds', detail: 'A sound per moment. Works with notifications on or off.', keywords: 'sound audio chime alert mute notification', target: '[data-sounds-toggle]' },
    { id: 'sound-needs-you', page: 'notifications', label: 'Needs you', detail: 'Claude asks for a permission, has a question or a plan.', keywords: 'sound needs you permission question plan waiting', target: '[data-sound-event="needsYou"]' },
    { id: 'sound-finished', page: 'notifications', label: 'Finished', detail: 'Claude finished a turn.', keywords: 'sound finished done complete chime', target: '[data-sound-event="finished"]' },
    { id: 'sound-error', page: 'notifications', label: 'Stopped with an error', detail: 'Claude stopped because something failed.', keywords: 'sound error failed', target: '[data-sound-event="error"]' },
    { id: 'sound-action-ended', page: 'notifications', label: 'Project action ended', detail: 'A project action like Dev or Test stopped.', keywords: 'sound action dev test script', target: '[data-sound-event="actionEnded"]' },
    { id: 'sound-volume', page: 'notifications', label: 'Volume', detail: 'For every sound.', keywords: 'sound volume loud quiet', target: '[data-sound-volume]' },

    // Focus
    { id: 'focus-limit', page: 'focus', label: 'Focus limit', detail: 'Ask before going over a set number of sessions.', keywords: 'at once concurrent maximum', target: '[data-focus-limit-switch]' },
    {
      id: 'focus-limit-count',
      page: 'focus',
      label: 'Sessions at the same time',
      detail: 'Working, waiting for you, or finished but not read yet.',
      keywords: 'focus limit number maximum',
      target: '[data-focus-limit-value]',
      fallback: '[data-focus-limit-switch]',
    },
    { id: 'focus-mode', page: 'focus', label: 'When you reach it', detail: 'Nudge asks first. Strict waits until you finish, settle or stop one.', keywords: 'focus limit nudge strict', target: '[data-focus-mode]', fallback: '[data-focus-limit-switch]' },
    {
      id: 'focus-external',
      page: 'focus',
      label: 'Count terminal and IDE sessions',
      detail: 'Also count live Claude Code sessions started outside Seshboard.',
      keywords: 'focus limit external vs code',
      target: '[data-focus-count-external]',
      fallback: '[data-focus-limit-switch]',
    },
    {
      id: 'focus-remote',
      page: 'focus',
      label: 'Count sessions on other computers',
      detail: 'Also count sessions that are working, need you or are unread on computers you paired.',
      keywords: 'focus limit remote computers paired',
      target: '[data-focus-count-remote]',
      fallback: '[data-focus-limit-switch]',
    },

    // Claude profiles
    {
      id: 'profiles',
      page: 'profiles',
      label: 'Claude profiles',
      detail: 'Use more than one Claude account, for example a personal plan and a work one. Each profile is a Claude Code config folder with its own login.',
      keywords: 'accounts login work personal config folder copilot codex antigravity gemini',
      target: '[data-profiles]',
    },
    {
      id: 'profile-defaults',
      page: 'profiles',
      label: 'New session defaults',
      detail: 'The model, effort, permission mode and workspace new sessions with a profile start with, unless their project sets its own.',
      keywords: 'account model effort permissions mode worktree default',
      target: '[data-profile-defaults-toggle]',
      fallback: '[data-profiles]',
    },
    {
      id: 'profile-sign-in',
      page: 'profiles',
      label: 'Sign in',
      detail: 'Opens Claude Code with a profile that isn’t signed in yet, in Seshboard’s terminal.',
      keywords: 'account login /login terminal claude_config_dir',
      target: '[data-profile-sign-in]',
      fallback: '[data-profiles]',
    },
    { id: 'add-profile', page: 'profiles', label: 'Add profile', detail: 'A Claude Code config folder with its own login.', keywords: 'account new', target: '[data-add-profile]', fallback: '[data-profiles]' },
    { id: 'profile-guide', page: 'profiles', label: 'How to set up another profile', detail: 'Create a config folder and sign in, add it here, and link your projects.', keywords: 'account help', target: '[data-profile-guide-toggle]' },

    // Usage
    {
      id: 'usage-view',
      page: 'usage',
      label: 'Usage view',
      detail: 'Which sessions, projects and models used your plan, and how your limits filled up over time.',
      keywords: 'open usage plan limits tokens insights 5-hour weekly',
      target: '[data-usage-view-setting]',
    },
    {
      id: 'show-cost',
      page: 'usage',
      label: 'Show estimated cost',
      detail: "What your tokens would cost at API prices: after the usage bars, for each session, and in the Usage view.",
      keywords: 'cost price money dollars euro spend api estimate usage bar footer session project model tokens',
      target: '[data-show-cost]',
    },
    {
      id: 'show-bar-cost',
      page: 'usage',
      label: 'Show it on the usage bars',
      detail: 'The estimated cost of the 5-hour and weekly windows, in the usage tooltip under the message box and in New session.',
      keywords: 'cost price money dollars euro estimate usage bar footer stats 5h week',
      target: '[data-show-bar-cost]',
    },
    {
      id: 'cost-currency',
      page: 'usage',
      label: 'Currency',
      detail: 'The currency of the estimated cost.',
      keywords: 'money dollars euro pounds yen exchange rate cost price',
      target: '[data-cost-currency]',
    },
    {
      id: 'large-context',
      page: 'usage',
      label: 'Warn about a large context',
      detail: 'Says above the message box how large it is and when its cache expires.',
      keywords: 'context window full percent prompt cache expire expiry compact tokens warning alert ring',
      target: '[data-large-context-enabled]',
    },
    {
      id: 'large-context-percent',
      page: 'usage',
      label: 'Large from',
      detail: 'How full the context window is before it counts as large. The context ring turns orange here too.',
      keywords: 'context window percent threshold full warning ring orange',
      target: '[data-large-context-percent]',
    },
    {
      id: 'large-context-notify',
      page: 'usage',
      label: 'Notify before the cache expires',
      detail: "5 minutes before a large session's hour-long cache expires.",
      keywords: 'prompt cache expire expiry notification reminder context hour',
      target: '[data-large-context-notify]',
    },
    {
      id: 'large-context-quit',
      page: 'usage',
      label: 'Warn when quitting',
      detail: 'Quitting with a large session open asks first.',
      keywords: 'quit exit close context cache prompt warning end of day',
      target: '[data-large-context-quit]',
    },

    // Memory
    {
      id: 'memory-personal',
      page: 'memory',
      label: 'Personal memory',
      detail: 'Loads in every project. Plain Markdown in a folder you choose (iCloud, Dropbox, git).',
      keywords: 'claude.md folder sync',
      target: '[data-memory-personal]',
      fallback: '[data-settings-page="memory"] section',
    },
    { id: 'memory-folder', page: 'memory', label: 'Change folder…', detail: 'Where your personal memory is kept.', keywords: 'memory location move', target: '[data-memory-change-folder]', fallback: '[data-settings-page="memory"] section' },
    { id: 'memory-list', page: 'memory', label: 'Personal memories', detail: 'Memory about you and how you like to work.', keywords: 'notes preferences', target: '[data-memory-personal-list]', fallback: '[data-settings-page="memory"] section' },
    { id: 'memory-import', page: 'memory', label: 'Import from Claude export…', detail: 'Bring in what the Claude app remembers about you.', keywords: 'claude.ai', target: '[data-memory-import-export]', fallback: '[data-settings-page="memory"] section' },
    { id: 'memory-paste', page: 'memory', label: 'Paste from Claude app…', keywords: 'claude.ai import', target: '[data-memory-paste-app]', fallback: '[data-settings-page="memory"] section' },
    { id: 'memory-copy', page: 'memory', label: 'Copy for Claude app…', keywords: 'claude.ai export', target: '[data-memory-copy-for-app]', fallback: '[data-settings-page="memory"] section' },
    // Prompts
    { id: 'prompts-new', page: 'prompts', label: 'New prompt', detail: 'Prompts with blanks you fill in when you use them. Type / in any message box.', keywords: 'prompts templates snippets saved blanks create add', target: '[data-saved-prompts-new]' },
    { id: 'prompts-list', page: 'prompts', label: 'Saved prompts', detail: 'Every project, just for you, or shared with the project.', keywords: 'prompts templates snippets saved blanks share move delete edit', target: '[data-saved-prompts-settings]', fallback: '[data-settings-page="prompts"] section' },

    // Pipelines
    {
      id: 'pipelines',
      page: 'pipelines',
      label: 'Pipelines',
      detail: 'Steps Seshboard runs for one task, each as a sub-session under the session you run it from.',
      keywords: 'pipeline workflow plan execute validate push steps sub-session chain automate',
      target: '[data-pipelines-settings]',
    },
    { id: 'pipelines-new', page: 'pipelines', label: 'New pipeline', detail: 'Start your own, for this project or all projects.', keywords: 'pipeline create add workflow', target: '[data-pipeline-new]', fallback: '[data-pipelines-settings]' },
    {
      id: 'pipelines-duplicate',
      page: 'pipelines',
      label: 'Duplicate',
      detail: 'Built-in pipelines are read only. Duplicate one to change it.',
      keywords: 'pipeline copy built in edit',
      target: '[data-pipeline-duplicate]',
      fallback: '[data-pipelines-settings]',
    },
    {
      id: 'pipelines-steps',
      page: 'pipelines',
      label: 'Steps',
      detail: 'Fresh or a fork of an earlier step, with its model, effort, mode and prompt. @ links the parent or an earlier step.',
      keywords: 'pipeline step fork fresh model effort mode read only prompt @parent mention add reorder',
      target: '[data-pipeline-steps]',
      fallback: '[data-pipelines-settings]',
    },
    { id: 'pipelines-run-first', page: 'pipelines', label: 'Run first', detail: 'Project actions a step runs before Claude starts. Their results go in the prompt.', keywords: 'pipeline actions test lint before', target: '[data-pipeline-run-first]', fallback: '[data-pipeline-steps]' },
    {
      id: 'pipelines-verdict',
      page: 'pipelines',
      label: 'Ends with a verdict',
      detail: 'Changes go back to an earlier step, up to a number of rounds.',
      keywords: 'pipeline review validate pass changes needed rounds loop',
      target: '[data-pipeline-verdict]',
      fallback: '[data-pipeline-steps]',
    },
    { id: 'pipelines-confirm', page: 'pipelines', label: 'Wait for me before this step', detail: 'The run waits for you to continue before the step starts.', keywords: 'pipeline confirm pause hold continue', target: '[data-pipeline-confirm]', fallback: '[data-pipeline-steps]' },
    { id: 'pipelines-auto-push', page: 'pipelines', label: 'Push without asking', detail: 'Push commits, pushes and opens the pull request by itself. Only for your own pipelines.', keywords: 'pipeline push commit pull request pr auto', target: '[data-pipeline-auto-push]', fallback: '[data-pipeline-steps]' },
    { id: 'pipelines-tree', page: 'pipelines', label: 'The tree it makes', detail: 'Each step is a sub-session under the session you run it from.', keywords: 'pipeline tree sub-sessions parent preview', target: '[data-pipeline-tree]', fallback: '[data-pipelines-settings]' },

    // VS Code
    {
      id: 'companion',
      page: 'vscode',
      label: 'VS Code',
      detail: 'The Seshboard extension sends what you’re looking at in the editor to a session, as chips above the message box.',
      keywords: 'cursor windsurf extension editor companion ide',
      target: '[data-companion-settings]',
    },
    { id: 'companion-install', page: 'vscode', label: 'Visual Studio Marketplace', detail: 'Install the Seshboard extension.', keywords: 'install download extension open vsx cursor windsurf', target: '[data-companion-link="marketplace"]' },

    // Browser extension
    {
      id: 'browser-extension',
      page: 'browserExtension',
      label: 'Browser extension',
      detail: 'The Seshboard extension sends what you select on a page to a session, or starts one in the page’s project.',
      keywords: 'chrome firefox edge brave browser extension web page selection companion',
      target: '[data-browser-extension-settings]',
    },
    { id: 'browser-extension-connect', page: 'browserExtension', label: 'Connect browsers', detail: 'Lets the extension in each browser on this computer reach Seshboard.', keywords: 'install native messaging host chrome firefox edge brave', target: '[data-browser-extension-action]', fallback: '[data-browser-extension-settings]' },
    { id: 'browser-extension-install', page: 'browserExtension', label: 'Chrome Web Store', detail: 'Install the Seshboard extension.', keywords: 'install download extension chrome edge brave vivaldi arc chromium store', target: '[data-browser-extension-link="chrome-web-store"]' },
    { id: 'browser-extension-install-firefox', page: 'browserExtension', label: 'Firefox Add-ons', detail: 'Install the Seshboard extension in Firefox.', keywords: 'install download extension firefox mozilla addons amo store', target: '[data-browser-extension-link="firefox-addons"]' },

    // Remote
    {
      id: 'remote-enabled',
      page: 'remote',
      label: 'Allow access from my phone',
      detail: 'Follow your sessions from your phone or another browser, answer Claude and send prompts. Only devices you pair get in.',
      keywords: 'phone mobile remote access iphone android tunnel turn on off switch status running',
      target: '[data-remote-enabled]',
    },
    { id: 'remote-pair', page: 'remote', label: 'Pair a device', detail: 'Scan a QR code with your phone, or open the link in another browser.', keywords: 'pair a phone qr code pairing add device browser', target: '[data-remote-action="pair"]', fallback: '[data-remote-settings]' },
    { id: 'remote-devices', page: 'remote', label: 'Paired devices', detail: 'Your phones, browsers and computers. Revoke disconnects one at once.', keywords: 'paired phones revoke devices remove browsers', target: '[data-remote-devices]', fallback: '[data-remote-settings]' },
    {
      id: 'remote-idle-line',
      page: 'remote',
      label: 'Show in the sidebar when nobody is connected',
      detail: 'While Remote is on, the bottom of the sidebar shows who is connected to this computer. With nobody connected, a quiet line says Remote is on.',
      keywords: 'sidebar connected to this mac devices nobody connected remote on line footer hide',
      target: '[data-remote-idle-line]',
      fallback: '[data-remote-settings]',
    },
    { id: 'remote-rename', page: 'remote', label: 'Rename a device', detail: 'Give a paired device a name you recognise.', keywords: 'rename name device phone label', target: '[data-remote-devices]', fallback: '[data-remote-settings]' },
    { id: 'remote-reconnect', page: 'remote', label: 'Reconnect a paired device', detail: 'After a quick tunnel restarted with a new address.', keywords: 'show the address to paired phones new address changed tunnel restarted', target: '[data-remote-link]', fallback: '[data-remote-settings]' },
    { id: 'remote-tunnel', page: 'remote', label: 'Connection', detail: 'Cloudflare quick tunnel, Tailscale, ngrok or your own address.', keywords: 'reach this computer through tunnel cloudflare cloudflared tailscale ngrok proxy address change', target: '[data-remote-connection]', fallback: '[data-remote-settings]' },
    { id: 'remote-port', page: 'remote', label: 'Advanced › Port', detail: 'The local port Remote listens on. Your tunnel forwards to it.', keywords: 'port 47615 listen local address forward tunnel advanced security', target: '[data-remote-advanced]', fallback: '[data-remote-settings]' },

    // Other computers
    {
      id: 'computers-link',
      page: 'remote',
      label: 'Other computers',
      detail: "Paste the link from another computer's Pair a device to follow its sessions from here.",
      keywords: 'another computer mac pc remote pair connect link machine sessions',
      target: '[data-remote-computers]',
    },
    { id: 'computers-list', page: 'remote', label: 'Paired computers', detail: 'Open its sessions, or Remove it.', keywords: 'forget remove computers machines offline open', target: '[data-computers-list]', fallback: '[data-remote-computers]' },
    { id: 'computers-rename', page: 'remote', label: 'Rename or colour a computer', detail: 'Give a paired computer a name and a colour of its own here, to tell it apart.', keywords: 'rename name label colour color computer machine violet purple', target: '[data-computers-list]', fallback: '[data-remote-computers]' },
    { id: 'computers-notify', page: 'remote', label: 'Notifications from a computer', detail: 'Show all of a paired computer’s notifications, only for yours, only when it needs you, or none. Which sessions show is a filter on its chip in the sidebar.', keywords: 'notifications notify bell mute silence alerts computer machine needs you finished only mine shared others filter', target: '[data-computers-list]', fallback: '[data-remote-computers]' },

    // Backup
    { id: 'backup-export', page: 'backup', label: 'Export settings', detail: 'Choose what to include and save it to a file.', keywords: 'backup save move another computer', target: '[data-backup-export]' },
    { id: 'memory-shared', page: 'memory', label: 'Use your personal memory in Codex and Copilot', detail: 'One switch per tool; each device writes its own, with its own paths.', keywords: 'personal memory codex copilot agents.md instructions shared every tool', target: '[data-memory-shared]' },
    { id: 'sync-setup', page: 'sync', label: 'Set up sync', detail: 'Keep your setup the same on every device, through a private Git repo.', keywords: 'device sync devices computers git repo settings skills memory share laptop', target: '[data-sync-setup], [data-sync-now]' },
    { id: 'sync-what', page: 'sync', label: 'What to sync', detail: 'Claude Code, Codex, Copilot, memory and Seshboard, each on or off.', keywords: 'device sync choose skills memory profiles', target: '[data-sync-open-what], [data-sync-setup]' },
    { id: 'backup-sync', page: 'backup', label: 'Automatic backups', detail: 'Back up your setup to a private Git repo after every change, with sync. One device is enough.', keywords: 'backup automatic sync git repo history restore', target: '[data-backup-sync]' },
    { id: 'backup-import', page: 'backup', label: 'Import settings', detail: 'See what a file would change before anything happens. Your current settings are backed up first.', keywords: 'restore backup', target: '[data-backup-import]' },

    // Diagnostics
    { id: 'diagnostics-mod-logs', page: 'diagnostics', label: 'Mod logs', detail: 'What mods wrote to their log in running sessions.', keywords: 'mods plugins log ui_log debug', target: '[data-diagnostics-card="Mod logs"]' },
    { id: 'diagnostics-engine', page: 'diagnostics', label: 'Engine', detail: 'Status, round trip and engine version.', keywords: 'ping health', target: '[data-diagnostics-card="Engine"]' },
    { id: 'diagnostics-claude', page: 'diagnostics', label: 'Claude Code', detail: 'Binary, config folder and shell environment.', keywords: 'path version env', target: '[data-diagnostics-card="Claude Code"]' },
    { id: 'diagnostics-log', page: 'diagnostics', label: 'Engine log', detail: 'What the engine did recently.', keywords: 'logs errors debug', target: '[data-diagnostics-card="Engine log"]' },

    // About
    { id: 'version', page: 'about', label: 'Seshboard', detail: 'The version you run, its release notes and the changelog.', keywords: 'version release notes changelog', target: '[data-app-version]' },
    { id: 'check-updates', page: 'about', label: 'Check for Updates', detail: 'See if there is a newer Seshboard.', keywords: 'update upgrade new version', target: '[data-check-updates]' },
    { id: 'auto-update', page: 'about', label: 'Check for updates automatically', detail: 'Shortly after Seshboard opens, then every few hours. Nothing downloads until you choose to.', keywords: 'update', target: '[data-auto-update]' },
    { id: 'update-channel', page: 'about', label: 'Channel', detail: 'Stable: published releases. Beta: beta versions to test what comes next, and the published releases.', keywords: 'update beta stable nightly pre-release testing', target: '[data-update-channel]' },
    { id: 'claude-updates', page: 'about', label: 'Claude Code', detail: 'The Claude Code you have, and updating it.', keywords: 'cli version update install', target: '[data-claude-updates]', fallback: '[data-about]' },
    {
      id: 'claude-auto-update',
      page: 'about',
      label: 'Check for Claude Code updates automatically',
      detail: 'Shortly after Seshboard opens, then every few hours. Nothing is installed until you choose Update.',
      keywords: 'cli update',
      target: '[data-claude-update-auto]',
      fallback: '[data-about]',
    },
  ];
}
