import { needsYouLabel, waitingCount } from '@seshboard/protocol/client';
import { SmallFace, useJobLine } from './threadParts.tsx';
import { useDetailed } from './DetailedChatContext.ts';

/** The session that did something last, of those that work now. */
function useWorkingJob() {
  const { jobs } = useDetailed();
  return [...jobs.values()].filter((job) => job.state === 'running').sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))[0];
}

/** Above the message box while it or one of its sessions works, or something needs you: who does what, and how much waits for your answer. */
export function WorkingLine({ working }: { working: boolean }) {
  const chat = useDetailed();
  const job = useWorkingJob();
  const line = useJobLine(job, chat);
  const waiting = waitingCount(chat.waiting);
  if (!working && !job && !waiting) return null;
  const does = line ? line.charAt(0).toLowerCase() + line.slice(1) : 'working';
  return (
    <div className="flex h-6 min-w-0 items-center gap-1.5 text-ui text-muted" data-working-line={job && !working ? 'session' : working ? 'companion' : 'idle'}>
      <SmallFace state={job || working ? 'working' : 'question'} />
      {(working || job) && (
        <span className="min-w-0 truncate" role="status" data-working-words>
          {working && `${chat.companion.name} is working…`}
          {job && (
            <>
              {working && ' · '}
              <button type="button" className="font-medium text-text hover:underline" onClick={() => chat.openJobThread(job.id)} data-working-job={job.id}>
                {job.title}
              </button>{' '}
              is {does}
            </>
          )}
        </span>
      )}
      {waiting > 0 && (
        <button type="button" onClick={() => chat.openWaiting()} className="ml-auto shrink-0 rounded-md px-1.5 font-semibold text-warn hover:bg-border/45" data-working-waiting={waiting}>
          {needsYouLabel(waiting)}
        </button>
      )}
    </div>
  );
}
