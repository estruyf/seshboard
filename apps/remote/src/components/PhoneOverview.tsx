import { useContext, useId, type ReactNode } from 'react';
import { ChevronRight, CircleHelp, PanelsTopLeft } from 'lucide-react';
import { canvasChangesOf, overviewLists } from '../lib/companionWork.ts';
import { age } from '../lib/groups.ts';
import { PhoneCanvasesContext } from './PhoneCanvases.tsx';
import { PrChip, SessionRow } from './PhoneSessions.tsx';
import { Button } from './ui.tsx';
import { useDetailedChat } from './usePhoneDetailed.ts';

function Card({ title, count, name, children }: { title: string; count?: number; name: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-xl border border-border bg-card px-3.5 py-3" data-remote-overview-card={name}>
      <h2 id={id} className="mb-1.5 text-ui font-semibold">
        {title} {count !== undefined && <span className="font-normal text-muted tabular-nums">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

const Nothing = ({ children }: { children: ReactNode }) => <p className="text-ui text-muted">{children}</p>;

/** How everything stands (board 24), as stacked cards: what waits, what runs, its pull requests, its canvas and what was done today. */
export function PhoneOverview({ changes, computer }: { changes: ReturnType<typeof canvasChangesOf>; computer: string }) {
  const canvases = useContext(PhoneCanvasesContext);
  const chat = useDetailedChat();
  const { alive, prs, done } = overviewLists([...chat.jobs.values()], chat.now);
  const sessions = [...alive.map((job) => job.id), ...chat.chat.asks.queued.keys()];
  const choicesOf = (id: string) => [...chat.chat.asked.values()].flat().find((one) => one.open?.id === id)?.choices ?? [];
  const canvas = chat.companion.canvasName;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 sm:px-6" data-remote-overview>
      <div className="safe-bottom mx-auto flex w-full max-w-3xl flex-col gap-3">
        <Card title="Waiting on you" count={chat.waiting.call.length} name="waiting">
          {chat.waiting.call.length ? (
            <ul className="flex flex-col">
              {chat.waiting.call.map((item) => {
                const choices = item.kind === 'question' ? choicesOf(item.id) : [];
                return (
                  <li key={item.key}>
                    <button type="button" onClick={() => chat.openWaiting(item.key)} className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left active:bg-selected pointer-fine:hover:bg-border/45" data-remote-overview-waiting={item.key}>
                      <CircleHelp className="size-4 shrink-0 text-warn" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-ui font-semibold">{item.title}</span>
                        <span className="block truncate text-meta text-muted">{choices.length ? choices.join(' / ') : item.want}</span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Nothing>Nothing waits on you.</Nothing>
          )}
        </Card>
        <Card title="Sessions" count={sessions.length} name="sessions">
          {sessions.length ? (
            <ul className="flex flex-col gap-1">
              {sessions.map((job) => (
                <SessionRow key={job} job={job} now={chat.now} />
              ))}
            </ul>
          ) : (
            <Nothing>No sessions at work.</Nothing>
          )}
        </Card>
        <Card title="Pull requests" count={prs.length} name="pull-requests">
          {prs.length ? (
            <ul className="flex flex-col">
              {prs.map((job) => (
                <li key={job.id} className="flex min-h-11 min-w-0 items-center gap-2" data-remote-overview-pr={job.pr!.number}>
                  <button type="button" onClick={() => chat.openSession(job.id)} className="flex min-h-11 min-w-0 flex-1 items-center text-left text-ui">
                    <span className="truncate">{job.title}</span>
                  </button>
                  <PrChip pr={job.pr!} />
                </li>
              ))}
            </ul>
          ) : (
            <Nothing>None from its sessions.</Nothing>
          )}
        </Card>
        {canvas && (
          <Card title="Its canvas" name="canvas">
            <p className="flex min-w-0 items-center gap-2 text-ui">
              <PanelsTopLeft className="size-4 shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 flex-1 truncate font-medium">{canvas}</span>
              {canvases?.has(canvas) && (
                <Button size="md" onClick={() => canvases.open(canvas)} data-remote-overview-canvas-open>
                  Open
                </Button>
              )}
            </p>
            {/* It has one, and its Seshboard is from before canvases on other devices. */}
            {!canvases && <p className="text-meta text-muted">{`Update Seshboard on ${computer} to open it here.`}</p>}
            <p className="text-meta text-muted" data-remote-overview-canvas>
              {changes[0] ? `Last changed by ${chat.companion.name}${changes[0].at !== null ? ` · ${age(changes[0].at, chat.now)}` : ''}` : 'Not changed in this chat yet'}
            </p>
            {changes.length > 0 && (
              <ul className="mt-1">
                {changes.slice(0, 3).map(({ call, at }) => (
                  <li key={call.callId} className="flex min-h-8 min-w-0 items-center gap-2 text-ui" data-remote-overview-change={call.callId}>
                    <span className="min-w-0 flex-1 truncate">{call.change.title}</span>
                    {at !== null && <span className="shrink-0 text-meta text-faint tabular-nums">{age(at, chat.now)}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        <Card title="Done today" count={done.length} name="done">
          {done.length ? (
            <ul className="flex flex-col">
              {done.map((job) => (
                <li key={job.id}>
                  <button type="button" onClick={() => (job.listed ? chat.openSession(job.id) : chat.openJobThread(job.id))} className="flex min-h-10 w-full min-w-0 items-center text-left text-ui text-muted active:bg-selected" data-remote-overview-done={job.id}>
                    <span className="truncate">{job.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <Nothing>Nothing yet.</Nothing>
          )}
        </Card>
      </div>
    </div>
  );
}
