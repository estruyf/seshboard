import { useMemo } from 'react';
import { ArrowLeft, ChevronRight, MoreHorizontal } from 'lucide-react';
import type { NamedCompanion } from '@seshboard/protocol/client';
import { chatLine, startedByLine } from '../../state/companionView.ts';
import { reachLine } from '../../state/companionPanel.ts';
import { showCompanionChat } from '../../state/companionViewActions.ts';
import { linksOf } from '../../state/orchestrator.ts';
import { useOrchestrators } from '../../state/orchestratorStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { Button } from '../ui/Button.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { useCompanionMenu } from './CompanionPanel.tsx';
import { useAvatarState } from './useCompanionFace.ts';

/*
 * The main area's headers in a companion's view (#424, boards 8 and 9): its chat's slim header, and the way back to it
 * from one of its sessions.
 */

/**
 * The chat's header in the view: its head, "Chat with Nova", its agent, profile and reach, and its ⋯ menu. No session
 * icon and no session actions: the chat is the companion, not a session you manage.
 */
export function CompanionChatHeader({ companion }: { companion: NamedCompanion }) {
  const face = useAvatarState(companion);
  const menu = useCompanionMenu(companion);
  const profile = useProfiles((s) => (companion.profileId ? s.profiles.find((p) => p.id === companion.profileId) : s.profiles.find((p) => p.isDefault))?.name ?? null);
  const several = useProfiles((s) => s.profiles.length > 1);
  return (
    <>
      <span className="flex shrink-0" data-companion-chat-head>
        <CompanionAvatar companion={companion} state={face} size={24} labelled={false} />
      </span>
      <div className="min-w-24 flex-1" data-companion-chat-header={companion.name}>
        <h1 className="truncate text-body leading-snug font-semibold">Chat with {companion.name}</h1>
        <p className="truncate text-meta text-muted" data-companion-chat-line>
          {chatLine(companion.agent, several ? profile : null, reachLine(companion.projects, companion.reach, companion.folders))}
        </p>
      </div>
      <Button variant="quiet" iconOnly icon={<MoreHorizontal size={15} aria-hidden />} aria-label={`${companion.name} options`} data-tooltip="More" onClick={(e) => menu.openBelow(e.currentTarget)} className="no-drag shrink-0" data-companion-chat-menu />
      {menu.node}
    </>
  );
}

/** The back arrow before a session's icon in the view: back to the companion's chat. */
export function CompanionBackButton({ companion }: { companion: NamedCompanion }) {
  return <Button variant="quiet" iconOnly icon={<ArrowLeft size={15} aria-hidden />} aria-label={`Back to the chat with ${companion.name}`} data-tooltip={`Back to ${companion.name}`} onClick={showCompanionChat} className="no-drag shrink-0" data-companion-view-back />;
}

/** The breadcrumb in place of a session's title in the view: Nova's head and name (back to its chat), ›, the title. */
export function CompanionCrumb({ companion, title }: { companion: NamedCompanion; title: string }) {
  const face = useAvatarState(companion);
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5" data-companion-crumb>
      <button type="button" onClick={showCompanionChat} className="no-drag flex shrink-0 items-center gap-1.5 rounded px-0.5 text-muted hover:text-text" data-companion-crumb-home>
        <CompanionAvatar companion={companion} state={face} size={16} labelled={false} />
        <span className="font-semibold">{companion.name}</span>
      </button>
      <ChevronRight size={13} className="shrink-0 text-faint" aria-hidden />
      <span className="truncate" aria-current="page">
        {title}
      </span>
    </nav>
  );
}

/** The end of the session's line in the view: "Started by Nova, reports back" (while it is linked to Nova's chat). */
export function StartedByMeta({ companion, sessionId }: { companion: NamedCompanion; sessionId: string }) {
  const links = useOrchestrators((s) => s.links);
  const reportsBack = useMemo(() => companion.sessionId !== null && linksOf(links, sessionId).some((l) => l.otherId === companion.sessionId), [links, sessionId, companion.sessionId]);
  return (
    <span className="min-w-0 shrink truncate" data-companion-started-by={companion.name}>
      {startedByLine(companion.name, reportsBack)}
    </span>
  );
}
