import { useId, type ReactNode } from 'react';
import { CircleHelp, GitPullRequest } from 'lucide-react';
import { startOfDay, type CanvasChangeCall } from '@seshboard/protocol/client';
import { shortAge } from '../../lib/format.ts';
import { openWebLink } from '../../state/browserActions.ts';
import { Button } from '../ui/Button.tsx';
import { Pill } from '../ui/Pill.tsx';
import { PR_TONE } from '../companions/companionReplyState.ts';
import { useDetailed } from './DetailedChatContext.ts';
import { laneVars, SessionRow } from './threadParts.tsx';

/** Its canvas, as Overview shows it: what it is, its last changes (the newest first), and how to show it. */
export interface CanvasOverview {
  icon: ReactNode;
  name: string;
  changes: readonly { call: CanvasChangeCall; at: number | null }[];
  /** Why it can't be shown here (an older Seshboard on its computer). */
  note?: string | null;
  /** Null where it can't be shown. */
  onOpen: (() => void) | null;
  onShow: ((call: CanvasChangeCall) => void) | null;
}

function Card({ title, count, wide = false, action, name, children }: { title: string; count?: number; wide?: boolean; action?: ReactNode; name: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`min-w-0 rounded-xl border border-border bg-card px-4 py-3 ${wide ? '@min-[600px]:col-span-2' : ''}`} data-overview-card={name}>
      <div className="mb-1.5 flex h-6 items-center gap-1.5">
        <h3 id={id} className="min-w-0 flex-1 truncate text-ui font-semibold">
          {title} {count !== undefined && <span className="font-normal text-muted tabular-nums">{count}</span>}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

const Nothing = ({ children }: { children: ReactNode }) => <p className="text-ui text-muted">{children}</p>;

/** How everything stands (board 24): what waits, what runs, its pull requests, its canvas and what was done today. */
export function OverviewTab({ hidden, canvas }: { hidden: boolean; canvas: CanvasOverview | null }) {
  const chat = useDetailed();
  if (hidden) return null;
  const jobs = [...chat.jobs.values()];
  const today = startOfDay(chat.now);
  const rank = { 'needs-you': 0, running: 1, review: 2, 'follow-up': 3, done: 4 } as const;
  const alive = jobs.filter((job) => job.state !== 'done').sort((a, b) => rank[a.state] - rank[b.state] || b.at - a.at);
  const queued = [...chat.model.asks.queued.keys()];
  const prs = jobs.flatMap((job) => (job.pr ? [{ job, pr: job.pr }] : [])).sort((a, b) => Number(b.pr.state === 'open') - Number(a.pr.state === 'open') || b.job.at - a.job.at);
  const done = jobs.filter((job) => job.state === 'done' && job.at >= today).sort((a, b) => b.at - a.at);
  const choicesOf = (id: string) => [...chat.model.asked.values()].flat().find((one) => one.open?.id === id)?.choices ?? [];
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto px-6 py-4 @max-[560px]:px-3" {...chat.links} data-overview>
      <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] content-start gap-3 @min-[600px]:grid-cols-2">
        <Card title="Waiting on you" count={chat.waiting.call.length} wide name="waiting">
          {chat.waiting.call.length ? (
            <ul className="grid min-w-0">
              {chat.waiting.call.map((item) => {
                const choices = item.kind === 'question' ? choicesOf(item.id) : [];
                return (
                  <li key={item.key}>
                    <button type="button" onClick={() => chat.openWaiting(item.key)} className="-mx-2 flex w-[calc(100%+1rem)] min-w-0 items-start gap-2 rounded-lg px-2 py-1 text-left text-ui hover:bg-border/45" data-overview-waiting={item.key}>
                      <CircleHelp size={14} aria-hidden className="mt-0.5 shrink-0 text-warn" />
                      <span className="grid min-w-0 flex-1">
                        <span className="truncate font-semibold">{item.title}</span>
                        <span className="truncate text-muted">{choices.length ? choices.join(' / ') : item.want}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Nothing>Nothing waits on you.</Nothing>
          )}
        </Card>
        <Card title="Sessions" count={alive.length + queued.length} name="sessions">
          {alive.length + queued.length > 0 ? (
            <ul className="grid min-w-0 gap-0.5">
              {[...alive.map((job) => job.id), ...queued].map((job) => (
                <SessionRow key={job} job={job} onOpen={(event) => (event.altKey ? chat.openJobThread(job) : chat.openSession(job))} tooltip="Open the session (⌥-click for its thread)" />
              ))}
            </ul>
          ) : (
            <Nothing>No sessions at work.</Nothing>
          )}
        </Card>
        <Card title="Pull requests" count={prs.length} name="pull-requests">
          {prs.length ? (
            <ul className="grid min-w-0">
              {prs.map(({ job, pr }) => (
                <li key={`${job.id}:${pr.number}`} className="flex h-8 min-w-0 items-center gap-2 border-l-2 border-[var(--lane)] pl-2.5" style={laneVars(job.lane)} data-lane={job.lane} data-overview-pr={pr.number}>
                  <button type="button" onClick={() => openWebLink(pr.url, chat.chat)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-ui hover:underline" data-tooltip="Open on GitHub">
                    <GitPullRequest size={13} aria-hidden className="shrink-0 text-muted" />
                    <span className="shrink-0 font-medium tabular-nums">#{pr.number}</span>
                    <span className="truncate">{job.title}</span>
                  </button>
                  <Pill tone={PR_TONE[pr.state]}>{pr.state}</Pill>
                </li>
              ))}
            </ul>
          ) : (
            <Nothing>None from its sessions.</Nothing>
          )}
        </Card>
        {canvas && (
          <Card
            title="Its canvas"
            wide
            name="canvas"
            action={
              canvas.onOpen && (
                <Button size="sm" onClick={canvas.onOpen} data-tooltip="Show it beside the chat" data-overview-canvas-open>
                  Open
                </Button>
              )
            }
          >
            <p className="flex min-w-0 items-center gap-2 text-ui">
              {canvas.icon}
              <span className="truncate font-medium">{canvas.name}</span>
              <span className="shrink-0 text-muted" data-overview-canvas-changed>
                {canvas.changes[0] ? `Last changed by ${chat.companion.name}${canvas.changes[0].at !== null ? ` · ${shortAge(canvas.changes[0].at, chat.now)}` : ''}` : 'Not changed in this chat yet'}
              </span>
            </p>
            {canvas.note && <p className="mt-1 text-ui text-muted" data-overview-canvas-note>{canvas.note}</p>}
            {canvas.changes.length > 0 && (
              <ul className="mt-1 grid min-w-0">
                {canvas.changes.slice(0, 3).map(({ call, at }) => (
                  <li key={call.callId} className="flex h-8 min-w-0 items-center gap-2 text-ui" data-overview-canvas-change={call.callId}>
                    <span className="min-w-0 flex-1 truncate">{call.change.title}</span>
                    {at !== null && <span className="shrink-0 text-meta text-faint tabular-nums">{shortAge(at, chat.now)}</span>}
                    {canvas.onShow && call.change.show && (
                      <Button size="sm" variant="quiet" onClick={() => canvas.onShow!(call)}>
                        Show
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        <Card title="Done today" count={done.length} wide name="done">
          {done.length ? (
            <p className="text-ui leading-relaxed text-muted">
              {done.map((job, i) => (
                <span key={job.id}>
                  {i > 0 && ' · '}
                  <button type="button" onClick={(event) => (event.altKey ? chat.openJobThread(job.id) : chat.openSession(job.id))} className="text-left hover:text-text hover:underline" data-overview-done={job.id}>
                    {job.title}
                  </button>
                </span>
              ))}
            </p>
          ) : (
            <Nothing>Nothing yet.</Nothing>
          )}
        </Card>
      </div>
    </div>
  );
}
