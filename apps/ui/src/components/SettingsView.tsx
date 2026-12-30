import { currentPlatform, fileManagerName } from '../lib/platform.ts';
import { useSetup } from '../state/setupStore.ts';
import { X } from 'lucide-react';
import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { PageOutline } from './settingsOutline/PageOutline.tsx';
import { useSettingsOutlineOf } from './settingsOutline/useSettingsOutline.ts';
import type { ConversationView, FileLinkClick, NewSessionMode, ProjectOrder, QuickActionsShow, SidebarStyle, ResumeAtLimit, StartupView, ToolActivity, TurnDetails, WhileWorking } from '@seshboard/protocol/bridge';
import { GLOBAL_MODE_DETAIL, MODE_CHOICES, MODE_LABEL } from '../lib/modes.ts';
import { BROWSER_CONTROL_DETAIL, BROWSER_SCRIPTS_DETAIL, NEW_SESSION_MODES, SUB_SESSION_FOLDS } from '@seshboard/protocol/bridge';
import { BROWSER_DETAIL, SITE_ACTIONS_DETAIL, VISUALS_DETAIL, WEB_PREVIEW_DETAIL } from './general/visualsCopy.ts';
import { PROJECT_TAGS_DETAIL } from './newSession/projectTags.ts';
import { SIDE_PANEL_DETAIL, SIDE_PANEL_HALF_DETAIL } from './transcript/sidePanelCopy.ts';
import { useRightPanel } from '../state/rightPanelStore.ts';
import { ESCAPE_TWICE_DETAIL } from './composer/escapeStop.ts';
import { QUICK_REPLY_DETAIL } from './composer/quickReply.ts';
import { MID_TURN_REPLY_DETAIL } from './transcript/midTurnReply.ts';
import { formatTurnTime } from './transcript/turnFormat.ts';
import { usePreferences } from '../state/preferencesStore.ts';
import { groupLabel } from '../state/sidebarRows.ts';
import { SUB_SESSION_GROUPS_DETAIL, SUB_SESSION_GROUPS_OPEN_DETAIL } from './sidebar/subSessionCopy.ts';
import { MemorySettings } from './memory/MemorySettings.tsx';
import { NewPromptButton, SavedPromptsSettings } from './savedPrompts/SavedPromptsSettings.tsx';
import { NotificationsSettings } from './notifications/NotificationsSettings.tsx';
import { AttentionSettings } from './attention/AttentionSettings.tsx';
import { PipelinesSettings } from './pipelines/editor/PipelinesSettings.tsx';
import { SessionsSettings } from './sessions/SessionsSettings.tsx';
import { useSessions, type SettingsSection } from '../state/sessionsStore.ts';
import { createShown, readCreateFolded, toggleCreate, writeCreateFolded, type CreateFold } from '../state/settingsFold.ts';
import { usePanelView } from '../state/panelSlotStore.ts';
import { listForView, useSidebarList } from '../state/browserViewStore.ts';
import { createPortal } from 'react-dom';
import { BackupSettings } from './backup/BackupSettings.tsx';
import { SyncSettings } from './sync/SyncSettings.tsx';
import { CompanionSettings } from './companion/CompanionSettings.tsx';
import { BrowserExtensionSettings } from './companion/BrowserExtensionSettings.tsx';
import { RemoteSettings } from './remote/RemoteSettings.tsx';
import { ModsSettings } from './mods/ModsSettings.tsx';
import { EngineDiagnostics } from './EngineDiagnostics.tsx';
import { AutoModelSettings } from './session/AutoModelSettings.tsx';
import { CatchUpSettings } from './catchUp/CatchUpSettings.tsx';
import { HighlightSettings } from './highlights/HighlightSettings.tsx';
import { CollectedHighlights } from './highlights/CollectedHighlights.tsx';
import { HelperModelSettings } from './catchUp/HelperModelSettings.tsx';
import { CloneSettings } from './clone/CloneSettings.tsx';
import { FocusSettings } from './focus/FocusSettings.tsx';
import { TriggersSettings } from './triggers/TriggersSettings.tsx';
import { GlobalModelSettings } from './general/GlobalModelSettings.tsx';
import { MenuBarSettings } from './general/MenuBarSettings.tsx';
import { menuBarTitle } from './general/menuBarCopy.ts';
import { QuickStartSettings } from './general/QuickStartSettings.tsx';
import { QUICK_START_TITLE } from './general/quickStartCopy.ts';
import { KeepAwakeSetting } from './general/KeepAwakeSetting.tsx';
import { OpenAtLoginSetting } from './general/OpenAtLoginSetting.tsx';
import { ShellCommandSetting } from './general/ShellCommandSetting.tsx';
import { ProfilesSettings } from './profiles/ProfilesSettings.tsx';
import { ThemeSettings } from './theme/ThemeSettings.tsx';
import { LargeContextSettings, UsageSettings } from './usage/UsageSettings.tsx';
import { AboutSettings, SettingsVersion } from './updates/AboutSettings.tsx';
import { Button } from './ui/Button.tsx';
import { Checkbox } from './ui/Checkbox.tsx';
import { Choice } from './ui/Choice.tsx';
import { Radio, RadioGroup } from './ui/Radio.tsx';
import { SegmentedControl } from './ui/SegmentedControl.tsx';
import { CanvasesSettings } from './canvas/CanvasesSettings.tsx';
import { Select } from './ui/Select.tsx';
import { Toggle } from './ui/Toggle.tsx';
import { clickKeysFor, formatKeys, keysFor, matches } from '../lib/shortcuts.ts';
import { groupByPage, searchSettings, type SettingEntry } from './settingsSearch/searchSettings.ts';
import { jumpToSetting, resultId, SettingsSearchField, SettingsSearchResults } from './settingsSearch/SettingsSearch.tsx';
import { settingsIndex } from './settingsSearch/settingsIndex.ts';
import { openingFocus, searchFieldPlace, settingsSummary } from './settingsSearch/searchPlace.ts';
import { BrowserSearchSettings } from './webPreview/BrowserSearchSettings.tsx';
import { inCreate, navGroups, SETTINGS_GROUP_LABEL, SETTINGS_SECTIONS, settingsPageOrder, settingsPageShown, settingsSectionLabel, type SettingsPage } from './settingsSections.ts';
import { BrowserProfilesSettings } from './webPreview/BrowserProfilesSettings.tsx';
import { SiteActionsSettings } from './webPreview/SiteActionsSettings.tsx';
import { SectionHeader } from './ui/SectionHeader.tsx';
import { ChangedSettings, OwnDefaultsNote, PresetsSettings } from './settingsOverview/OverviewSettings.tsx';
import { WhatWinsSettings } from './general/WhatWinsSettings.tsx';
import { CompanionsSettings, CompanionsPageAction } from './companions/CompanionsSettings.tsx';

/** A session row in miniature, drawn with the live theme tokens. */
function RowPreview({ style }: { style: SidebarStyle }) {
  const icon = (size: number) => <div className="shrink-0 rounded-[4px] bg-accent" style={{ width: size, height: size }} />;
  const line = (width: string, strong = false) => <div className={`h-1.5 rounded-full ${strong ? 'bg-text/70' : 'bg-faint/50'}`} style={{ width }} />;
  const rows = [0, 1, 2];
  return (
    <div className="absolute inset-0 flex flex-col justify-center gap-1.5 bg-sidebar px-3">
      {rows.map((i) =>
        style === 'compact' ? (
          <div key={i} className={`flex items-center gap-1.5 rounded px-1.5 py-1 ${i === 0 ? 'bg-selected' : ''}`}>
            {icon(8)}
            {line('60%', true)}
          </div>
        ) : (
          <div key={i} className={`flex items-center gap-2 rounded px-1.5 py-1 ${i === 0 ? 'bg-selected' : ''} ${i === 2 ? 'hidden' : ''}`}>
            {style === 'large' && icon(20)}
            <div className="grid flex-1 gap-1">
              <div className="flex items-center gap-1">
                {style === 'standard' && icon(6)}
                {line('40%')}
              </div>
              {line('75%', true)}
              {line('30%')}
            </div>
          </div>
        ),
      )}
    </div>
  );
}

/** A conversation in miniature: Claude's messages, with its steps summarised or listed. */
function ActivityPreview({ mode }: { mode: ToolActivity }) {
  const line = (width: string, strong = false) => <div className={`h-1.5 rounded-full ${strong ? 'bg-text/60' : 'bg-faint/50'}`} style={{ width }} />;
  const step = (width: string) => (
    <div className="flex items-center gap-1.5 rounded border border-border px-1.5 py-[3px]">
      <div className="size-1.5 rounded-full bg-ok" />
      {line(width)}
    </div>
  );
  return (
    <div className="absolute inset-0 flex flex-col justify-center gap-1.5 bg-bg px-3">
      {line('70%', true)}
      {mode === 'summary' ? (
        <div className="flex items-center gap-1.5 py-0.5">
          <span className="flex gap-[2px]">
            <span className="size-1 rounded-full bg-accent-ink" />
            <span className="size-1 rounded-full bg-accent-ink/60" />
            <span className="size-1 rounded-full bg-accent-ink/30" />
          </span>
          {line('45%')}
          <span className="text-[8px] leading-none text-faint">›</span>
        </div>
      ) : (
        <>
          {step('50%')}
          {step('35%')}
          {step('42%')}
        </>
      )}
      {line('55%', true)}
    </div>
  );
}

/** A finished turn in miniature: everything open, or folded with some of the reply faded. */
function ConversationViewPreview({ mode }: { mode: ConversationView }) {
  const line = (width: string, tone: string) => <div className={`h-1.5 rounded-full ${tone}`} style={{ width }} />;
  return (
    <div className="absolute inset-0 flex flex-col justify-center gap-1.5 bg-bg px-3">
      {mode === 'skim' ? (
        <>
          {line('45%', 'bg-faint/50')}
          {line('30%', 'bg-ok/70')}
          {line('80%', 'bg-faint/40')}
          {line('65%', 'bg-text/60')}
          {line('50%', 'bg-faint/40')}
        </>
      ) : (
        <>
          {line('60%', 'bg-text/60')}
          {line('45%', 'bg-faint/50')}
          {line('70%', 'bg-text/60')}
          {line('80%', 'bg-text/60')}
          {line('50%', 'bg-text/60')}
        </>
      )}
    </div>
  );
}

/**
 * Every settings page shares one column: it grows with the window up to 56rem (about 830px of
 * content), so two-column forms have room. Long help text stays at a readable line length.
 */
const SETTINGS_WIDTH = 'max-w-4xl';
const SETTINGS_PAGE = 'px-5 sm:px-8 [&_p.text-muted]:max-w-[80ch] [&_p.text-faint]:max-w-[80ch]';
/** Pages with tables or lists that use more than the shared column. */
const WIDE_PAGES: Partial<Record<string, string>> = { sessions: 'max-w-5xl', sync: 'max-w-5xl', pipelines: 'max-w-6xl', companions: 'max-w-5xl' };

function Section({ title, description, action, children }: { title: string; description?: string; action?: ReactNode; children: ReactNode }) {
  const id = useId();
  // minmax(0, 1fr): a long path or command inside wraps or truncates instead of widening the page.
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-3 py-6" aria-labelledby={id}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id={id} className="text-body font-semibold" data-settings-heading={title}>
            {title}
          </h2>
          {description && <p className="mt-0.5 text-ui text-muted">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

const ACTIVITY: Array<{ value: ToolActivity; label: string }> = [
  { value: 'summary', label: 'Summarised' },
  { value: 'steps', label: 'Every step' },
];

const CONVERSATION_VIEWS: Array<{ value: ConversationView; label: string }> = [
  { value: 'skim', label: 'Skim' },
  { value: 'full', label: 'Full' },
];

/** "Under each reply": each choice with what the line looks like, at 14:32 today in the user's own time format. */
const TURN_DETAILS: Array<{ value: TurnDetails; label: string; example: (time: string) => string }> = [
  { value: 'none', label: 'Nothing', example: () => '' },
  { value: 'time', label: 'Time', example: (time) => time },
  { value: 'duration', label: 'Time and duration', example: (time) => `${time} · 2m 14s` },
  { value: 'tokens', label: 'Time, duration and tokens', example: (time) => `${time} · 2m 14s · 18.4k tokens` },
];

function TurnDetailsSetting({ value, onChange }: { value: TurnDetails; onChange(value: TurnDetails): void }) {
  const time = formatTurnTime(new Date().setHours(14, 32, 0, 0));
  return (
    <div className="grid gap-2" data-setting-row data-turn-details-setting>
      <span>
        <span className="block text-ui">Under each reply</span>
        <span className="block text-meta text-muted">Shows next to the actions when you hover a reply.</span>
      </span>
      <RadioGroup label="Under each reply" className="grid gap-2">
        {TURN_DETAILS.map((choice) => (
          <Radio key={choice.value} checked={value === choice.value} onSelect={() => onChange(choice.value)} className="w-full" dataAttrs={{ 'data-turn-details': choice.value }}>
            <span className="flex min-w-0 items-baseline justify-between gap-4">
              <span className="text-ui text-text">{choice.label}</span>
              <span className="truncate text-meta text-faint tabular-nums" aria-hidden>
                {choice.example(time)}
              </span>
            </span>
          </Radio>
        ))}
      </RadioGroup>
    </div>
  );
}

const STYLES: Array<{ value: SidebarStyle; label: string }> = [
  { value: 'large', label: 'Large icons' },
  { value: 'standard', label: 'Standard' },
  { value: 'compact', label: 'Compact' },
];

const STARTUP: Array<{ value: StartupView; label: string; detail: string }> = [
  { value: 'home', label: 'Home', detail: 'Shows what needs you, what is working, and your projects.' },
  { value: 'last', label: 'The last session', detail: 'Opens the session you had open, if the sidebar lists it. Otherwise New session.' },
  { value: 'new', label: 'New session', detail: 'Starts ready for a new prompt.' },
];

/**
 * The global permission mode: one of the modes the menus offer, or the one picked last. Don't ask is left out, as the
 * preference keeps only modes that still ask (`NEW_SESSION_MODES`); a project, a profile or a session can still pick it.
 */
const NEW_SESSION_MODE_OPTIONS: Array<{ value: NewSessionMode; label: string }> = [
  ...MODE_CHOICES.filter((mode): mode is Exclude<NewSessionMode, 'remember'> => (NEW_SESSION_MODES as readonly string[]).includes(mode)).map((mode) => ({ value: mode, label: MODE_LABEL[mode] })),
  { value: 'remember', label: 'Remember last' },
];

const close = () => useSessions.getState().closeSettings();

/**
 * Escape closes Settings, unless it belongs to an open dialog, menu or dropdown, or to a field being
 * edited. The sheet is a region rather than a dialog, so any of those on screen takes the key.
 */
function useEscapeToClose(sheet: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!matches(event, 'settings.close') || event.defaultPrevented) return;
      // Search's results are a listbox too, but part of the page rather than a dropdown over it.
      const overlays = [...document.querySelectorAll('[role=dialog], [role=alertdialog], [role=menu], [role=listbox]')].filter((el) => !el.closest('[data-settings-results]'));
      if (overlays.some((el) => el !== sheet.current)) return;
      // The window's terminal can sit next to Settings: Esc there belongs to the program in it, or restores the panel.
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable=true], [data-terminal-panel]')) return;
      // The session behind keeps its own Escape (deny a permission, stop Claude): this press is ours.
      event.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet]);
}

/** One page of Settings: everything for the section chosen in its sidebar. */
function SectionPage({ section, scrollRef }: { section: SettingsSection; scrollRef: RefObject<HTMLDivElement | null> }) {
  const prefs = usePreferences((s) => s.prefs);
  const update = usePreferences((s) => s.update);
  const panelSizing = useRightPanel((s) => s.sizing);

  switch (section) {
    case 'overview':
      return (
        <>
          <Section title="Changed by you" description="What isn't on its default. Click a setting to go to it.">
            <ChangedSettings />
          </Section>
          <Section title="Presets" description="A few settings at once. You see what changes first, and can undo it.">
            <PresetsSettings />
          </Section>
          <Section title="Projects and profiles">
            <OwnDefaultsNote />
          </Section>
        </>
      );
    case 'theme':
      return (
        <>
          <ThemeSettings />
          <Section title="Sidebar" description="How sessions are listed. Large icons makes each session's project easy to spot.">
            <RadioGroup label="Sidebar style" className="grid grid-cols-3 gap-4">
              {STYLES.map(({ value, label }) => (
                <Choice key={value} value={value} current={prefs.sidebarStyle} label={label} attr="data-sidebar-style" onSelect={(sidebarStyle) => update({ sidebarStyle })}>
                  <RowPreview style={value} />
                </Choice>
              ))}
            </RadioGroup>
            <Toggle
              label="Show sessions from other apps"
              detail="Also list sessions from Terminal, Claude desktop, your editor, GitHub Copilot, OpenAI Codex, Google Antigravity and Mistral Vibe. Off shows only sessions you started or continued in Seshboard."
              checked={prefs.sessionScope === 'all'}
              attr="data-session-scope"
              onChange={(all) => update({ sessionScope: all ? 'all' : 'switchboard' })}
            />
            <Toggle
              label="Quick actions on hover"
              detail="Mark read, Pin and Done appear on a row under the pointer."
              checked={prefs.quickActions}
              attr="data-quick-actions-setting"
              onChange={(quickActions) => update({ quickActions })}
            />
            {prefs.quickActions && (
              <div className="-mt-2 flex items-center justify-between gap-4 pl-4" data-setting-row>
                <span>
                  <span className="block text-ui">Show</span>
                  <span className="block text-meta text-muted">Working sessions show Stop too.</span>
                </span>
                <SegmentedControl<QuickActionsShow>
                  mode="radio"
                  label="Quick actions to show"
                  value={prefs.quickActionsShow}
                  onChange={(quickActionsShow) => update({ quickActionsShow })}
                  segments={[
                    { value: 'archive', label: 'Done only', data: { 'data-quick-actions-show': 'archive' } },
                    { value: 'all', label: 'New · Read · Pin · Done', data: { 'data-quick-actions-show': 'all' } },
                  ]}
                  className="shrink-0"
                />
              </div>
            )}
            <Toggle
              label="Group sub-sessions by state"
              detail={SUB_SESSION_GROUPS_DETAIL}
              checked={prefs.subSessionGroups}
              attr="data-sub-session-groups"
              onChange={(subSessionGroups) => update({ subSessionGroups })}
            />
            {prefs.subSessionGroups && (
              <div className="-mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pl-4" data-setting-row>
                <span>
                  <span className="block text-ui">Groups that start open</span>
                  <span className="block text-meta text-muted">{SUB_SESSION_GROUPS_OPEN_DETAIL}</span>
                </span>
                <span role="group" aria-label="Groups that start open" className="flex shrink-0 gap-4" data-sub-session-groups-open>
                  {SUB_SESSION_FOLDS.map((group) => (
                    <Checkbox
                      key={group}
                      checked={!prefs.subSessionGroupsClosed.includes(group)}
                      onChange={(open) => update({ subSessionGroupsClosed: SUB_SESSION_FOLDS.filter((g) => (g === group ? !open : prefs.subSessionGroupsClosed.includes(g))) })}
                      className="text-ui"
                      dataAttrs={{ 'data-sub-session-group-open': group }}
                    >
                      {groupLabel(group)}
                    </Checkbox>
                  ))}
                </span>
              </div>
            )}
          </Section>
        </>
      );
    case 'sessions':
      return (
        <>
          <Section title="Order">
            <div className="flex items-center justify-between gap-4" data-setting-row>
              <span>
                <span className="block text-ui">Project order</span>
                <span className="block text-meta text-muted">How New session, Home and the command palette list your projects: the ones you used last first, or the order you set in Projects.</span>
              </span>
              <SegmentedControl<ProjectOrder>
                mode="radio"
                label="Project order"
                value={prefs.projectOrder}
                onChange={(projectOrder) => update({ projectOrder })}
                segments={[
                  { value: 'recent', label: 'Recent', data: { 'data-project-order': 'recent' } },
                  { value: 'yours', label: 'Your order', data: { 'data-project-order': 'yours' } },
                ]}
                className="shrink-0"
              />
            </div>
          </Section>
          <Section title="Clone from GitHub" description="Paste a GitHub URL in New session, and Seshboard clones it, adds it as a project and starts the session there. Each computer has its own setting and folder.">
            <CloneSettings />
          </Section>
          <SessionsSettings scrollRef={scrollRef} />
        </>
      );
    case 'newSessions':
      return (
        <>
          <Section title="New sessions">
            <div className="flex items-center justify-between gap-4" data-setting-row>
              <span>
                <span className="block text-ui">Global permission mode</span>
                <span className="block text-meta text-muted">{GLOBAL_MODE_DETAIL}</span>
              </span>
              <Select<NewSessionMode>
                label="Global permission mode"
                value={prefs.newSessionMode}
                onChange={(newSessionMode) => update({ newSessionMode })}
                options={NEW_SESSION_MODE_OPTIONS}
                menuWidth={200}
                className="field h-7 shrink-0 px-2.5 text-ui outline-none"
                dataAttrs={{ 'data-new-session-mode': true }}
              />
            </div>
            <GlobalModelSettings />
            <Toggle
              label="Use Claude in Chrome"
              detail="Sessions get the browser tools of the Claude in Chrome extension, which needs to be installed in Chrome. Applies to sessions you start or resume after you change it."
              checked={prefs.chrome}
              attr="data-chrome-setting"
              onChange={(chrome) => update({ chrome })}
            />
            <Toggle
              label="Visuals in replies"
              detail={VISUALS_DETAIL}
              checked={prefs.agentVisuals}
              attr="data-agent-visuals-setting"
              onChange={(agentVisuals) => update({ agentVisuals })}
            />
            <Toggle
              label="Allow browser previews"
              detail={WEB_PREVIEW_DETAIL}
              checked={prefs.webPreview}
              attr="data-web-preview-setting"
              onChange={(webPreview) => update({ webPreview })}
            />
            <Toggle
              label="Pick a project with @"
              detail={PROJECT_TAGS_DETAIL}
              checked={prefs.projectTags}
              attr="data-project-tags-setting"
              onChange={(projectTags) => update({ projectTags, projectTagsIntro: 'done' })}
            />
          </Section>
          <Section title="What wins" description="What a new session starts on. A project beats its profile, and a profile beats Seshboard. A session can still change it.">
            <WhatWinsSettings />
          </Section>
          <Section title="Auto model" description="The helper model (Claude Haiku by default) reads the first prompt of a new session and picks the model it starts on. Picked once; after that, Auto only suggests.">
            <AutoModelSettings />
          </Section>
        </>
      );
    case 'conversation':
      return (
        <>
          <Section
            title="Conversation"
            description="Summarised shows each run of tool calls as one line, like Claude Code: what Claude is doing, or what it did. Click it to see the steps."
          >
            <RadioGroup label="Tool activity" className="grid grid-cols-3 gap-4">
              {ACTIVITY.map(({ value, label }) => (
                <Choice key={value} value={value} current={prefs.toolActivity} label={label} attr="data-tool-activity" onSelect={(toolActivity) => update({ toolActivity })}>
                  <ActivityPreview mode={value} />
                </Choice>
              ))}
            </RadioGroup>
            <div className="grid gap-2" data-setting-row>
              <span>
                <span className="block text-ui">Conversation view</span>
                <span className="block text-meta text-muted">Skim shows less to read once a turn has finished: Claude's messages between tool calls fold into the summary, and a line above the reply says what changed. Nothing is rewritten. With Every step, messages stay open.</span>
              </span>
              <RadioGroup label="Conversation view" className="grid grid-cols-3 gap-4">
                {CONVERSATION_VIEWS.map(({ value, label }) => (
                  <Choice key={value} value={value} current={prefs.conversationView} label={label} attr="data-conversation-view" onSelect={(conversationView) => update({ conversationView })}>
                    <ConversationViewPreview mode={value} />
                  </Choice>
                ))}
              </RadioGroup>
            </div>
            <Toggle
              label="Let the agent mark its key sentences"
              detail="In Skim, the agent ends a long reply with a hidden line that names its key sentences, and the rest fade. It costs a few tokens per turn, and applies to sessions started or resumed from now on. In Full, the agent isn't asked for it. In a terminal, the line shows as a comment."
              checked={prefs.skimMarks}
              attr="data-skim-marks-setting"
              onChange={(skimMarks) => update({ skimMarks })}
            />
            <Toggle
              label="Show thinking"
              detail="The agent's thinking shows open in the conversation, in faint italics, instead of folded into the activity line. Skim keeps it folded once a turn has finished. For Claude Code it asks for the thinking text of sessions started or resumed from now on, but it doesn't turn thinking on: a session that doesn't think has none to show. Other agents show the thinking they send."
              checked={prefs.showThinking}
              attr="data-show-thinking-setting"
              onChange={(showThinking) => update({ showThinking })}
            />
            <Toggle
              label="Show prompt outline"
              detail="A thin rail beside the conversation with a mark for each of your prompts. Click a mark to go back to it."
              checked={prefs.promptOutline}
              attr="data-prompt-outline-setting"
              onChange={(promptOutline) => update({ promptOutline })}
            />
            <TurnDetailsSetting value={prefs.turnDetails} onChange={(turnDetails) => update({ turnDetails })} />
          </Section>
          <Section title="Highlights in replies" description="Teach agents a few blocks to make important things stand out. Seshboard draws them, and can act on some.">
            <HighlightSettings />
          </Section>
          <Section title="Collected this week" description="Blocks that collect into a list, such as Deleted, from the last 7 days. Restore shows only where git can bring a file back.">
            <div data-collected-section>
              <CollectedHighlights />
            </div>
          </Section>
          <Section title="Split view">
            <Toggle
              label="Fade inactive panes"
              detail="With sessions side by side, the panes you aren't working in are faded until you point at one. Off, they look the same as the active pane, which keeps its line along the top."
              checked={prefs.fadeInactivePanes}
              attr="data-fade-panes-setting"
              onChange={(fadeInactivePanes) => update({ fadeInactivePanes })}
            />
          </Section>
          <Section title="Side panel">
            <Toggle
              label="Open the side panel in new sessions"
              detail={SIDE_PANEL_DETAIL}
              checked={prefs.sidePanelOnNewSession}
              attr="data-side-panel-on-new-setting"
              onChange={(sidePanelOnNewSession) => update({ sidePanelOnNewSession })}
            />
            {/* The same choice as the rail's menu: kept per computer (localStorage), not with the preferences. */}
            <Toggle
              label="Panels at half width"
              detail={SIDE_PANEL_HALF_DETAIL}
              checked={panelSizing === 'half'}
              attr="data-side-panel-half-setting"
              onChange={(half) => useRightPanel.getState().setSizing(half ? 'half' : 'side')}
            />
          </Section>
          <Section title="File links">
            <div className="flex items-center justify-between gap-4" data-setting-row>
              <span>
                <span className="block text-ui">Clicking a file link</span>
                <span className="block text-meta text-muted">
                  What a click does on a file in Claude’s replies. Markdown, HTML and code files open in Seshboard, other files in {fileManagerName()}. {formatKeys(clickKeysFor('transcript.file-link-other'))} opens the editor, and right-click lists every way.
                </span>
              </span>
              <Select<FileLinkClick>
                label="What clicking a file link does"
                value={prefs.fileLinkClick}
                onChange={(fileLinkClick) => update({ fileLinkClick })}
                options={[
                  { value: 'switchboard', label: 'Open in Seshboard' },
                  { value: 'file-manager', label: `Show in ${fileManagerName()}` },
                  { value: 'editor', label: 'Open in editor' },
                ]}
                menuWidth={200}
                className="field h-7 shrink-0 px-2.5 text-ui outline-none"
                dataAttrs={{ 'data-file-link-click': true }}
              />
            </div>
          </Section>
          <Section title="While Claude is working">
            <div className="flex items-center justify-between gap-4" data-setting-row>
              <span>
                <span className="block text-ui">Enter</span>
                <span className="block text-meta text-muted">
                  Queue holds your message in Up next until Claude finishes the turn. Steer gives it to Claude now, and Claude reads it at its next step. {formatKeys(keysFor('composer.send-now'))} always stops Claude and sends at once.
                </span>
              </span>
              <SegmentedControl<WhileWorking>
                mode="radio"
                label="What Enter does while Claude is working"
                value={prefs.whileWorking}
                onChange={(whileWorking) => update({ whileWorking })}
                segments={[
                  { value: 'queue', label: 'Queue', data: { 'data-while-working': 'queue' } },
                  { value: 'steer', label: 'Steer', data: { 'data-while-working': 'steer' } },
                ]}
                className="shrink-0"
              />
            </div>
            <Toggle
              label="Answer while working"
              detail={MID_TURN_REPLY_DETAIL}
              checked={prefs.midTurnReplies}
              attr="data-mid-turn-replies-setting"
              onChange={(midTurnReplies) => update({ midTurnReplies })}
            />
            <Toggle
              label="Press Esc twice to stop"
              detail={ESCAPE_TWICE_DETAIL}
              checked={prefs.escapeTwiceToStop}
              attr="data-escape-twice-setting"
              onChange={(escapeTwiceToStop) => update({ escapeTwiceToStop })}
            />
            <Toggle
              label="Suggested replies"
              detail={QUICK_REPLY_DETAIL}
              checked={prefs.quickReplies}
              attr="data-quick-replies-setting"
              onChange={(quickReplies) => update({ quickReplies })}
            />
          </Section>
          <Section title="Usage limits">
            <div className="flex items-center justify-between gap-4" data-setting-row>
              <span>
                <span className="block text-ui">Resume after a usage limit resets</span>
                <span className="block text-meta text-muted">Ask each time offers Resume when it resets on a session a usage limit stopped. Always resumes it by itself, shortly after the limit resets. A monthly allowance or quota (Copilot’s premium requests, Vibe’s allowance) or a spend limit never resumes by itself.</span>
              </span>
              <SegmentedControl<ResumeAtLimit>
                mode="radio"
                label="Resume after a usage limit resets"
                value={prefs.resumeAtLimit}
                onChange={(resumeAtLimit) => update({ resumeAtLimit })}
                segments={[
                  { value: 'ask', label: 'Ask each time', data: { 'data-resume-at-limit': 'ask' } },
                  { value: 'always', label: 'Always', data: { 'data-resume-at-limit': 'always' } },
                ]}
                className="shrink-0"
              />
            </div>
          </Section>
          <Section title="Catch-up">
            <CatchUpSettings />
          </Section>
          <Section title="Helper model" description="Claude Haiku writes the small helper answers by default. Pick a model from another profile to use it instead.">
            <HelperModelSettings />
          </Section>
        </>
      );
    case 'notifications':
      return (
        <>
          <Section title="Attention" description="How Seshboard tells you a session is waiting. Agents can wait. You choose when to look.">
            <AttentionSettings />
          </Section>
          <Section title="Notifications and sounds" description="The switches over every banner and sound, the sound for each moment, reminders and Do not disturb. Nothing for the session you are looking at.">
            <NotificationsSettings />
          </Section>
          <Section title="Focus">
            <FocusSettings />
          </Section>
        </>
      );
    case 'profiles':
      return (
        <Section
          title="Profiles"
          description="Use more than one account, for example a personal Claude plan and a work one, or GitHub Copilot. Each profile is a config folder of Claude Code, GitHub Copilot, OpenAI Codex, Google Antigravity or Mistral Vibe with its own login. Link a project to a profile from its menu or the Projects view: its new sessions run with that profile; other projects use the default. Each profile can have defaults for new sessions, which a project's own settings override."
        >
          <ProfilesSettings />
        </Section>
      );
    case 'companions':
      return (
        <Section title="Companions" description="Agents you name, each with one chat that stays. A companion starts sessions in its projects for you, follows them and keeps notes across jobs. Each start asks you on a card unless its rules say otherwise." action={<CompanionsPageAction />}>
          <CompanionsSettings />
        </Section>
      );
    case 'prompts':
      return (
        <Section title="Saved prompts" description="Prompts with blanks you fill in when you use them. Type / in any message box." action={<NewPromptButton />}>
          <SavedPromptsSettings />
        </Section>
      );
    case 'pipelines':
      return <PipelinesSettings />;
    case 'triggers':
      return (
        <Section title="Triggers" description="Start a session when something happens on GitHub. These apply to every project's triggers; each trigger and each project also has its own switch.">
          <TriggersSettings />
        </Section>
      );
    case 'usage':
      return (
        <>
          <Section title="Usage" description="How much of your plan's 5-hour and weekly limits you have used, shown under the message box, in New session and on Home.">
            <UsageSettings />
          </Section>
          <Section
            title="Large context"
            description="Anthropic keeps a conversation's context in its prompt cache for up to an hour after the last message. Once that cache expires, the next message reads the whole context again, which costs far more than reading it from the cache."
          >
            <LargeContextSettings />
          </Section>
        </>
      );
    case 'memory':
      return (
        <Section
          title="Memory"
          description="What Claude Code remembers about you and your projects. Personal memory sits in a folder you choose (iCloud, Dropbox, git) and loads in every project; nothing is locked into Seshboard."
        >
          <MemorySettings />
        </Section>
      );
    case 'general':
      return (
        <>
          <Section title="On startup" description="Whether Seshboard opens at login, and what it shows when it opens.">
            <OpenAtLoginSetting />
            <RadioGroup label="On startup" className="grid gap-2.5">
              {STARTUP.map(({ value, label, detail }) => (
                <Radio key={value} checked={prefs.startupView === value} onSelect={() => update({ startupView: value })} dataAttrs={{ 'data-startup-view': value }}>
                  <span className="block text-ui text-text">{label}</span>
                  <span className="block text-ui text-muted">{detail}</span>
                </Radio>
              ))}
            </RadioGroup>
          </Section>
          <Section title="Sleep">
            <KeepAwakeSetting />
          </Section>
          <Section title="First launch setup">
            <div className="flex items-center justify-between gap-4" data-setting-row data-setup-again-row>
              <span>
                <span className="block text-ui">Run setup again</span>
                <span className="block text-meta text-muted">Your agents, your sessions, the look and notifications, with what you have now filled in.</span>
              </span>
              <Button className="shrink-0" onClick={() => useSetup.getState().start(false)} data-setup-again>
                Run setup again
              </Button>
            </div>
          </Section>
          <Section title={menuBarTitle()}>
            <MenuBarSettings />
          </Section>
          <Section title={QUICK_START_TITLE}>
            <QuickStartSettings />
          </Section>
          <Section title="Terminal">
            <ShellCommandSetting />
          </Section>
          {/* The rest of the browser's settings are on its own page, Settings › Browser, shown while it is on. */}
          <Section title="Browser">
            <Toggle
              label="Allow browser"
              detail={BROWSER_DETAIL}
              checked={prefs.browserEnabled}
              attr="data-browser-setting"
              onChange={(browserEnabled) => update({ browserEnabled, browserIntro: 'done' })}
            />
          </Section>
          <Section title="Quitting">
            <Toggle
              label="Ask before quitting"
              detail={`${formatKeys(keysFor('quit'))} shows a prompt first; pressing ${formatKeys(keysFor('quit'))} again quits.`}
              checked={prefs.confirmQuit}
              attr="data-confirm-quit"
              onChange={(confirmQuit) => update({ confirmQuit })}
            />
          </Section>
        </>
      );
    case 'extensions':
      return (
        <>
          <Section
            title="VS Code"
            description="The Seshboard extension for VS Code (also Cursor and Windsurf) sends what you're looking at in the editor to a session, as chips above the message box. Nothing goes to Claude until you send."
          >
            <CompanionSettings />
          </Section>
          <Section
            title="Browser extension"
            description="The Seshboard extension for Chrome, Edge, Brave and Firefox sends what you select on a page to a session, or starts one in the page's project, as chips above the message box. Nothing goes to Claude until you send."
          >
            <BrowserExtensionSettings />
          </Section>
        </>
      );
    case 'remote':
      // Its own header: the switch sits on the title's row.
      return <RemoteSettings />;
    case 'sync':
      // Its own header: Sync now sits on the title's row.
      return (
        <>
          <SyncSettings />
          <Section
            title="Backup"
            description="Move your setup to another Mac, restore it after a reset, or share your actions: preferences, projects with their icons, and project actions. Your sessions stay in ~/.claude."
          >
            <BackupSettings />
          </Section>
        </>
      );
    case 'mods':
      return (
        <Section title="Mods" description="Plugins that add UI to your sessions. Claude Code loads them from your enabled plugins. Seshboard only draws what they return.">
          <ModsSettings />
        </Section>
      );
    case 'canvases':
      return (
        <Section title="Canvases" description="Web apps that show next to your sessions, or on their own from the activity bar. A canvas is code: it runs only after you trust it.">
          <CanvasesSettings />
        </Section>
      );
    case 'diagnostics':
      return (
        <Section title="Diagnostics" description="The engine behind Seshboard, the Claude Code it runs, and its recent log.">
          <EngineDiagnostics />
        </Section>
      );
    case 'browser':
      return (
        <>
          <Section title="Agents">
            <Toggle
              label="Allow Seshboard to control the browser"
              detail={BROWSER_CONTROL_DETAIL}
              checked={prefs.browserControl}
              attr="data-browser-control-setting"
              onChange={(browserControl) => update({ browserControl })}
            />
            <Toggle
              label="Allow scripts in pages"
              detail={BROWSER_SCRIPTS_DETAIL}
              checked={prefs.browserControl && prefs.browserScripts}
              disabled={!prefs.browserControl}
              attr="data-browser-scripts-setting"
              onChange={(browserScripts) => update({ browserScripts })}
            />
          </Section>
          <Section title="Search">
            <BrowserSearchSettings />
          </Section>
          <Section title="Browser profiles" description="Each profile keeps its own logins, site data and cache, so you can use one site with several accounts side by side. Its tabs show its colour.">
            <BrowserProfilesSettings />
          </Section>
          <Section title="Site actions" description={SITE_ACTIONS_DETAIL}>
            <SiteActionsSettings />
          </Section>
        </>
      );
    case 'about':
      return (
        <Section title="About">
          <AboutSettings />
        </Section>
      );
  }
}

/** Settings' search, as the list and the page share it: the query, what it found and the result the keyboard is on. */
interface SearchState {
  query: string;
  setQuery(query: string): void;
  /** Results per page, for the counts in the list; empty while there is no query. */
  counts: Map<SettingsSection, number>;
  /** The menu's small field; null while the Overview shows the big one. */
  field: ReactNode;
}

/**
 * Settings' sections under the search field: in the panel beside the nav rail while it shows Settings (`inPanel`), else
 * on the left of the Settings sheet.
 */
export function SettingsNav({ search, inPanel = false, focusRowUntil = 0 }: { search: SearchState; inPanel?: boolean; focusRowUntil?: number }) {
  const section = useSessions((s) => s.settingsSection);
  const navRef = useRef<HTMLElement>(null);
  // As Settings opens on a page, the keyboard starts on its row. The menu can mount twice then (on the sheet, then in
  // the panel once the panel has its slot), so each mount takes it until `focusRowUntil`, unless Settings has it.
  useEffect(() => {
    if (performance.now() > focusRowUntil) return;
    const active = document.activeElement;
    if (active && active !== document.body && (document.querySelector('[data-settings]')?.contains(active) || navRef.current?.contains(active))) return;
    navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
  }, [focusRowUntil]);
  const openSettings = useSessions((s) => s.openSettings);
  const searching = search.query.trim() !== '';
  // Create is open until you fold it. Folded, it still shows when you open one of its pages from anywhere (the palette,
  // a link), until the menu closes; only its header changes what is stored.
  const [fold, setFold] = useState<CreateFold>(() => ({ folded: readCreateFolded(), revealed: inCreate(section) }));
  useEffect(() => {
    if (inCreate(section)) setFold((f) => ({ ...f, revealed: true }));
  }, [section]);
  const create = createShown(fold);
  const onToggleCreate = () => {
    const next = toggleCreate(fold);
    writeCreateFolded(next.folded);
    setFold(next);
  };
  const row = ({ id, label, icon: Icon }: SettingsPage) => {
    // While searching, no page is the one on screen: each says how many results it has.
    const current = !searching && section === id;
    const count = search.counts.get(id) ?? 0;
    return (
      <Fragment key={id}>
      <button
        type="button"
        onClick={() => {
          search.setQuery('');
          openSettings(id);
        }}
        aria-current={current ? 'page' : undefined}
        data-settings-section={id}
        className={`flex h-8 shrink-0 items-center gap-2.5 rounded-md px-2.5 text-left text-ui ${current ? 'bg-selected font-semibold text-text' : 'text-muted hover:bg-border/45 hover:text-text'} ${searching && count === 0 ? 'opacity-50' : ''}`}
      >
        <Icon size={15} aria-hidden className={`shrink-0 ${current ? 'text-accent-ink' : ''}`} />
        <span className="truncate">{label}</span>
        {searching && count > 0 && (
          <span className="ml-auto text-meta text-faint tabular-nums" data-settings-section-count>
            {count}
            <span className="sr-only"> found</span>
          </span>
        )}
      </button>
      {/* The open page's sections, under its row: where you are on it, and a click away from the others. */}
      {current && <PageOutline page={id} pageLabel={label} />}
      </Fragment>
    );
  };
  const browser = usePreferences((s) => s.prefs.browserEnabled);
  const groups = navGroups(SETTINGS_SECTIONS.filter((page) => settingsPageShown(page.id, { browser })));
  const bottom = groups.find((g) => g.group === 'bottom');
  return (
    <nav
      ref={navRef}
      aria-label="Settings sections"
      onKeyDown={moveBetweenPages}
      className={inPanel ? 'flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2' : 'flex w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border p-2 pt-3'}
      data-settings-nav={inPanel ? 'panel' : 'sheet'}
    >
      {/* In the panel, its header as the other lists': the name, at the panel header's height. */}
      <h2 id="settings-title" className={inPanel ? 'flex h-10 shrink-0 items-center px-1.5 text-ui font-semibold text-text' : 'px-2.5 pt-2 pb-3 text-title font-semibold'}>
        Settings
      </h2>
      {search.field}
      {groups
        .filter((g) => g.group !== 'bottom')
        .map(({ group, pages }) => {
          // Search looks in every page, so a search shows Create's too.
          const folds = group === 'create' && !searching;
          const open = !folds || create;
          return (
            <div key={group} role="group" {...(group === 'top' ? { 'aria-label': SETTINGS_GROUP_LABEL.top } : { 'aria-labelledby': `settings-group-${group}` })} className={`flex shrink-0 flex-col gap-0.5 ${group === 'top' ? '' : 'mt-3'}`} data-settings-group={group}>
              {group !== 'top' && (
                <SectionHeader
                  headingId={`settings-group-${group}`}
                  level={3}
                  className="h-6 shrink-0 px-2.5 pt-1"
                  toggle={folds ? { expanded: create, onToggle: onToggleCreate, tooltip: create ? 'Fold these pages' : 'Prompts, pipelines, triggers and more', data: { 'data-settings-create': true } } : undefined}
                >
                  {SETTINGS_GROUP_LABEL[group]}
                </SectionHeader>
              )}
              {/* Folded rows stay in the page: the keys skip them, and nothing else has to know the group folds. */}
              <div className="flex flex-col gap-0.5" hidden={!open}>
                {pages.map(row)}
              </div>
            </div>
          );
        })}
      {/* The rarely used pages, under a line at the bottom; in a short window they follow Create and the list scrolls. */}
      <div className="mt-auto flex shrink-0 flex-col pt-3">
        {bottom && (
          <div role="group" aria-label={SETTINGS_GROUP_LABEL.bottom} className="flex flex-col gap-0.5 border-t border-border pt-2" data-settings-group="bottom">
            {bottom.pages.map(row)}
          </div>
        )}
        <SettingsVersion />
      </div>
    </nav>
  );
}

/** ↑ ↓ Home and End move between the pages in the menu, in its order; the headers and the folded pages are skipped. */
function moveBetweenPages(event: ReactKeyboardEvent<HTMLElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
  if (!(event.target instanceof HTMLElement) || !event.target.matches('[data-settings-section]')) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-settings-section]')].filter((row) => !row.closest('[hidden]'));
  const at = rows.indexOf(event.target);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : Math.min(Math.max(at + (event.key === 'ArrowDown' ? 1 : -1), 0), rows.length - 1);
  event.preventDefault();
  rows[next]?.focus();
}

/**
 * Settings fills the main area with its page. Its sections are in the panel beside the nav rail while the panel shows
 * Settings, else on the sheet's left.
 */
export function SettingsView() {
  const slot = usePanelView('settings');
  // However Settings closes (its ✕, Escape, the rail, the menu), the panel gives its list back to the view underneath.
  useEffect(
    () => () => {
      const { list, setList } = useSidebarList.getState();
      if (list === 'settings') setList(listForView(useSessions.getState().view));
    },
    [],
  );
  const section = useSessions((s) => s.settingsSection);
  const openSettings = useSessions((s) => s.openSettings);
  const sheet = useRef<HTMLDivElement>(null);
  /** The page's scroll area: long pages (all sessions) virtualise their lists against it. */
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // What had focus before Settings opened (its button, the message box), read before the effect below moves it.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  // Start keyboard focus in Settings (not a trap: the sidebar stays reachable with Tab), and give it back
  // on close. The sheet is a region, not a dialog, so `useModalFocus` doesn't do this; by the time this
  // runs the sheet has left the page and its focus fell to `body`, unless something else took it.
  // On the Overview the keyboard starts in its search field, so you can type at once; on another page, on its row in
  // the menu, which the menu does itself (`focusRowUntil`) because it may mount twice (`openingFocus`).
  const [focusRowUntil] = useState(() => (openingFocus(useSessions.getState().settingsSection) === 'page' ? performance.now() + 1_000 : 0));
  useEffect(() => {
    const root = sheet.current;
    if (!root?.contains(document.activeElement) && openingFocus(useSessions.getState().settingsSection) === 'search') field.current?.focus();
    return () => {
      const active = document.activeElement;
      if (!opener?.isConnected || opener === document.body || root?.contains(opener)) return;
      if (!active || active === document.body || root?.contains(active)) opener.focus({ preventScroll: true });
    };
  }, [opener]);
  useEscapeToClose(sheet);

  // Search: while there is a query, the page shows what it found in every page instead.
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  // Settings › Browser's settings are found only while it is shown.
  const browser = usePreferences((s) => s.prefs.browserEnabled);
  const entries = useMemo(() => settingsIndex().filter((entry) => settingsPageShown(entry.page, { browser })), [browser]);
  // A page that went away meanwhile (Browser, as the browser was turned off) shows General instead.
  const shown = settingsPageShown(section, { browser }) ? section : 'general';
  const found = useMemo(() => searchSettings(query, entries, settingsSectionLabel, currentPlatform()), [query, entries]);
  const groups = useMemo(() => groupByPage(found, settingsPageOrder), [found]);
  /** The results in the order they show, for ↑ ↓. */
  const ordered = useMemo(() => groups.flatMap((group) => group.matches), [groups]);
  const counts = useMemo(() => new Map(groups.map((group) => [group.page, group.matches.length])), [groups]);
  const searching = query.trim() !== '';
  useSettingsOutlineOf(scroller, shown, searching);
  const changeQuery = (next: string) => {
    setQuery(next);
    setActive(0);
  };
  const [jump, setJump] = useState<{ entry: SettingEntry; nonce: number } | null>(null);
  const choose = (entry: SettingEntry) => {
    changeQuery('');
    openSettings(entry.page);
    setJump((j) => ({ entry, nonce: (j?.nonce ?? 0) + 1 }));
  };
  // Once its page is on screen, bring the setting into view, once per choice.
  const jumped = useRef(0);
  useEffect(() => {
    if (!jump || jump.nonce === jumped.current || jump.entry.page !== section || searching) return;
    jumped.current = jump.nonce;
    jumpToSetting(jump.entry);
  }, [jump, section, searching]);
  // The result the keyboard is on stays in view.
  useEffect(() => {
    if (searching) document.getElementById(resultId(listId, active))?.scrollIntoView({ block: 'nearest' });
  }, [active, listId, searching]);
  // ⌘F puts the keyboard in the search field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !matches(event, 'settings.search')) return;
      const overlays = [...document.querySelectorAll('[role=dialog], [role=alertdialog]')];
      if (overlays.some((el) => el !== sheet.current)) return;
      event.preventDefault();
      field.current?.focus();
      field.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const onFieldKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const last = ordered.length - 1;
      setActive((a) => (event.key === 'ArrowDown' ? Math.min(a + 1, last) : Math.max(a - 1, 0)));
    } else if (event.key === 'Enter' && ordered[active]) {
      event.preventDefault();
      choose(ordered[active].entry);
    } else if (event.key === 'Escape') {
      // Escape empties the field first; in an empty field it closes Settings, as it does elsewhere.
      event.preventDefault();
      if (query) changeQuery('');
      else close();
    }
  };
  // One query, one field on screen: big on the Overview, small in the menu on the other pages.
  const place = searchFieldPlace(shown);
  const fieldProps = { query, onQuery: changeQuery, onKeyDown: onFieldKey, inputRef: field, listId, activeIndex: active, count: ordered.length };
  const summary = useMemo(() => settingsSummary(entries), [entries]);
  const search: SearchState = {
    query,
    setQuery: changeQuery,
    counts,
    field: place === 'nav' ? <SettingsSearchField {...fieldProps} /> : null,
  };

  // Settings takes the whole main area (the sidebar keeps its session list next to it). The view it
  // was opened from stays mounted, inert, underneath, so closing returns to it as it was.
  return (
    <div
      ref={sheet}
      role="region"
      aria-labelledby="settings-title"
      className="absolute inset-0 z-30 flex min-h-0 flex-col bg-bg"
      data-settings
    >
      {/* Its sections are in the panel while it shows them (a portal), else on the sheet's left. */}
      {slot && createPortal(<SettingsNav search={search} inPanel focusRowUntil={focusRowUntil} />, slot)}
      <div className="flex min-h-0 flex-1">
        {!slot && <SettingsNav search={search} focusRowUntil={focusRowUntil} />}
        <div className="relative flex min-w-0 flex-1 flex-col">
          {/* The top strip keeps the window draggable, like every other view's header. */}
          {/* Same padding as the session header, so the close button stays put when Settings opens over it. */}
          <div className="drag flex h-13 shrink-0 items-center justify-end px-6">
            <Button variant="quiet" iconOnly icon={<X size={15} aria-hidden />} shortcut="settings.close" onClick={close} data-close-settings aria-label="Close settings" className="no-drag" />
          </div>
          {/* `relative`: what is placed absolutely on a page (an `sr-only` label) belongs to this scroller, not to the frame around it. */}
          <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
            {/* The Overview's search stays over its results while you type, so the keyboard stays in it. */}
            {place === 'overview' && (
              <div className={`mx-auto min-w-0 ${SETTINGS_PAGE} ${SETTINGS_WIDTH}`}>
                <SettingsSearchField {...fieldProps} variant="overview" summary={summary} />
              </div>
            )}
            {searching ? (
              <div className={`mx-auto min-w-0 ${SETTINGS_PAGE} ${SETTINGS_WIDTH}`}>
                <SettingsSearchResults query={query} groups={groups} pages={SETTINGS_SECTIONS} listId={listId} activeIndex={active} onHover={setActive} onChoose={choose} />
              </div>
            ) : (
              <div className={`mx-auto min-w-0 ${SETTINGS_PAGE} ${WIDE_PAGES[shown] ?? SETTINGS_WIDTH}`} data-settings-page={shown}>
                <SectionPage section={shown} scrollRef={scroller} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
