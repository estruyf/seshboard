import { AlertTriangle, Clock, Eye, ListTree, MoreHorizontal, Pause, RefreshCw, Tag, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { BUILT_IN_PIPELINES, type Trigger, type TriggerEvent } from '@seshboard/protocol/client';
import { modelLabel } from '../../lib/autoModel.ts';
import { MODE_LABEL } from '../../lib/modes.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { usePipelines } from '../../state/pipelinesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { cardEvents, checkedLine, eventDetail, eventTitle, pausedLine, priorityOf, PRIORITY_NAME, speakEvent, statusPill, triggerCounts, workflowsLine, type EventSessionState } from '../../state/triggers.ts';
import { afterPauseDetail, hoursDetail } from '../../state/triggerSwitches.ts';
import { pauseTriggers, resumeTriggers } from '../../state/triggersActions.ts';
import { openSync, openSyncCopies } from '../../state/triggersCopyStore.ts';
import { copiesOf, copyPausedLine, originOf } from '../../state/triggersDuplicate.ts';
import { checkTriggerNow, openTriggerEditor, startTriggerEvent, useTriggers } from '../../state/triggersStore.ts';
import { toast } from '../../state/toastStore.ts';
import { Menu } from '../Menu.tsx';
import { MissingProfile } from '../sync/MissingProfile.tsx';
import { Button } from '../ui/Button.tsx';
import { Pill } from '../ui/Pill.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { SourceIcon } from './TriggerEditor.tsx';
import { triggerEntries } from './triggerMenu.tsx';
import { TriggerOutcomeLine } from './TriggerOutcomeLine.tsx';
import { useCopyParts } from './useCopyParts.ts';
import { useTriggerSessions } from './useTriggerSessions.ts';
import { openWebLink } from '../../state/browserActions.ts';

/** How many events a card shows before "Show all N events". */
const SHOWN = 3;

const STATE_WORDS: Record<EventSessionState, string> = { working: 'Working', 'needs-you': 'Needs you', finished: 'Finished' };
const STATE_DOT: Record<EventSessionState, string> = { working: 'bg-accent-ink', 'needs-you': 'bg-warn', finished: 'bg-faint' };
const STATE_BOLT: Record<EventSessionState, string> = { working: 'text-accent-ink', 'needs-you': 'text-warn', finished: 'text-ok' };

/**
 * One trigger on its project's Triggers tab: the source's icon, the name and the filter, a status pill ("2 of 3
 * busy"), what its sessions run with and when it last looked, Check now, a pause switch and ⋯. Its events are under
 * it, the last three first. A paused card is dimmed and says why.
 */
export function TriggerCard({ trigger, events, now }: { trigger: Trigger; events: TriggerEvent[]; now: number }) {
  const { stateOf, busy } = useTriggerSessions();
  const models = useHosts((s) => s.models);
  const login = useTriggers((s) => s.repoInfo.get(trigger.projectRoot)?.login ?? null);
  const checking = useTriggers((s) => s.checking.has(trigger.id));
  // A trigger that starts a pipeline (#185) says which, by its name (a built-in hidden from the list still has one).
  const pipelineId = trigger.start.kind === 'pipeline' ? trigger.start.pipelineId : null;
  const pipelineName = usePipelines((s) => (pipelineId ? (s.pipelines.find((p) => p.id === pipelineId)?.name ?? BUILT_IN_PIPELINES.find((p) => p.id === pipelineId)?.name ?? null) : null));
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const sorted = useMemo(() => cardEvents(events), [events]);
  const shown = all ? sorted : sorted.slice(0, SHOWN);
  const counts = triggerCounts(trigger, events, busy);
  const pill = statusPill(trigger, counts);
  const waiting = sorted.filter((e) => e.status === 'waiting');
  const source = trigger.source;
  // A copy that was never resumed says so: nothing it will do has been read yet.
  const paused = copyPausedLine(trigger) ?? pausedLine(trigger);
  const copyParts = useCopyParts(trigger);
  const allTriggers = useTriggers((s) => s.triggers);
  const behindCopies = copiesOf(trigger, allTriggers).behind;
  const origin = originOf(trigger, allTriggers);
  /** Who the issues are assigned to, or whose review the pull requests ask for. */
  const who = source.kind === 'issues' ? source.assignee : source.kind === 'reviews' ? source.reviewer : null;

  const meta = [
    source.kind === 'ci' ? workflowsLine(source.workflows) : trigger.stateLabels.on ? 'State labels on' : null,
    // A pipeline's steps set where and how they run.
    ...(pipelineId
      ? []
      : [trigger.draft.workspace === 'worktree' ? 'New worktree' : 'Project folder', modelLabel(models, trigger.draft.model ?? ''), MODE_LABEL[trigger.draft.permissionMode]]),
    priorityOf(trigger) !== 'normal' ? `${PRIORITY_NAME[priorityOf(trigger)]} priority` : null,
    checkedLine(trigger.lastCheckedAt, now),
  ].filter(Boolean);
  // Its own choice for what came in while it was off; nothing while it follows Triggers settings.
  const afterPause = afterPauseDetail(trigger);
  const hours = hoursDetail(trigger);

  return (
    <article
      className="grid gap-3 rounded-xl border border-border bg-card p-4"
      aria-label={`${trigger.name}${trigger.watchOnly ? ', Watch only' : ''}${paused ? `, ${paused}` : pill ? `, ${pill.text}` : ''}`}
      data-trigger-card={trigger.id}
      data-trigger-paused={trigger.paused || undefined}
      data-trigger-watch-only={trigger.watchOnly || undefined}
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className={trigger.paused ? 'opacity-55' : ''}>
          <SourceIcon kind={source.kind} size={32} />
        </span>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h3 className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-title font-semibold ${trigger.paused ? 'text-muted' : 'text-text'}`}>
            <span className="truncate">{trigger.name}</span>
            {source.kind !== 'ci' && source.label && (
              <Pill icon={<Tag size={11} aria-hidden />} className="font-normal" data-trigger-filter-label>
                {source.label}
              </Pill>
            )}
            {who && source.kind !== 'ci' && source.label && <span className="text-ui font-normal text-muted">{source.kind === 'reviews' ? 'and asks' : 'and assigned to'}</span>}
            {who && (
              <Pill className="font-normal" data-trigger-filter-assignee>
                @{who === '@me' ? (login ?? 'me') : who}
              </Pill>
            )}
            {trigger.watchOnly && (
              <Pill icon={<Eye size={11} aria-hidden />} className="font-medium" data-trigger-watch-only-pill>
                Watch only
              </Pill>
            )}
            {pill && (
              <Pill tone={pill.tone === 'caution' ? 'caution' : 'default'} icon={trigger.paused ? <Pause size={10} aria-hidden /> : undefined} className={`font-medium ${pill.tone === 'working' ? 'bg-accent/15 text-accent-ink' : ''}`} data-trigger-status>
                {pill.text}
              </Pill>
            )}
          </h3>
          <MissingProfile profileId={trigger.draft.profileId} />
          {paused ? (
            <>
              <p className="text-ui text-caution" data-trigger-paused-reason>
                {paused}
              </p>
              {afterPause && (
                <p className="text-meta text-muted" data-trigger-after-pause>
                  {afterPause}
                </p>
              )}
              {hours && (
                <p className="text-meta text-muted" data-trigger-own-hours>
                  {hours}
                </p>
              )}
            </>
          ) : (
            <p className="truncate text-meta text-muted" data-trigger-meta>
              {pipelineId && (
                <span className="text-text/85" data-trigger-pipeline={pipelineId}>
                  <ListTree size={11} className="mr-1 inline-block align-[-1px] text-pipeline" aria-hidden />
                  Runs {pipelineName ?? 'a deleted pipeline'}
                  {trigger.start.kind === 'pipeline' && trigger.start.unattended ? ' without stopping' : ''}
                  {trigger.start.kind === 'pipeline' && trigger.start.autoPush ? ', opens the pull request' : ''}
                  {' · '}
                </span>
              )}
              {meta.join(' · ')}
              {afterPause && <span data-trigger-after-pause>{` · ${afterPause}`}</span>}
              {hours && <span data-trigger-own-hours>{` · ${hours}`}</span>}
            </p>
          )}
          {copyParts.length > 0 && (
            <p className="flex flex-wrap items-center gap-x-1.5 text-meta text-muted" data-trigger-copies>
              {copyParts.map((part, i) => (
                <span key={part.hook} className={part.tone === 'warn' ? 'text-caution' : ''} data-trigger-copy={part.hook}>
                  {i > 0 && '· '}
                  {part.text}
                </span>
              ))}
              {behindCopies.length > 0 && (
                <button type="button" className="text-link hover:underline" onClick={() => openSyncCopies(trigger)} data-trigger-sync-copies>
                  Sync copies
                </button>
              )}
              {origin.state === 'live' && origin.behind && (
                <button type="button" className="text-link hover:underline" onClick={() => openSync(trigger)} data-trigger-sync-from>
                  Sync from…
                </button>
              )}
            </p>
          )}
          {!trigger.paused && trigger.blockedUntil !== null && trigger.blockedUntil > now && (
            <p className="text-meta text-caution">GitHub asked to slow down. The next check is after {new Date(trigger.blockedUntil).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}.</p>
          )}
          {!trigger.paused && trigger.failures > 0 && trigger.lastError && (
            <p className="text-meta text-caution" data-trigger-failing>
              The last {trigger.failures === 1 ? 'check' : `${trigger.failures} checks`} failed: {trigger.lastError}.{trigger.failures < 5 && ' It pauses after 5 in a row, unless gh can’t be reached.'}
            </p>
          )}
          <TriggerOutcomeLine triggerId={trigger.id} events={events} />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {trigger.paused ? (
            <Button size="md" onClick={() => openTriggerEditor({ root: trigger.projectRoot, trigger })} data-trigger-edit>
              Edit…
            </Button>
          ) : (
            <Button
              size="md"
              icon={<RefreshCw size={12} aria-hidden className={checking ? 'animate-spin motion-reduce:animate-none' : ''} />}
              disabled={checking}
              aria-busy={checking || undefined}
              onClick={() => void checkTriggerNow(trigger)}
              data-trigger-check
              data-trigger-checking={checking || undefined}
            >
              {checking ? 'Checking…' : 'Check now'}
            </Button>
          )}
          <Switch
            checked={!trigger.paused}
            label={trigger.paused ? `Resume ${trigger.name}` : `Pause ${trigger.name}`}
            onChange={(on) => void (on ? resumeTriggers([trigger], { announce: true }) : pauseTriggers([trigger], { announce: true })).catch((e: Error) => toast(`Couldn't ${on ? 'resume' : 'pause'} it: ${e.message}`))}
            dataAttrs={{ 'data-trigger-switch': true }}
          />
          <Button
            variant="quiet"
            size="sm"
            iconOnly
            icon={<MoreHorizontal size={15} aria-hidden />}
            aria-label={`More for ${trigger.name}`}
            aria-haspopup="menu"
            aria-expanded={!!menu}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setMenu({ x: rect.right - 220, y: rect.bottom + 4 });
            }}
            data-trigger-more
          />
        </div>
      </div>

      {shown.length > 0 && (
        <ul className="grid border-t border-border pl-11" aria-label={`Events of ${trigger.name}`}>
          {shown.map((event) => (
            <TriggerEventRow key={event.id} event={event} state={event.status === 'started' ? stateOf(event) : null} now={now} position={waiting.indexOf(event) + 1 || undefined} of={trigger.maxWaiting} />
          ))}
        </ul>
      )}
      {sorted.length > SHOWN && (
        <button type="button" className="ml-11 w-fit text-meta text-muted hover:text-text" aria-expanded={all} onClick={() => setAll(!all)} data-trigger-show-all>
          {all ? 'Show fewer' : `Show all ${sorted.length} events`}
        </button>
      )}
      {menu && <Menu x={menu.x} y={menu.y} entries={triggerEntries(trigger)} label={`${trigger.name} menu`} onClose={() => setMenu(null)} />}
    </article>
  );
}

/**
 * One event: a session that works on it (Working, Needs you or Finished, with Open), one waiting for a slot (Start
 * now), or one skipped or failed with why (Start anyway). Screen readers hear it as one line: "Issue 214, Archive keeps the
 * scroll position, waiting for a slot, 1 of 10".
 */
export function TriggerEventRow({ event, state, now, position, of }: { event: TriggerEvent; state: EventSessionState | null; now: number; position?: number; of?: number }) {
  const icon =
    event.status === 'started' && state ? (
      <Zap size={14} className={STATE_BOLT[state]} aria-hidden />
    ) : event.status === 'waiting' || event.status === 'queued' ? (
      <Clock size={14} className="text-muted" aria-hidden />
    ) : event.status === 'skipped' ? (
      <AlertTriangle size={14} className="text-caution" aria-hidden />
    ) : event.status === 'failed' ? (
      <AlertTriangle size={14} className="text-error" aria-hidden />
    ) : event.status === 'watched' ? (
      <Eye size={14} className="text-muted" aria-hidden />
    ) : (
      <Zap size={14} className="text-faint" aria-hidden />
    );
  return (
    <li className="flex min-w-0 items-center gap-3 border-b border-border py-2.5 last:border-b-0" aria-label={speakEvent(event, state, { position, of })} data-trigger-event={event.id} data-trigger-event-status={event.status}>
      <span className="flex w-4 shrink-0 justify-center">{icon}</span>
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-body text-text">{eventTitle(event)}</span>
        <span className="truncate text-meta text-muted">
          {eventDetail(event, now, { position, of })}
          {event.label && event.kind === 'issue' && (
            <>
              {' · '}
              <span className="text-text/80">{event.label}</span>
            </>
          )}
          {event.reassignedTo && <> · now assigned to @{event.reassignedTo}</>}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2 text-ui">
        {event.status === 'started' && state && (
          <>
            <span className="flex items-center gap-1.5 text-muted">
              <span className={`size-1.5 rounded-full ${STATE_DOT[state]}`} aria-hidden />
              {STATE_WORDS[state]}
            </span>
            {(event.runId ?? event.sessionId) && (
              // A pipeline run opens its run row.
              <button type="button" className="text-link hover:underline" onClick={() => useSessions.getState().select((event.runId ?? event.sessionId)!)} data-trigger-event-open>
                Open
              </button>
            )}
          </>
        )}
        {event.status === 'waiting' && (
          <Button size="md" onClick={() => void startTriggerEvent(event)} data-trigger-event-start>
            Start now
          </Button>
        )}
        {(event.status === 'skipped' || event.status === 'replaced' || event.status === 'failed') && (
          <Button size="md" onClick={() => void startTriggerEvent(event)} data-trigger-event-start>
            Start anyway
          </Button>
        )}
        {event.url && (
          <a
            href={event.url}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => {
              e.preventDefault();
              openWebLink(event.url!);
            }}
            className="text-meta text-muted hover:text-link" aria-label={`Open ${event.kind === 'ci' ? 'the run' : event.kind === 'pr' ? 'the pull request' : 'the issue'} on GitHub`} data-tooltip="Open on GitHub">
            GitHub
          </a>
        )}
      </div>
    </li>
  );
}
