import { Blocks, Bot, Check, Copy, Minimize2, Pencil } from 'lucide-react';
import { claudeOnlyLine, PROVIDER_SHORT_NAMES, type OptionalProvider, type ProviderFeature } from '@seshboard/protocol/client';
import { toast } from '../../state/toastStore.ts';
import type { MenuEntry } from '../Menu.tsx';
import { PROVIDER_ICONS } from '../providers/ProviderMark.tsx';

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
