import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowUpRight, ChevronRight, Search } from 'lucide-react';
import { jobStateWord, type NamedCompanion } from '@seshboard/protocol/client';
import { agoText, basename, shortAge } from '../../lib/format.ts';
import { startedByLine, threadLine } from '../../state/companionView.ts';
import { openInCompanionView, showCompanionChat } from '../../state/companionViewActions.ts';
import { linksOf } from '../../state/orchestrator.ts';
import { useOrchestrators } from '../../state/orchestratorStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { CHIP_DOT } from './companionReplyState.ts';
import { useAvatarState, useStatusOf } from './useCompanionFace.ts';

/*
 * The main area's headers in a companion's view (#424, boards 11 and 12): everything with it, a job's thread, and the
 * way back to its chat from one of its sessions. The panel has its face and name, so these never repeat them.
 */

/** "Everything with Nova", what picking a job does, and Find. No second face or name: the panel has them. */
export function CompanionEverythingHeader({ companion, onFind }: { companion: NamedCompanion; onFind(): void }) {
  return (
    <>
      <div className="min-w-24 flex-1" data-companion-chat-header={companion.name}>
        <h1 className="truncate text-body leading-snug font-semibold">Everything with {companion.name}</h1>
        <p className="truncate text-meta text-muted" data-companion-chat-line>
          Pick a job on the left to see only its messages
        </p>
      </div>
      <FindButton onFind={onFind} />
    </>
  );
}

/** Re-renders the age once a minute. */
function useMinute(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * A job's thread (board 12): back to everything, the job's project and title, its state, age and project, and Open the
 * session. Its messages below are only the ones about it.
 */
export function CompanionThreadHeader({ companion, job, onFind }: { companion: NamedCompanion; job: string; onFind(): void }) {
  const now = useMinute();
  const started = companion.started.find((s) => s.sessionId === job) ?? null;
  const row = useRows((s) => s.byId.get(job) ?? null);
  const statusOf = useStatusOf();
  const asking = useHosts((s) => [...s.permissions.values()].find((p) => p.sessionId === job)?.toolName ?? null);
  const root = started?.projectRoot ?? row?.projectRoot ?? '';
  const project = useProjects((s) => (root ? s.projects.get(root) : undefined));
  const status = statusOf(job);
  const title = row?.summary ? row.title : (started?.title ?? 'A session');
  const at = row?.updatedAt ?? started?.startedAt ?? now;
  const word = jobStateWord(status, status === 'needs-you' ? (asking === 'AskUserQuestion' ? 'Question' : asking ? 'Approval' : null) : null);
  const line = threadLine(word, status === 'running' || status === 'background', { short: shortAge(at, now), ago: agoText(at, now) }, root ? (project?.name ?? basename(root)) : null);
  return (
    <>
      <Button variant="quiet" iconOnly icon={<ArrowLeft size={15} aria-hidden />} aria-label={`Back to everything with ${companion.name}`} data-tooltip="Back to everything" onClick={showCompanionChat} className="no-drag shrink-0" data-companion-thread-back />
      {root && (
        <span className="flex shrink-0 @max-[400px]:hidden">
          <ProjectIcon project={project} root={root} size={22} />
        </span>
      )}
      <div className="min-w-24 flex-1" data-companion-thread-header={job}>
        <h1 className="truncate text-body leading-snug font-semibold" data-companion-thread-title>
          {title}
        </h1>
        <p className="flex min-w-0 items-center gap-1.5 text-meta text-muted" data-companion-thread-line>
          <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${CHIP_DOT[status ?? 'none']}`} />
          <span className="truncate tabular-nums">{line}</span>
        </p>
      </div>
      <FindButton onFind={onFind} />
      <Button size="sm" onClick={() => openInCompanionView(job)} className="no-drag shrink-0 @max-[560px]:hidden" data-companion-thread-open={job}>
        Open the session
        <ArrowUpRight size={13} aria-hidden />
      </Button>
    </>
  );
}

function FindButton({ onFind }: { onFind(): void }) {
  return <Button variant="quiet" iconOnly icon={<Search size={15} aria-hidden />} aria-label="Find in the chat" shortcut="find" onClick={onFind} className="no-drag shrink-0" data-companion-find />;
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
