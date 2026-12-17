import { describe, expect, it } from 'vitest';
import { automationFires, betaFires, ciTwiceFires, followUpFires, newPrFires, questionFires, readCiRuns, readPullRequests } from './wakeEvents.ts';

const H = 3_600_000;
const NOW = 100 * H;

describe('a job in To follow up longer than h', () => {
  it('fires for a job past the threshold, once per quiet spell', () => {
    const jobs = [
      { sessionId: 's1', title: 'Show queued messages', projectRoot: '/app', since: NOW - 3 * H, label: 'Not pushed' },
      { sessionId: 's2', title: 'Fresh', projectRoot: '/app', since: NOW - H, label: 'Uncommitted changes' },
    ];
    const fires = followUpFires(jobs, 2, NOW);
    expect(fires).toEqual([{ event: 'follow-up', key: `follow-up:s1:${NOW - 3 * H}`, title: '“Show queued messages” waits in To follow up', line: 'Not pushed, for 3 hours.', sessionId: 's1', projectRoot: '/app', url: null }]);
  });
});

describe('the same CI step fails twice', () => {
  it('fires when a step’s last two runs on a branch failed, keyed by the last run', () => {
    const runs = [
      { id: '1', name: 'check', branch: 'dev', at: 1, failed: true, url: null },
      { id: '2', name: 'check', branch: 'dev', at: 2, failed: true, url: 'https://ci/2' },
      { id: '3', name: 'lint', branch: 'dev', at: 3, failed: true, url: null },
      { id: '4', name: 'check', branch: 'main', at: 4, failed: true, url: null },
      { id: '5', name: 'check', branch: 'main', at: 5, failed: false, url: null },
    ];
    expect(ciTwiceFires('/app', runs).map((f) => [f.key, f.title, f.url])).toEqual([['ci-twice:/app:2', 'check failed twice on dev', 'https://ci/2']]);
  });
  it('reads gh’s runs, leaving out the unfinished ones', () => {
    const json = JSON.stringify([
      { databaseId: 9, workflowName: 'check', headBranch: 'dev', conclusion: 'failure', updatedAt: '2026-12-10T08:00:00Z', url: 'u' },
      { databaseId: 10, workflowName: 'check', headBranch: 'dev', conclusion: '', status: 'in_progress', updatedAt: '2026-12-10T09:00:00Z' },
    ]);
    expect(readCiRuns(json)).toEqual([{ id: '9', name: 'check', branch: 'dev', at: Date.parse('2026-12-10T08:00:00Z'), failed: true, url: 'u' }]);
    expect(readCiRuns('not json')).toEqual([]);
  });
});

describe('new pull requests from others', () => {
  it('fires for each one opened after the event was turned on', () => {
    const prs = readPullRequests(JSON.stringify([{ number: 7, title: 'Add dark mode', author: { login: 'ana' }, createdAt: new Date(NOW + 1).toISOString(), url: 'https://pr/7' }, { number: 6, title: 'Old', author: { login: 'bo' }, createdAt: new Date(NOW - H).toISOString() }]));
    expect(newPrFires('/app', prs, NOW).map((f) => [f.key, f.title, f.line])).toEqual([['new-prs:/app#7', 'New pull request #7 from ana', 'Add dark mode']]);
  });
});

describe('commits since the last beta', () => {
  it('fires once the count reaches the threshold, once per beta', () => {
    expect(betaFires('/app', 'app', { tag: 'v1.6.0-beta.34', commits: 4 }, 5)).toEqual([]);
    expect(betaFires('/app', 'app', { tag: 'v1.6.0-beta.34', commits: 5 }, 5)).toMatchObject([{ key: 'beta-commits:/app:v1.6.0-beta.34', title: '5 commits since v1.6.0-beta.34 in app' }]);
    expect(betaFires('/app', 'app', null, 5)).toEqual([]);
  });
});

describe('a trigger or schedule failed', () => {
  it('fires for each failed run after the event was turned on', () => {
    const failures = [
      { kind: 'trigger' as const, id: 't1', name: 'New issues', projectRoot: '/app', at: NOW + 5, error: 'gh is signed out' },
      { kind: 'schedule' as const, id: 's1', name: 'Nightly', projectRoot: '/app', at: NOW - 5, error: null },
    ];
    expect(automationFires(failures, NOW)).toEqual([{ event: 'automation-failed', key: `automation-failed:trigger:t1:${NOW + 5}`, title: 'The trigger “New issues” failed', line: 'gh is signed out', sessionId: null, projectRoot: '/app', url: null }]);
  });
});

describe('a question unanswered for h', () => {
  it('fires one reminder per question past the threshold', () => {
    const questions = [
      { id: 'q1', question: 'Push to dev?', askedAt: NOW - 5 * H, job: 's1' },
      { id: 'q2', question: 'New one?', askedAt: NOW - H, job: null },
    ];
    expect(questionFires(questions, 4, NOW).map((f) => [f.key, f.line, f.sessionId])).toEqual([['question-unanswered:q1', 'Push to dev?', 's1']]);
  });
});
