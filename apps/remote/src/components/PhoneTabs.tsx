import { useRef, type KeyboardEvent } from 'react';
import { COMPANION_TABS, needsYouLabel, phoneCardLine, waitingCount, waitingRows, type CompanionTab } from '@seshboard/protocol/remote-client';
import { BoxFace } from './CompanionParts.tsx';
import { useDetailedChat } from './usePhoneDetailed.ts';

/** Shorter than on the computer, so the three fit a phone. */
const LABEL: Record<CompanionTab, string> = { messages: 'Messages', waiting: 'Waiting', overview: 'Overview' };

/** What a companion's chat shows, under its header: its messages, what waits on you, and how everything stands. */
export function PhoneTabs() {
  const { tab, setTab, waiting } = useDetailedChat();
  const list = useRef<HTMLDivElement>(null);
  // How many rows it has, in the attention colour while one of them needs your answer.
  const count = waitingRows(waiting);
  const needs = waitingCount(waiting);
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = COMPANION_TABS[(COMPANION_TABS.indexOf(tab) + step + COMPANION_TABS.length) % COMPANION_TABS.length]!;
    setTab(next);
    list.current?.querySelector<HTMLElement>(`[data-remote-companion-tab="${next}"]`)?.focus();
  };
  return (
    <div className="border-b border-border px-3 pb-2 sm:px-6">
      <div ref={list} role="tablist" aria-label="Views" onKeyDown={onKeyDown} className="mx-auto flex w-full max-w-3xl rounded-lg bg-text/6 p-0.5" data-remote-companion-tabs={tab}>
        {COMPANION_TABS.map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            tabIndex={tab === value ? 0 : -1}
            aria-label={value === 'waiting' ? ['Waiting on you', count > 0 && count, needs > 0 && needsYouLabel(needs)].filter(Boolean).join(', ') : undefined}
            onClick={() => setTab(value)}
            className={`flex min-h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md text-ui pointer-fine:min-h-7 ${tab === value ? 'bg-card font-semibold text-text shadow-sm' : 'text-muted'}`}
            data-remote-companion-tab={value}
          >
            {LABEL[value]}
            {value === 'waiting' && count > 0 && (
              <span className={`tabular-nums ${needs > 0 ? 'font-semibold text-warn' : 'font-normal text-muted'}`} data-remote-waiting-count={count} data-remote-waiting-needs={needs}>
                {count}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Above the message box while one of its sessions works, or something needs you: who does what, and how much waits for your answer. */
export function PhoneWorkingLine({ working }: { /** The companion itself, in a thread. */ working: boolean }) {
  const chat = useDetailedChat();
  const job = [...chat.jobs.values()].filter((one) => one.state === 'running').sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))[0];
  const waiting = waitingCount(chat.waiting);
  if (!working && !job && !waiting) return null;
  const line = job?.status === 'working' ? phoneCardLine(job, null) : null;
  const button = '-my-1 min-h-9 rounded-lg active:bg-selected pointer-fine:min-h-6';
  return (
    <div className="px-4 pt-2 sm:px-6">
      <div className="mx-auto flex w-full max-w-3xl min-w-0 items-center gap-1.5 text-ui text-muted" data-remote-working-line={working ? 'companion' : job ? 'session' : 'idle'}>
        <BoxFace companion={chat.companion} state={job || working ? 'working' : 'question'} size={16} />
        {working && chat.chat.live !== null ? (
          <button type="button" onClick={() => chat.openThread(chat.chat.live!)} className={`${button} min-w-0 truncate text-left`}>
            {chat.companion.name} is working in a thread
          </button>
        ) : (
          job && (
            // A long title gives way first, so what it does stays readable.
            <button type="button" onClick={() => chat.openJobThread(job.id)} className={`${button} flex min-w-0 items-center gap-1 text-left`} data-remote-working-job={job.id}>
              <span className="min-w-12 truncate font-medium text-text">{job.title}</span>
              <span className="max-w-[60%] shrink-0 truncate">is {line ? line.charAt(0).toLowerCase() + line.slice(1) : 'working'}</span>
            </button>
          )
        )}
        {waiting > 0 && (
          <button type="button" onClick={() => chat.openWaiting()} className={`${button} ml-auto shrink-0 px-1.5 font-semibold text-warn`} data-remote-working-waiting={waiting}>
            {needsYouLabel(waiting)}
          </button>
        )}
      </div>
    </div>
  );
}
