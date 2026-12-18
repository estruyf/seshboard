import { useMemo } from 'react';
import { ChevronRight } from 'lucide-react';
import type { AvatarState, NamedCompanion } from '@seshboard/protocol/client';
import type { AvatarCompanion } from './CompanionAvatarView.tsx';
import { openJobThread } from '../../state/companionNavigation.ts';
import { linksOf } from '../../state/orchestrator.ts';
import { useOrchestrators } from '../../state/orchestratorStore.ts';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { useAvatarState } from './useCompanionFace.ts';

/** The breadcrumb in place of a session's title: Nova's head and name (back to its chat), ›, the title. */
export function CompanionCrumb({ companion, sessionId, title }: { companion: NamedCompanion; sessionId: string; title: string }) {
  const face = useAvatarState(companion);
  return <JobCrumb companion={companion} face={face} chat={companion.sessionId} sessionId={sessionId} title={title} />;
}

/** Both chat and job use the desktop row id, including the computer for a paired session. */
export function JobCrumb({ companion, face, chat, sessionId, title }: { companion: AvatarCompanion; face: AvatarState; chat: string | null; sessionId: string; title: string }) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5" data-companion-crumb>
      <button type="button" disabled={!chat} onClick={() => chat && openJobThread(chat, sessionId)} className="no-drag flex shrink-0 items-center gap-1.5 rounded px-0.5 text-muted hover:text-text" data-companion-crumb-home>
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

/** The end of the session's line: "Started by Nova, reports back" (while it is linked to Nova's chat). */
export function StartedByMeta({ companion, sessionId }: { companion: NamedCompanion; sessionId: string }) {
  const links = useOrchestrators((s) => s.links);
  const reportsBack = useMemo(() => companion.sessionId !== null && linksOf(links, sessionId).some((l) => l.otherId === companion.sessionId), [links, sessionId, companion.sessionId]);
  return (
    <span className="min-w-0 shrink truncate" data-companion-started-by={companion.name}>
      Started by {companion.name}{reportsBack && ', reports back'}
    </span>
  );
}
