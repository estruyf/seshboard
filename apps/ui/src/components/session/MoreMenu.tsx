import { Blocks, Bot, Check, Code, Coffee, Copy, Ellipsis, Link2, Minimize2, NotebookPen, Pencil, Play, ScrollText, Square, Stethoscope } from 'lucide-react';
import { claudeOnlyLine, PROVIDER_SHORT_NAMES, type OptionalProvider, type ProviderFeature } from '@seshboard/protocol/client';
import { useRef, useState } from 'react';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { usePaletteBus } from '../../state/paletteBus.ts';
import { toast } from '../../state/toastStore.ts';
import { useMultipleProfiles, useProfile } from '../../state/profilesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { startAfter } from '../../state/startAfterStore.ts';
import { openTerminal } from '../../state/terminalsStore.ts';
import type { ActionsMenu } from '../actions/useActionsMenu.tsx';
import { Menu, useMenu, type MenuEntry } from '../Menu.tsx';
import { AppIcon } from '../AppIcon.tsx';
import { ClaudeIcon } from '../providers/ClaudeIcon.tsx';
import { PROVIDER_ICONS } from '../providers/ProviderMark.tsx';
import { useOpenInEntries } from '../OpenInButton.tsx';
import { ProfileDot } from '../profiles/ProfileBadge.tsx';
import { sessionMemoryEntries, useSessionMemories } from '../memory/sessionMemories.tsx';
import { RenameSessionDialog } from '../RenameSessionDialog.tsx';
import { openNoteEditor } from '../../state/noteEditorStore.ts';
import { usePipelines } from '../../state/pipelinesStore.ts';
import { runPipelineSubmenu } from '../pipelines/pipelineMenu.tsx';
import { Button } from '../ui/Button.tsx';
import { keepAwakeUntilDoneDetail } from '../general/keepAwake.ts';

const MENU_WIDTH = 260;

export interface ProviderMenu {
  id: OptionalProvider;
  supports: readonly ProviderFeature[];
  /** Null while it can't compact (not running here). */
  onCompact: (() => void) | null;
  onTools: (() => void) | null;
  /** The last reply's text; null when there is none. */
  lastReply: string | null;
  /** Null while Seshboard runs it: it can't run in two places. */
  onOpenCli: (() => void) | null;
  onArchive: () => void;
  /** Rename… (its provider renames it too); null leaves it out. */
  onRename?: (() => void) | null;
  /** The Agents panel, with how many its subagents are and how many still run; null leaves it out. */
  onAgents?: (() => void) | null;
  agents?: { total: number; running: number };
  /** Note…, as in a Claude Code session's menu: it is Seshboard's own, so every provider's session has it. */
  note?: MenuEntry;
  /** Start after this one…, Link with a session… and Keep awake until done: the engine does them for any session. */
  shared?: readonly MenuEntry[];
}

/**
 * The ⋯ menu of another provider's session: Open in (the editors, terminals and Finder, with its CLI in the terminal
 * panel where Claude Code's sits), then Compact, Tools, Copy the last reply, Rename (when it can), Note, its Agents, Start after, Link and Keep awake, and Done.
 * Without a folder to open, its CLI stays in the list as Open in its CLI.
 */
export function providerEntries(provider: ProviderMenu, openIn: readonly MenuEntry[] = []): MenuEntry[] {
  const short = PROVIDER_SHORT_NAMES[provider.id];
  const line = claudeOnlyLine(provider.supports);
  const CliIcon = PROVIDER_ICONS[provider.id];
  const cli: MenuEntry = {
    label: openIn.length ? `${short} CLI` : `Open in ${short} CLI`,
    icon: <CliIcon size={13} />,
    hint: 'Terminal',
    disabled: !provider.onOpenCli,
    onSelect: () => provider.onOpenCli?.(),
    data: { 'data-open-provider-cli': provider.id, ...(provider.onOpenCli ? {} : { 'data-tooltip': `Stop it here first: ${short} can't run it in two places` }) },
  };
  // As in a Claude Code session: its CLI with the apps under Open in, before Copy path.
  const copyPath = openIn.findIndex((e) => typeof e === 'object' && 'data' in e && e.data?.['data-copy-path']);
  const top = openIn.length ? [...openIn.slice(0, copyPath < 0 ? openIn.length : copyPath), cli, ...(copyPath < 0 ? [] : openIn.slice(copyPath)), 'separator' as const] : [];
  return [
    ...top,
    { label: 'Compact', icon: <Minimize2 size={13} />, disabled: !provider.onCompact, onSelect: () => provider.onCompact?.(), data: { 'data-provider-compact': true, ...(provider.onCompact ? {} : { 'data-tooltip': `Only while ${short} runs it here` }) } },
    { label: 'Tools', icon: <Blocks size={13} />, disabled: !provider.onTools, onSelect: () => provider.onTools?.(), data: { 'data-provider-tools': true } },
    {
      label: 'Copy the last reply',
      icon: <Copy size={13} />,
      disabled: !provider.lastReply,
      onSelect: () => void (provider.lastReply && navigator.clipboard.writeText(provider.lastReply).then(() => toast('Copied the last reply'), () => {})),
      data: { 'data-copy-last-reply': true },
    },
    ...(provider.onRename ? [{ label: 'Rename…', icon: <Pencil size={13} />, onSelect: provider.onRename, data: { 'data-rename-session': true } } satisfies MenuEntry] : []),
    ...(provider.note ? [provider.note] : []),
    ...(provider.onAgents && provider.agents
      ? [
          {
            label: 'Agents',
            icon: <Bot size={13} />,
            hint: provider.agents.running ? `${provider.agents.running} running` : provider.agents.total ? `${provider.agents.total} finished` : 'None',
            disabled: provider.agents.total === 0,
            onSelect: provider.onAgents,
            data: { 'data-agents-button': true },
          } satisfies MenuEntry,
        ]
      : []),
    ...(provider.shared ?? []),
    ...(openIn.length ? [] : [cli]),
    { label: 'Done', icon: <Check size={13} />, onSelect: provider.onArchive, data: { 'data-archive-session': true } },
    // Plain text, not a disabled item: screen readers don't land on it as an action.
    ...(line ? (['separator', { note: line, tone: 'faint' }] as MenuEntry[]) : []),
  ];
}

/**
 * The session header's "⋯" menu: opening the folder in an editor, terminal or Finder (⌘O opens the
 * default one), opening the session in Claude Code's terminal interface, the project's actions (and "Edit actions…"), the agents Claude
 * started, the Claude profile the session bills to, renaming the session, checking its transcript, keeping the computer awake until it is
 * done, and stopping its Claude Code process.
 * A dot on the button says agents are running. The project actions come from the session view's
 * single `useActionsMenu` (it also feeds the pills above the message box and renders the dialogs).
 */
export function MoreMenu({
  sessionId,
  actions,
  cwd,
  agents,
  onAgents,
  commands,
  onCommands,
  profileId,
  title,
  onStop,
  provider = null,
  readOnly = false,
  extra = [],
}: {
  sessionId: string;
  actions: ActionsMenu;
  cwd: string | null;
  /** How many agents Claude started in this session, and how many of them still run. */
  agents: { total: number; running: number };
  /** Shows the Agents panel (or brings it to the front); null leaves the entry out. */
  onAgents: (() => void) | null;
  /** How many commands Claude ran in the background in this session, and how many of them still run. */
  commands: { total: number; running: number };
  /** Shows the Commands panel (or brings it to the front); null leaves the entry out. */
  onCommands: (() => void) | null;
  profileId: string | null;
  /** The session's title; null while it has no transcript to keep a new one in. */
  title: string | null;
  /** Stops the Claude Code process for this session; null when it isn't running here. */
  onStop: (() => void) | null;
  /**
   * Another provider's session (GitHub Copilot): the menu is only what works for it, and one faint line names Claude
   * Code's actions it doesn't have yet (from `supports`, so the line shrinks as they come).
   */
  provider?: ProviderMenu | null;
  /** Another provider's session Seshboard can't run (no driver): Start after and Link would queue or message on Claude Code, so they stay out. */
  readOnly?: boolean;
  /** Minimal mode: the header's other buttons, first in the menu (Open in new window). */
  extra?: MenuEntry[];
}) {
  const menu = useMenu();
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Start after this one… opens New session on the session's project.
  const projectRoot = useSessions((s) => s.sessions.get(sessionId)?.projectRoot) ?? cwd;
  const { total, running } = agents;
  const pipelines = usePipelines((s) => s.pipelines);
  const [renaming, setRenaming] = useState(false);
  const multipleProfiles = useMultipleProfiles();
  const profile = useProfile(profileId);
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;

  const memories = useSessionMemories(sessionId, !!menu.at);
  const openIn = useOpenInEntries(cwd);
  const vscode = useHosts((s) => s.editors.find((e) => e.id === 'vscode'));
  const hasVSCode = vscode !== undefined;
  const busy = useHosts((s) => {
    const state = s.hosts.get(sessionId)?.state;
    return state === 'starting' || state === 'running' || state === 'needs-you';
  });
  // Keep awake until done: only for a session running here; it turns off by itself once the session is done.
  const awake = useHosts((s) => {
    const host = s.hosts.get(sessionId);
    return !host || host.state === 'closed' || host.state === 'error' ? null : host.keepAwake === true;
  });

  // Shared with another provider's session: the engine does these for any session.
  const note: MenuEntry = {
    label: 'Note…',
    icon: <NotebookPen size={13} />,
    disabled: title === null,
    onSelect: () => openNoteEditor(sessionId),
    data: { 'data-session-note': true },
  };
  const startAfterEntry: MenuEntry = {
    label: 'Start after this one…',
    icon: <Play size={12} />,
    disabled: !projectRoot,
    onSelect: () => projectRoot && startAfter({ id: sessionId, projectRoot, profileId }),
    data: { 'data-start-after': true, 'data-tooltip': 'Queue a prompt that starts by itself once this session finishes' },
  };
  const linkEntry: MenuEntry = {
    label: 'Link with a session…',
    icon: <Link2 size={13} />,
    disabled: !client || title === null,
    onSelect: () => usePaletteBus.getState().showDialog({ kind: 'link-session', sessionId }),
    data: { 'data-link-session': true, 'data-tooltip': "Let this session's agent and another session's message each other and wait for replies" },
  };
  const keepAwakeEntry: MenuEntry = {
    label: 'Keep awake until done',
    icon: <Coffee size={13} />,
    checkbox: true,
    checked: awake === true,
    disabled: !client || awake === null,
    onSelect: () =>
      void client
        ?.call('session.keepAwake', { sessionId, on: !awake })
        .catch((error: Error) => toast(`Couldn't change Keep awake: ${error.message}`)),
    data: { 'data-keep-awake-session': true, 'data-tooltip': awake === null ? 'Only while the session runs in Seshboard' : keepAwakeUntilDoneDetail() },
  };

  // Claude Code's own terminal interface on this session, in the terminal panel: with the editors under "Open in", before Copy path.
  const claudeTui: MenuEntry = {
    label: openIn.entries.length ? 'Claude Code' : 'Open in Claude Code',
    icon: <ClaudeIcon size={13} />,
    hint: 'Terminal',
    disabled: !client || !cwd,
    onSelect: () => void (client && cwd && openTerminal(client, sessionId, cwd, 'claude')),
    data: { 'data-open-claude-tui': true, 'data-tooltip': "This session in Claude Code's terminal interface, in the terminal panel (mods, status line and every CLI feature)" },
  };
  const copyPath = openIn.entries.findIndex((e) => typeof e === 'object' && 'data' in e && e.data?.['data-copy-path']);
  const entries: MenuEntry[] = [...openIn.entries];
  entries.splice(copyPath < 0 ? entries.length : copyPath, 0, claudeTui);
  // Hands the conversation to Claude Code's VS Code extension: it stops here, then opens there.
  if (hasVSCode) {
    entries.splice(entries.indexOf(claudeTui) + 1, 0, {
      label: 'Continue in VS Code',
      icon: vscode ? <AppIcon editor={vscode} size={15} /> : <Code size={13} />,
      disabled: !client || !cwd || title === null || busy,
      onSelect: () =>
        void client
          ?.call('session.continueInEditor', { sessionId, editorId: 'vscode' })
          .catch((error: Error) => toast(`Couldn't continue in VS Code: ${error.message}`)),
      data: {
        'data-continue-in-vscode': true,
        'data-tooltip': busy ? 'Wait for Claude to finish first' : "Stop the session here and open it in Claude Code's VS Code extension, in this folder's window",
      },
    });
  }
  entries.push('separator');
  entries.push(...actions.entries);
  if (actions.entries.length) entries.push('separator');
  entries.push(...sessionMemoryEntries(memories));
  // Like the profile badges elsewhere: only worth showing with more than one profile.
  if (multipleProfiles && profile) {
    entries.push({
      label: `Profile: ${profile.name}`,
      icon: <ProfileDot color={profile.color} />,
      hint: 'Switch…',
      onSelect: () => useSessions.getState().openSettings('profiles'),
      data: { 'data-profile-item': profile.id, 'data-tooltip': `Claude profile: ${profile.name}${profile.account?.email ? ` (${profile.account.email})` : ''}. Profiles are in Settings.` },
    });
  }
  entries.push(
    {
      label: 'Rename…',
      icon: <Pencil size={13} />,
      disabled: title === null,
      onSelect: () => setRenaming(true),
      data: { 'data-rename-session': true },
    },
    note,
    ...(onAgents
      ? [
          {
            label: 'Agents',
            icon: <Bot size={13} />,
            hint: running ? `${running} running` : total ? `${total} finished` : 'None',
            disabled: total === 0,
            onSelect: onAgents,
            data: { 'data-agents-button': true },
          },
        ]
      : []),
    ...(onCommands
      ? [
          {
            label: 'Commands',
            icon: <ScrollText size={13} />,
            hint: commands.running ? `${commands.running} running` : commands.total ? `${commands.total} finished` : 'None',
            disabled: commands.total === 0,
            onSelect: onCommands,
            data: { 'data-commands-button': true },
          },
        ]
      : []),
    // A pipeline with this session as the parent (#179).
    runPipelineSubmenu(pipelines, { id: sessionId, projectRoot }),
    ...(readOnly ? [] : [startAfterEntry, linkEntry]),
    keepAwakeEntry,
    {
      label: 'Check transcript…',
      icon: <Stethoscope size={13} />,
      disabled: !client,
      onSelect: () => usePaletteBus.getState().showDialog({ kind: 'transcript-diagnosis', sessionId, title }),
      data: { 'data-check-transcript': true, 'data-tooltip': 'Why the conversation shows the way it does: the transcript files, compactions and any error reading them' },
    },
    {
      label: 'Stop session',
      icon: <Square size={12} />,
      danger: true,
      disabled: onStop === null,
      onSelect: () => onStop?.(),
      data: { 'data-stop-session': true, 'data-tooltip': 'Stop the Claude Code process for this session. The conversation is kept; sending a message resumes it.' },
    },
  );

  const listed = provider ? providerEntries({ ...provider, onRename: provider.supports.includes('rename') && title !== null ? () => setRenaming(true) : null, onAgents, agents, note, shared: [startAfterEntry, linkEntry, keepAwakeEntry] }, openIn.entries) : entries;
  const shownEntries: MenuEntry[] = extra.length ? [...extra, 'separator', ...listed] : listed;
  const label = provider ? 'More: open in, compact, tools, copy, note, start after, link, keep awake, done' : `More: open in, project actions, agents${running ? ` (${running} running)` : ''}, stop session`;
  const error = actions.error ?? openIn.error;
  return (
    <div className="no-drag relative flex shrink-0 items-center" data-actions-bar>
      {/* A failed action run: on the button's tooltip, and said out loud. */}
      {actions.error && (
        <span role="alert" className="sr-only">
          {actions.error}
        </span>
      )}
      {openIn.status}
      <Button
        ref={buttonRef}
        variant="quiet"
        iconOnly
        icon={<Ellipsis size={15} aria-hidden />}
        selected={menu.at !== null}
        data-more-menu
        // The project actions used to have their own ▾ button; the hook stays for tests.
        data-actions-menu
        onClick={() => {
          const rect = buttonRef.current?.getBoundingClientRect();
          if (menu.at || !rect) menu.close();
          else menu.openAt(rect.right - MENU_WIDTH, rect.bottom + 4);
        }}
        data-tooltip={provider ? 'More' : error ?? (running ? `More · ${running === 1 ? '1 agent' : `${running} agents`} running` : 'More: open in, project actions, agents, stop session')}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={menu.at !== null}
        className={`relative ${!menu.at && error ? 'text-error!' : ''}`}
      >
        {running > 0 && <span className="absolute top-0.5 right-0.5 size-1.5 animate-pulse rounded-full bg-accent-ink" aria-hidden />}
      </Button>
      {menu.at && <Menu x={menu.at.x} y={menu.at.y} width={MENU_WIDTH} entries={shownEntries} onClose={menu.close} label="More" anchor={buttonRef} />}
      {renaming && title !== null && <RenameSessionDialog sessionId={sessionId} title={title} onClose={() => setRenaming(false)} />}
    </div>
  );
}
