import { Check, CircleSlash } from 'lucide-react';
import { blockedInfo, blockedState, type BlockedNotice } from '@seshboard/protocol/remote-client';

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Seshboard stopped the agent: what the computer's own card says, without its switch. A phone can't change the
 * computer's settings or open its panels over the channel, so it says what to do there. It folds to a line once a later
 * call went through.
 */
export function BlockedCard({ notice }: { notice: BlockedNotice }) {
  const info = blockedInfo(notice);
  const { state, at } = blockedState(notice, null);
  if (state !== 'open') {
    return (
      <p className="flex min-w-0 items-center gap-2 text-ui text-muted" data-remote-blocked={notice.code} data-blocked-state={state}>
        {state === 'fixed' ? <Check className="size-3.5 shrink-0 text-ok" aria-hidden /> : <CircleSlash className="size-3.5 shrink-0 text-faint" aria-hidden />}
        <span className="min-w-0 truncate">
          {state === 'fixed' ? info.fixed : info.past}
          {at !== null && ` · ${clock(at)}`}
        </span>
      </p>
    );
  }
  return (
    <section aria-label={info.title} className="rounded-xl border border-border bg-card px-3.5 py-3 text-ui" data-remote-blocked={notice.code} data-blocked-state={state}>
      <p className="flex items-center gap-2 font-semibold">
        <CircleSlash className="size-4 shrink-0 text-caution" aria-hidden />
        {info.title}
      </p>
      <p className="mt-0.5 text-meta break-words text-muted">Stopped: {notice.wanted}</p>
      <p className="mt-1.5 text-muted">{info.needs.kind === 'there' ? `On ${notice.about?.computer}, ${info.where}.` : `Do this on the computer: ${info.where}.`}</p>
    </section>
  );
}
