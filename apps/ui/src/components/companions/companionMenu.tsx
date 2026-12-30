import type { ReactNode } from 'react';
import type { NamedCompanion } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { editCompanion, pinCompanion, unpinCompanion, useCompanions } from '../../state/companionsStore.ts';
import { useSimpleChat } from '../../state/simpleChatStore.ts';
import { toast } from '../../state/toastStore.ts';
import { Menu, useMenu } from '../Menu.tsx';
import { useOpenIn } from '../OpenInButton.tsx';
import { useActivityMenu } from './useActivityMenu.tsx';

/** Actions shared by the header and its menu. */
export function useCompanionActions(companion: NamedCompanion) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const openIn = useOpenIn();
  return {
    pause: () => void client?.call('companions.setPaused', { id: companion.id, paused: !companion.paused }).catch((e: Error) => toast(`Could not ${companion.paused ? 'resume' : 'pause'} ${companion.name}: ${e.message}`)),
    notes: () => void openIn(companion.folder).catch((e: Error) => toast(`Could not open the notes: ${e.message}`)),
    settings: () => editCompanion(companion.id),
  };
}

/** The companion's ⋯ menu, with its activity and settings. */
export function useCompanionMenu(companion: NamedCompanion, actions: ReturnType<typeof useCompanionActions>): { openBelow(el: HTMLElement): void; node: ReactNode } {
  const menu = useMenu();
  const activity = useActivityMenu(companion, !!menu.at);
  const detailed = useSimpleChat((s) => companion.sessionId !== null && s.detailed.has(companion.sessionId));
  const chat = companion.sessionId;
  const node = menu.at && (
    <Menu
      x={menu.at.x}
      y={menu.at.y}
      width={280}
      label={companion.name}
      onClose={menu.close}
      entries={[
        ...activity,
        // Simple chat: Detailed for this visit, without changing its Chat style.
        ...(chat && companion.chatStyle === 'simple' ? [{ label: 'Show details', detail: 'Tools, jobs and details, until you leave this chat', checkbox: true, checked: detailed, onSelect: () => useSimpleChat.getState().setDetailed(chat, !detailed), data: { 'data-companion-menu-details': true } }] : []),
        { label: companion.paused ? 'Resume' : 'Pause', detail: companion.paused ? undefined : 'It starts no sessions until you resume it', onSelect: actions.pause, data: { 'data-companion-menu-pause': companion.paused ? 'resume' : 'pause' } },
        { label: 'Notes', onSelect: actions.notes, data: { 'data-companion-menu-notes': true } },
        { label: 'Use as an app on your phone…', onSelect: () => useCompanions.getState().setPhoneApp(companion.id), data: { 'data-companion-menu-phone-app': true } },
        { label: 'Settings', onSelect: actions.settings, data: { 'data-companion-menu-settings': true } },
        companion.pinnedToRail ? { label: 'Unpin from rail', onSelect: () => unpinCompanion(companion.id) } : { label: 'Pin to rail', onSelect: () => pinCompanion(companion.id) },
      ]}
    />
  );
  return {
    openBelow: (el) => {
      const rect = el.getBoundingClientRect();
      menu.openAt(rect.left, rect.bottom + 4);
    },
    node,
  };
}
