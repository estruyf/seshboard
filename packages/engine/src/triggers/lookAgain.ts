import { blockingStateLabel, type Trigger, type TriggerEvent } from '@seshboard/protocol';

// Looking again before a waiting event starts: whether the item still fits the trigger. Pure, so it is tested apart
// from gh. Each answers why it no longer fits, in a few words for the event's row, or null when it still does.

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const hasLabel = (labels: ReadonlyArray<{ name: string }>, name: string) => labels.some((l) => same(l.name, name));
/** Who `@me` is: gh's account, when it is known. A login that can't be known isn't held against the item. */
const isWho = (wanted: string, login: string | null, candidates: readonly string[]) => {
  const who = wanted === '@me' ? login : wanted;
  return who === null || candidates.some((c) => same(c, who));
};

/** A state label someone else put on the item while it waited (not the one Seshboard put there), or null. */
function stateLabelFromElsewhere(trigger: Pick<Trigger, 'source' | 'stateLabels'>, event: Pick<TriggerEvent, 'label'>, labels: ReadonlyArray<{ name: string }>): string | null {
  const others = labels.filter((l) => !event.label || !same(l.name, event.label));
  return blockingStateLabel(trigger, { labels: others });
}

/**
 * Whether an issue still fits: open, still with the trigger's label (or the state label Seshboard put on it when it
 * took the trigger's off at pick up), still assigned to the trigger's assignee, and without a state label from
 * elsewhere.
 */
export function issueGone(
  trigger: Pick<Trigger, 'source' | 'stateLabels'>,
  event: Pick<TriggerEvent, 'label'>,
  issue: { state: string; labels: ReadonlyArray<{ name: string }>; assignees: ReadonlyArray<{ login: string }> },
  login: string | null,
): string | null {
  if (trigger.source.kind !== 'issues') return null;
  if (issue.state !== 'open') return 'closed while waiting';
  const { label, assignee } = trigger.source;
  if (label && !hasLabel(issue.labels, label) && !(event.label && hasLabel(issue.labels, event.label))) return `lost the ${label} label while waiting`;
  if (assignee && !isWho(assignee, login, issue.assignees.map((a) => a.login))) return `no longer assigned to ${assignee === '@me' ? 'you' : `@${assignee}`}`;
  const other = stateLabelFromElsewhere(trigger, event, issue.labels);
  return other ? `got the ${other} label while waiting` : null;
}

/**
 * Whether a pull request still asks for the review: open (not merged or closed), not a draft, with the trigger's
 * label, asking the trigger's reviewer (a request to a team counts, as in the search), and without a state label
 * from elsewhere.
 */
export function prGone(
  trigger: Pick<Trigger, 'source' | 'stateLabels'>,
  event: Pick<TriggerEvent, 'label'>,
  pr: { state: string; isDraft: boolean; labels: ReadonlyArray<{ name: string }>; requested: { logins: readonly string[]; teams: number } },
  login: string | null,
): string | null {
  if (trigger.source.kind !== 'reviews') return null;
  if (pr.state === 'merged') return 'merged while waiting';
  if (pr.state !== 'open') return 'closed while waiting';
  if (pr.isDraft) return 'became a draft while waiting';
  const { label, reviewer } = trigger.source;
  if (label && !hasLabel(pr.labels, label)) return `lost the ${label} label while waiting`;
  // Any team request keeps it: the search counts a request to one of the reviewer's teams, and telling whose team it is
  // would take a call per team. A pull request that asks only another team's review may start; the check found it anyway.
  if (reviewer && pr.requested.teams === 0 && !isWho(reviewer, login, pr.requested.logins)) return 'no longer asks for the review';
  const other = stateLabelFromElsewhere(trigger, event, pr.labels);
  return other ? `got the ${other} label while waiting` : null;
}

/**
 * Whether a failed run is still the latest failure of its workflow on the branch: its latest finished run is this
 * one (or another run of the same commit) and failed. A re-run that passed, a later run that passed, or a later
 * failure on another commit: it no longer is.
 */
export function runGone(event: Pick<TriggerEvent, 'fields'>, latest: { databaseId: number; headSha: string; conclusion: string } | null): string | null {
  if (!latest) return null;
  const sameRun = String(latest.databaseId) === event.fields.run || latest.headSha === event.fields.sha;
  if (latest.conclusion === 'success') return sameRun ? 'passed on a re-run' : 'a later run passed';
  if (sameRun) return null;
  return latest.conclusion === 'failure' ? `a newer failure of ${event.fields.workflow || 'the workflow'} came after it` : null;
}
