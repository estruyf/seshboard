import { useState, type ReactNode } from 'react';
import { ChevronDown, Lightbulb, LoaderCircle } from 'lucide-react';
import { laterLabel, type CompanionCard, type CompanionQuestion, type CompanionSuggestion, type SuggestionAction } from '@seshboard/protocol/client';
import type { InboxCompanion } from './CompanionInbox.tsx';
import { callComputer } from '../computers/callComputer.ts';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { shortAge } from '../../lib/format.ts';
import { toast } from '../../state/toastStore.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { Button } from '../ui/Button.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { CompanionCardView } from './CompanionCardView.tsx';
import { laneVars, type CompanionOverviewValue } from './CompanionOverview.tsx';
import type { CompanionThreads } from './companionThreads.ts';
import { trayQuestionActions } from './companionTrayCards.ts';
import { TrayQuestionFrame } from './TrayQuestionFrame.tsx';

interface Context {
  companion: InboxCompanion;
  overview: CompanionOverviewValue;
}

/** Waiting jobs, questions, suggested work and duties, oldest first in both views. */
export function InboxWaiting({ companion, overview, groups, cards, approvals, jobCard }: Context & {
  approvals: readonly { at: number; node: ReactNode }[];
  groups: CompanionThreads['groups'];
  cards: readonly CompanionCard[];
  jobCard(id: string): ReactNode;
}) {
  const [later, setLater] = useState(false);
  const questionCard = (q: CompanionQuestion) => <Question key={`question:${q.id}`} companion={companion} overview={overview} question={q} />;
  const waiting = groups.cards['needs-you'].map((entry): { at: number; node: ReactNode } => entry.kind === 'question'
    ? { at: entry.question.askedAt, node: questionCard(entry.question) }
    : { at: entry.job.since ?? entry.job.at, node: jobCard(entry.job.id) });
  waiting.push(...approvals);
  for (const card of cards) {
    if (card.state !== 'open' || (card.kind !== 'proposal' && card.kind !== 'change')) continue;
    waiting.push({ at: card.at, node: <li key={`card:${card.id}`} className="rounded-xl ring-1 ring-warn/35"><CompanionCardView companion={companion} card={card} /></li> });
  }
  for (const suggestion of companion.suggestions) {
    if (suggestion.state !== 'new') continue;
    waiting.push({ at: suggestion.createdAt, node: <Suggestion key={`suggestion:${suggestion.id}`} companion={companion} suggestion={suggestion} /> });
  }
  if (!waiting.length && !groups.later.length) return null;
  return (
    <ul className="flex min-w-0 flex-col gap-2" aria-label="Waiting on you" data-inbox-waiting={waiting.length}>
      {waiting.sort((a, b) => a.at - b.at).map(({ node }) => node)}
      {groups.later.length > 0 && (
        <li data-job-tray-later={groups.later.length}>
          <Button variant="quiet" size="sm" aria-expanded={later} onClick={() => setLater(!later)} data-job-tray-later-toggle>
            <ChevronDown size={13} aria-hidden className={later ? '' : '-rotate-90'} /> {laterLabel(groups.later.length)}
          </Button>
          {later && <ul className="mt-1 flex flex-col gap-2">{groups.later.map(questionCard)}</ul>}
        </li>
      )}
    </ul>
  );
}

function Question({ companion, overview, question }: Context & { question: CompanionQuestion }) {
  const connection = useEngineConnection();
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const job = question.job ? overview.jobs.get(question.job) : undefined;
  const later = question.state === 'later';
  const respond = async (answer: { choice: string } | { text: string } | null) => {
    if (busy !== null || connection.status !== 'connected') return;
    setBusy(answer && 'choice' in answer ? answer.choice : answer ? 'text' : 'later');
    try {
      const params = { id: companion.id, questionId: question.id, ...(answer === null ? { action: 'not-now' as const } : { action: 'answer' as const, ...answer }) };
      if (companion.computerId) await callComputer(connection.client, companion.computerId, 'companion.question', params);
      else await connection.client.call('companions.question', params);
    } catch (error) {
      toast((error as Error).message, { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  return (
    <TrayQuestionFrame
      id={question.id}
      question={question.question}
      context={question.context}
      openThread={job ? () => overview.open(job.id) : undefined}
      by={`${companion.name} asks · ${shortAge(question.askedAt, overview.now)}${job ? ` · ${job.title}` : ''}`}
      face={<span className="size-[18px] shrink-0"><CompanionAvatar companion={companion} state="question" size={24} labelled={false} className="origin-top-left scale-75" /></span>}
      lane={job && <span aria-hidden style={laneVars(job.lane)} className="lane-fill absolute inset-y-0 left-0 w-1 rounded-l-xl" data-lane={job.lane} />}
      open={open}
      onToggle={() => setOpen(!open)}
      choices={trayQuestionActions(question, later).map(({ choice, label, aria, primary }) => (
        <Button key={choice ?? 'later'} size="sm" variant={primary ? 'primary' : 'secondary'} disabled={busy !== null || connection.status !== 'connected'} aria-busy={busy === (choice ?? 'later')} aria-label={aria} onClick={() => void respond(choice === null ? null : { choice })} data-job-tray-choice={choice ?? 'not-now'}>
          {busy === (choice ?? 'later') && <LoaderCircle size={12} className="animate-spin" aria-hidden />}
          <span className="truncate">{label}</span>
        </Button>
      ))}
      onSee={open ? overview.questionSource(question) : null}
      job={job ? <Button size="sm" variant="quiet" onClick={() => overview.open(job.id)} data-inbox-question-job={job.id}><span className="truncate">{job.title}</span></Button> : null}
      draft={draft}
      onDraft={setDraft}
      onOwnAnswer={(text) => void respond({ text })}
      busy={busy !== null || connection.status !== 'connected'}
      later={later}
    />
  );
}

/** What a look suggests doing next, where there is no inbox for it: at the end of a Simple chat. */
export function CompanionSuggestions({ companion, className }: { companion: InboxCompanion; className: string }) {
  const open = companion.suggestions.filter((s) => s.state === 'new');
  if (!open.length) return null;
  return (
    <ul className={`flex min-w-0 flex-col gap-2 ${className}`} aria-label={`${companion.name} suggests`}>
      {open.map((suggestion) => (
        <Suggestion key={suggestion.id} companion={companion} suggestion={suggestion} />
      ))}
    </ul>
  );
}

function Suggestion({ companion, suggestion }: { companion: InboxCompanion; suggestion: CompanionSuggestion }) {
  const connection = useEngineConnection();
  const [busy, setBusy] = useState<SuggestionAction | null>(null);
  const answer = async (action: SuggestionAction) => {
    if (connection.status !== 'connected' || busy) return;
    setBusy(action);
    try {
      const params = { id: companion.id, suggestionId: suggestion.id, action };
      if (companion.computerId) await callComputer(connection.client, companion.computerId, 'companion.suggestion', params);
      else await connection.client.call('companions.suggestion', params);
      if (action === 'start') toast(`Sent to ${companion.name}`);
      if (action === 'never' && !('computerId' in companion)) useCompanions.getState().moment(companion.id, 'away');
    } catch (e) {
      toast(`Could not answer it: ${(e as Error).message}`, { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  return (
    <li className="flex min-w-0 items-start gap-2 rounded-xl border border-warn/35 bg-card p-2.5" data-companion-suggestion={suggestion.id}>
      <Lightbulb size={15} className="mt-0.5 shrink-0 text-link" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-ui [overflow-wrap:anywhere] select-text">{suggestion.text}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {(['start', 'not-now', 'never'] as const).map((action) => (
            <Button key={action} size="sm" variant={action === 'start' ? 'primary' : action === 'never' ? 'quiet' : 'secondary'} disabled={!!busy || connection.status !== 'connected'} aria-busy={busy === action} onClick={() => void answer(action)} {...{ [`data-companion-suggestion-${action}`]: true }}>
              {busy === action && <LoaderCircle size={12} className="animate-spin" aria-hidden />}
              {action === 'start' ? 'Start' : action === 'never' ? 'Never for this' : 'Not now'}
            </Button>
          ))}
        </div>
      </div>
    </li>
  );
}
