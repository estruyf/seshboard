import { describe, expect, it } from 'vitest';
import { StateLabels, TriggerSource } from '@seshboard/protocol';
import { issueGone, prGone, runGone } from './lookAgain.ts';

const trigger = (source: object, stateLabels = false) => ({ source: TriggerSource.parse(source), stateLabels: StateLabels.parse({ on: stateLabels }) });
const labels = (...names: string[]) => names.map((name) => ({ name }));
const open = { state: 'open', labels: labels('seshboard'), assignees: [{ login: 'estruyf' }] };

describe('looking again', () => {
  it('holds an issue to its assignee, with @me as gh\'s account, and lets it through when the account is unknown', () => {
    const mine = trigger({ kind: 'issues', assignee: '@me' });
    expect(issueGone(mine, { label: null }, open, 'estruyf')).toBeNull();
    expect(issueGone(mine, { label: null }, { ...open, assignees: [{ login: 'mara-k' }] }, 'estruyf')).toBe('no longer assigned to you');
    expect(issueGone(mine, { label: null }, { ...open, assignees: [] }, null)).toBeNull();
    expect(issueGone(trigger({ kind: 'issues', assignee: 'mara-k' }), { label: null }, open, null)).toBe('no longer assigned to @mara-k');
  });

  it('counts the working label Seshboard put on as the trigger\'s label, but not a state label from elsewhere', () => {
    const labelled = trigger({ kind: 'issues', label: 'seshboard' }, true);
    expect(issueGone(labelled, { label: 'seshboard: working' }, { ...open, labels: labels('seshboard: working') }, null)).toBeNull();
    expect(issueGone(labelled, { label: null }, { ...open, labels: labels('seshboard', 'seshboard: needs input') }, null)).toBe('got the seshboard: needs input label while waiting');
  });

  it('skips a draft or a closed pull request, and keeps one asked of a team', () => {
    const reviews = trigger({ kind: 'reviews' });
    const pr = { state: 'open', isDraft: false, labels: [], requested: { logins: ['estruyf'], teams: 0 } };
    expect(prGone(reviews, { label: null }, pr, 'estruyf')).toBeNull();
    expect(prGone(reviews, { label: null }, { ...pr, isDraft: true }, 'estruyf')).toBe('became a draft while waiting');
    expect(prGone(reviews, { label: null }, { ...pr, state: 'closed' }, 'estruyf')).toBe('closed while waiting');
    expect(prGone(reviews, { label: null }, { ...pr, requested: { logins: [], teams: 1 } }, 'estruyf')).toBeNull();
  });

  it('keeps a failure that is still the latest, or failed again on the same commit', () => {
    const event = { fields: { run: '10', sha: 'abc', workflow: 'test' } };
    expect(runGone(event, null)).toBeNull();
    expect(runGone(event, { databaseId: 10, headSha: 'abc', conclusion: 'failure' })).toBeNull();
    expect(runGone(event, { databaseId: 11, headSha: 'abc', conclusion: 'failure' })).toBeNull();
    expect(runGone(event, { databaseId: 12, headSha: 'def', conclusion: 'failure' })).toBe('a newer failure of test came after it');
    expect(runGone(event, { databaseId: 12, headSha: 'def', conclusion: 'cancelled' })).toBeNull();
  });
});
