/**
 * A gh for event triggers (#180), for the engine's tests and the smoke test: it never reaches GitHub. Its repository
 * lives in the JSON file FAKE_GH_TRIGGERS names, which the test writes and this changes (an issue or pull request edit
 * adds and takes off labels, a new label is made), so the next check sees what the last one did. Every call is appended to
 * `<file>.calls` as a JSON line, for the test to look at.
 *
 * The file: { repo, login, defaultBranch, fail: null | 'signed-out' | 'rate-limit' | 'not-found' | 'offline', rateLimitAfter: calls, rateLimitArg: a label,
 *   issues: [{ number, title, body, labels: [name], assignees: [login], author, association, createdAt, updatedAt, comments: [{ author, body }] }]
 *     (listed oldest first, or newest first with sort:created-desc in --search),
 *   runs: [{ databaseId, number, workflowName, headSha, headBranch, createdAt, displayTitle, status, conclusion, fork }] (newest
 *     first; a run is a finished failure unless it says otherwise), logs: { [runId]: text },
 *   labels: [name], collaborators, workflows: [name], branches: [name] (the default branch when not set),
 *   prs: [{ number, title, body, labels: [name], reviewers: [login], author, association, headRefName, baseRefName,
 *     headRefOid, fork, headOwner, draft, closed, merged, teams: [slug], updatedAt, comments: [{ author, body }],
 *     reviews: [{ author, state, body, at }] }] } (`latestReviews` is each author's last review, at its `at` or the pull request's updatedAt)
 */
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');

const file = process.env.FAKE_GH_TRIGGERS;
const argv = process.argv.slice(2);
const fail = (text, code = 1) => {
  process.stderr.write(`${text}\n`);
  process.exit(code);
};
if (!file) fail('FAKE_GH_TRIGGERS is not set');
appendFileSync(`${file}.calls`, `${JSON.stringify(argv)}\n`);
const state = JSON.parse(readFileSync(file, 'utf8'));
const save = () => writeFileSync(file, JSON.stringify(state, null, 2));
const flag = (name) => {
  const i = argv.indexOf(name);
  return i < 0 ? null : argv[i + 1];
};
const flags = (name) => argv.flatMap((a, i) => (a === name ? [argv[i + 1]] : []));
const out = (value) => process.stdout.write(typeof value === 'string' ? `${value}\n` : JSON.stringify(value));
const repo = state.repo || 'smoke-owner/trigger-repo';

if (state.fail === 'signed-out') fail('To get started with GitHub CLI, please run:  gh auth login', 4);
if (state.fail === 'rate-limit') fail('GraphQL: API rate limit exceeded for user ID 1.');
// A rate limit for the calls that name this argument (a label), so one trigger meets it and another doesn't.
if (state.rateLimitArg && argv.includes(state.rateLimitArg)) fail('GraphQL: API rate limit exceeded for user ID 1.');
// A rate limit that starts after this many calls (those in `<file>.calls`, this one included).
if (typeof state.rateLimitAfter === 'number' && readFileSync(`${file}.calls`, 'utf8').split('\n').filter(Boolean).length > state.rateLimitAfter) fail('GraphQL: API rate limit exceeded for user ID 1.');
if (state.fail === 'not-found') fail("GraphQL: Could not resolve to a Repository with the name 'nope'.");
if (state.fail === 'offline') fail('error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com');

const issueUrl = (n) => `https://github.com/${repo}/issues/${n}`;
const issueJson = (issue) => ({
  number: issue.number,
  title: issue.title,
  url: issueUrl(issue.number),
  labels: (issue.labels || []).map((name) => ({ name, color: 'ededed' })),
  assignees: (issue.assignees || []).map((login) => ({ login })),
  author: { login: issue.author || state.login },
  body: issue.body || '',
  createdAt: issue.createdAt || issue.updatedAt || new Date().toISOString(),
  updatedAt: issue.updatedAt || new Date().toISOString(),
  comments: (issue.comments || []).map((c) => ({ author: { login: c.author }, body: c.body })),
  state: issue.closed ? 'CLOSED' : 'OPEN',
});
const prJson = (pr) => ({
  number: pr.number,
  title: pr.title,
  url: `https://github.com/${repo}/pull/${pr.number}`,
  labels: (pr.labels || []).map((name) => ({ name, color: 'ededed' })),
  author: { login: pr.author || 'mara-k' },
  body: pr.body || '',
  createdAt: pr.createdAt || pr.updatedAt || new Date().toISOString(),
  updatedAt: pr.updatedAt || new Date().toISOString(),
  headRefName: pr.headRefName || `feat/${pr.number}`,
  baseRefName: pr.baseRefName || 'main',
  headRefOid: pr.headRefOid || 'abcdef1234567890',
  isCrossRepository: !!pr.fork,
  headRepositoryOwner: { login: pr.headOwner || repo.split('/')[0] },
  comments: (pr.comments || []).map((c) => ({ author: { login: c.author }, body: c.body })),
  reviews: (pr.reviews || []).map((r) => ({ author: { login: r.author }, state: r.state, body: r.body || '' })),
  latestReviews: [...new Map((pr.reviews || []).map((r) => [r.author, r])).values()].map((r) => ({ author: { login: r.author }, state: r.state, body: r.body || '', submittedAt: r.at || pr.updatedAt || new Date().toISOString() })),
  state: pr.merged ? 'MERGED' : pr.closed ? 'CLOSED' : 'OPEN',
  isDraft: !!pr.draft,
  reviewRequests: [...(pr.reviewers || []).map((login) => ({ __typename: 'User', login })), ...(pr.teams || []).map((slug) => ({ __typename: 'Team', name: slug, slug }))],
});
const pick = (item) => Object.fromEntries((flag('--json') || '').split(',').map((k) => [k, item[k]]));
const findIssue = (n) => (state.issues || []).find((i) => i.number === Number(n)) || fail(`GraphQL: Could not resolve to an issue or pull request with the number of ${n}.`);

const [a, b] = argv;
if (a === 'repo' && b === 'view') out({ nameWithOwner: repo, defaultBranchRef: { name: state.defaultBranch || 'main' } });
else if (a === 'api' && b === 'user') out(state.login || 'estruyf');
// What is left of the limits (`rate`: { remaining, limit, reset in seconds }); plenty when not set.
else if (a === 'api' && b === 'rate_limit') {
  const r = { limit: 5000, remaining: 4800, reset: Math.floor(Date.now() / 1000) + 1800, ...(state.rate || {}) };
  out({ resources: { core: r, graphql: r } });
}
else if (a === 'api' && /collaborators/.test(b || '')) out(String(state.collaborators ?? 1));
// A branch of the repository (Fit with AI checks one): `branches` lists them, the default branch when not set.
else if (a === 'api' && /\/branches\//.test(b || '')) {
  const name = decodeURIComponent(b.slice(b.indexOf('/branches/') + '/branches/'.length));
  if ((state.branches || [state.defaultBranch || 'main']).includes(name)) out(name);
  else fail('gh: Branch not found (HTTP 404)');
}
else if (a === 'api' && /actions\/runs$/.test(argv[argv.indexOf('GET') + 1] || '')) {
  // `gh api -X GET repos/{owner}/{repo}/actions/runs -f branch=… --jq …`: the ids of the branch's runs from a fork.
  if (state.fail === 'forks') fail('HTTP 502: Bad Gateway');
  const branch = (flags('-f').find((f) => f.startsWith('branch=')) || '').slice('branch='.length);
  out((state.runs || []).filter((r) => r.fork === true && (!branch || (r.headBranch || 'main') === branch)).map((r) => r.databaseId));
} else if (a === 'api' && b === 'graphql') {
  const query = argv[argv.indexOf('-f') + 1] || '';
  const repository = {};
  for (const m of query.matchAll(/i(\d+): (issue|pullRequest)/g)) {
    const item = (m[2] === 'issue' ? state.issues : state.prs || []).find((i) => i.number === Number(m[1]));
    repository[`i${m[1]}`] = item ? { authorAssociation: item.association || 'OWNER' } : null;
  }
  out({ data: { repository } });
} else if (a === 'pr' && b === 'list') {
  // The search a reviews trigger makes: draft:false, review-requested:<login>, label:"<name>".
  const search = flag('--search') || '';
  const me = state.login || 'estruyf';
  const reviewer = /review-requested:(\S+)/.exec(search)?.[1];
  const label = /label:"([^"]*)"/.exec(search)?.[1];
  const list = (state.prs || []).filter(
    (p) => !p.closed && !(p.draft && /draft:false/.test(search)) && (!reviewer || (p.reviewers || []).includes(reviewer === '@me' ? me : reviewer)) && (!label || (p.labels || []).includes(label)),
  );
  if (/sort:created-desc/.test(search)) list.reverse();
  out(list.slice(0, Number(flag('--limit') || 30)).map(prJson).map(pick));
} else if (a === 'pr' && b === 'view') {
  const pr = (state.prs || []).find((p) => p.number === Number(argv[2])) || fail(`no pull requests found for branch "${argv[2]}"`);
  out(pick(prJson(pr)));
} else if (a === 'pr' && b === 'edit') {
  // A review's state label: added and taken off as on an issue.
  const pr = (state.prs || []).find((p) => p.number === Number(argv[2])) || fail(`no pull requests found for branch "${argv[2]}"`);
  pr.labels = pr.labels || [];
  for (const name of flags('--add-label')) {
    if (!(state.labels || []).includes(name)) fail(`could not add label: '${name}' not found`);
    if (!pr.labels.includes(name)) pr.labels.push(name);
  }
  for (const name of flags('--remove-label')) pr.labels = pr.labels.filter((l) => l !== name);
  save();
  out(`https://github.com/${state.repo || 'o/r'}/pull/${pr.number}`);
} else if (a === 'issue' && b === 'list') {
  const label = flag('--label');
  const assignee = flag('--assignee');
  const me = state.login || 'estruyf';
  const list = (state.issues || []).filter((i) => !i.closed && (!label || (i.labels || []).includes(label)) && (!assignee || (i.assignees || []).includes(assignee === '@me' ? me : assignee)));
  if (/sort:created-desc/.test(flag('--search') || '')) list.reverse();
  out(list.slice(0, Number(flag('--limit') || 30)).map(issueJson).map(pick));
} else if (a === 'issue' && b === 'view') out(pick(issueJson(findIssue(argv[2]))));
else if (a === 'issue' && b === 'edit') {
  const issue = findIssue(argv[2]);
  issue.labels = issue.labels || [];
  for (const name of flags('--add-label')) {
    if (!(state.labels || []).includes(name)) fail(`could not add label: '${name}' not found`);
    if (!issue.labels.includes(name)) issue.labels.push(name);
  }
  for (const name of flags('--remove-label')) issue.labels = issue.labels.filter((l) => l !== name);
  for (const login of flags('--add-assignee')) {
    issue.assignees = issue.assignees || [];
    const who = login === '@me' ? state.login || 'estruyf' : login;
    if (!issue.assignees.includes(who)) issue.assignees.push(who);
  }
  save();
  out(issueUrl(issue.number));
} else if (a === 'label' && b === 'list') out((state.labels || []).map((name) => ({ name })));
else if (a === 'label' && b === 'create') {
  state.labels = state.labels || [];
  if (state.labels.includes(argv[2])) fail(`label with name "${argv[2]}" already exists; use \`--force\` to update its color and description`);
  state.labels.push(argv[2]);
  save();
} else if (a === 'run' && b === 'list') {
  const branch = flag('--branch');
  const workflow = flag('--workflow');
  const status = flag('--status');
  const runs = (state.runs || []).filter(
    (r) => (!branch || (r.headBranch || 'main') === branch) && (!workflow || r.workflowName === workflow) && (!status || (r.conclusion || 'failure') === status),
  );
  out(runs.slice(0, Number(flag('--limit') || 20)).map((r) => ({ headBranch: 'main', url: `https://github.com/${repo}/actions/runs/${r.databaseId}`, status: 'completed', conclusion: 'failure', ...r })).map(pick));
} else if (a === 'run' && b === 'view') {
  const log = (state.logs || {})[argv[2]];
  if (log === undefined) fail(`run ${argv[2]} not found`);
  out(log);
} else if (a === 'workflow' && b === 'list') out((state.workflows || []).map((name) => ({ name })));
else fail(`the triggers' fake gh doesn't know: gh ${argv.join(' ')}`);
