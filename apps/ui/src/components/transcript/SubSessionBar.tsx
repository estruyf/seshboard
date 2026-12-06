import { CornerDownRight } from 'lucide-react';
import { startedBy, type NamedCompanion } from '@seshboard/protocol/client';
import { CompanionAvatar } from '../companions/CompanionAvatar.tsx';
import { useAvatarState } from '../companions/useCompanionFace.ts';
import { openCompanion, useCompanions } from '../../state/companionsStore.ts';
import { orchestratorOfWorker } from '../../state/orchestrator.ts';
import { useOrchestrators } from '../../state/orchestratorStore.ts';
import { useRunOfStep } from '../../state/pipelinesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { startedByParent } from '../../state/subSessions.ts';

/**
 * Under the header of a sub-session (one the Claude app or start_session started from another, or a fork): "Started by
 * <parent> · Open", or "Forked from". Pipeline steps and orchestrator workers have their own way back instead. A
 * session a companion started says "Started by Nova", which opens the companion.
 */
export function SubSessionBar({ sessionId }: { sessionId: string }) {
  const companion = useCompanions((s) => startedBy(s.companions, sessionId));
  if (companion) return <CompanionBar companion={companion} />;
  return <ParentBar sessionId={sessionId} />;
}

function CompanionBar({ companion }: { companion: NamedCompanion }) {
  const { id, name } = companion;
  const face = useAvatarState(companion);
  return (
    <div className="flex min-h-8 shrink-0 items-center gap-x-1.5 border-b border-border px-6 py-1 text-meta text-muted" data-started-by-companion={name}>
      <span className="shrink-0">Started by</span>
      {/* Its head, tinted in its colour, before its name. */}
      <CompanionAvatar companion={companion} state={face} size={16} labelled={false} />
      <span className="min-w-0 truncate font-semibold text-text">{name}</span>
      <span aria-hidden>·</span>
      <button type="button" className="shrink-0 text-link hover:underline" onClick={() => void openCompanion(id)} data-started-by-companion-open>
        Open
      </button>
    </div>
  );
}

function ParentBar({ sessionId }: { sessionId: string }) {
  const parentId = useSessions((s) => s.sessions.get(sessionId)?.parentId ?? null);
  const forkedFrom = useSessions((s) => s.sessions.get(sessionId)?.forkedFrom ?? null);
  const parentTitle = useSessions((s) => (parentId ? (s.sessions.get(parentId)?.title ?? null) : null));
  const isStep = useRunOfStep(sessionId) !== null;
  const isWorker = useOrchestrators((s) => orchestratorOfWorker(s.orchestrators, sessionId) !== null);
  const parent = startedByParent(parentId, { isStep, isWorker, forkedFrom, titleOf: () => parentTitle });
  if (!parent) return null;
  return (
    <div className="flex min-h-8 shrink-0 items-center gap-x-1.5 border-b border-border px-6 py-1 text-meta text-muted" data-sub-session-of={parent.id}>
      <CornerDownRight size={12} className="shrink-0 text-pipeline" aria-hidden />
      <span className="shrink-0">{parent.words}</span>
      <span className="min-w-0 truncate font-semibold text-text">{parent.title}</span>
      <span aria-hidden>·</span>
      <button type="button" className="shrink-0 text-link hover:underline" onClick={() => useSessions.getState().select(parent.id)} data-sub-session-open>
        Open
      </button>
    </div>
  );
}
