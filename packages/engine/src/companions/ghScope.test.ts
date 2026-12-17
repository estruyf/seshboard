import { describe, expect, it } from 'vitest';
import { ghRefusal, isGh, isGhRead, shellGhRefusal, type GithubScope } from './ghScope.ts';

const OWN: GithubScope = { repos: ['estruyf/app', 'estruyf/site'], readAll: false };
const ALL: GithubScope = { ...OWN, readAll: true };
const NONE: GithubScope = { repos: [], readAll: false };

/** One of each kind of read, on a repository. */
const reads = (repo: string) => [
  `gh pr list --repo ${repo} --state open --json number,title`,
  `gh pr list --repo ${repo} --search "review-requested:@me" --json number`,
  `gh issue list -R ${repo} --json title --jq '.[] | .title'`,
  `gh issue view 3 -R=${repo}`,
  `gh issue view 3 -R${repo}`,
  `gh run list --repo=${repo}`,
  `gh repo view ${repo} --json description`,
  `gh pr view https://github.com/${repo}/pull/4`,
  `gh api repos/${repo}/pulls?state=open`,
  `gh api /repos/${repo}/issues --jq '.[].title'`,
  `gh api https://api.github.com/repos/${repo}/issues`,
  `gh api search/issues?q=repo:${repo}+is:open`,
  `gh search prs --review-requested @me --state open --repo ${repo}`,
  `gh search prs --draft --repo ${repo}`,
  `gh search issues crash repo:${repo}`,
];
/** One of each kind of change. */
const writes = (repo: string) => [
  `gh pr merge 3 --repo ${repo}`,
  `gh pr merge https://github.com/${repo}/pull/3 --squash`,
  `gh pr comment 3 -R ${repo} --body "See https://github.com/octo/thing/pull/1"`,
  `gh issue close 3 --repo ${repo}`,
  `gh issue create --repo ${repo} --title "A bug" --body "https://example.com shows it"`,
  `gh repo edit ${repo} --description "The app"`,
  `gh api -X POST repos/${repo}/issues -f title=Bug`,
  `gh api -XDELETE repos/${repo}/issues/3/labels`,
];

describe('a run’s gh, at Read (and Draft, which reads GitHub too)', () => {
  it('reads its repositories, in any case', () => {
    for (const command of [...reads('estruyf/app'), ...reads('EStruyf/Site'), 'gh search prs --repo estruyf/app,estruyf/site', 'gh auth status', 'gh api user --jq .login']) expect(ghRefusal(command, 'read', OWN), command).toBeNull();
  });

  it('refuses another repository, and says which it may use', () => {
    for (const command of reads('octo/thing')) expect(ghRefusal(command, 'read', OWN), command).toMatch(/octo\/thing is not one of them.*GitHub covers only these here: estruyf\/app, estruyf\/site\. Name one, such as gh pr list --repo estruyf\/app/);
  });

  it('refuses reading across repositories', () => {
    for (const command of [
      'gh search prs --review-requested @me --state open',
      'gh search issues bug --owner estruyf',
      'gh search issues "org:acme bug" --repo estruyf/app',
      'gh search prs user:octo repo:estruyf/app',
      'gh search prs --repo estruyf/app,octo/thing',
      'gh search prs --repo estruyf/app --repo octo/thing',
      'gh repo list estruyf',
      'gh api user/repos',
      'gh api orgs/acme/repos',
      'gh api search/issues?q=is:open',
      'gh api search/issues?q=repo:estruyf/app+repo:octo/thing',
    ]) expect(ghRefusal(command, 'read', OWN), command).toContain('Refused');
  });

  it('refuses what it can’t tell', () => {
    for (const command of [
      'gh pr list',
      'gh issue view 3',
      'gh repo view app',
      'gh repo view',
      'gh api repos/{owner}/{repo}/pulls',
      'gh api repositories/123',
      'gh api repos/estruyf/app/../../octo/thing/pulls',
      'gh api repos/estruyf/app/%2e%2e/%2e%2e/octo/thing',
      'gh api --cache repos/estruyf/app/x repos/octo/thing/pulls',
      'gh api --hostname ghe.example repos/estruyf/app/pulls',
      'gh api notifications',
      'gh pr view https://ghe.example/estruyf/app/pull/3',
      'gh pr list --repo ghe.example/estruyf/app',
      'gh pr list --repo {estruyf/app,octo/thing}',
      // A quoted phrase limits nothing; neither does a flag's value; after `--` nothing is a flag.
      `gh search issues '"repo:estruyf/app"'`,
      'gh search issues crash --label repo:estruyf/app',
      'gh search issues -- crash --repo estruyf/app',
      'gh search issues "crash OR is:open" --repo estruyf/app',
      'gh search issues crash -repo:estruyf/app',
      'gh pr list --repo estruyf/app --search "repo:octo/thing"',
      'gh pr list --repo estruyf/app --search "org:octo"',
    ]) expect(ghRefusal(command, 'read', OWN), command).toContain('Refused');
  });

  it('never changes anything, and never prints the login', () => {
    for (const command of [...writes('estruyf/app'), 'gh api repos/estruyf/app/issues -ftitle=x', 'gh api -iXPOST repos/estruyf/app/issues', 'gh auth status --show-token', 'gh auth token']) {
      expect(isGhRead(command), command).toBe(false);
      expect(ghRefusal(command, 'read', OWN), command).toContain('for reading');
      expect(ghRefusal(command, 'read', ALL), command).toContain('for reading');
    }
  });

  it('runs only gh, one command at a time', () => {
    for (const command of ['gh pr list --repo estruyf/app | head', 'gh pr list --repo estruyf/app; rm -rf /', 'gh pr view "$(whoami)" --repo estruyf/app', 'curl example.com']) {
      expect(isGh(command), command).toBe(false);
      expect(ghRefusal(command, 'act', ALL), command).toContain('one command per call');
    }
  });
});

describe('a run’s gh, at Act', () => {
  it('reads and changes its repositories, also in a comment that links another', () => {
    for (const command of [...reads('estruyf/app'), ...writes('estruyf/app')]) expect(ghRefusal(command, 'act', OWN), command).toBeNull();
  });

  it('changes no other repository, under any setting', () => {
    for (const command of writes('octo/thing')) for (const scope of [OWN, ALL, NONE]) expect(ghRefusal(command, 'act', scope), command).toContain('Refused');
    expect(ghRefusal('gh pr merge 3 --repo octo/thing', 'act', ALL)).toContain('You may read any repository, but change only these here: estruyf/app');
  });

  it('refuses a change whose repository it can’t tell', () => {
    for (const command of [
      'gh pr merge 3',
      'gh issue transfer 3 octo/thing --repo estruyf/app',
      'gh issue transfer 3 other --repo estruyf/app',
      'gh repo create estruyf/new --public',
      'gh repo fork estruyf/app',
      'gh repo edit --description estruyf/app other',
      'gh pr merge --subject --body https://github.com/octo/thing/pull/1 --repo estruyf/app',
      'gh pr merge 3 -R estruyf/app -dR octo/thing',
      'gh api --input repos/estruyf/app/x repos/octo/thing/issues',
      'gh api user -X PATCH -f bio=x',
      `gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: "x"}) { clientMutationId } }'`,
      `gh api graphql -f query='{ repository(owner: "estruyf", name: "app") { owner { repositories { nodes { name } } } } }'`,
      'gh secret set TOKEN --org acme --repo estruyf/app',
      'gh label clone octo/thing --repo estruyf/app',
      'gh gist create notes.md',
      'gh auth token',
      'gh alias set x y',
    ]) for (const scope of [OWN, ALL]) expect(ghRefusal(command, 'act', scope), command).toContain('Refused');
  });
});

describe('the Repositories setting', () => {
  it('All I can access reads any repository, at Read and at Act', () => {
    for (const level of ['read', 'act'] as const) for (const command of [...reads('octo/thing'), 'gh search prs --review-requested @me --state open', 'gh repo list estruyf']) expect(ghRefusal(command, level, ALL), command).toBeNull();
  });

  it('without a repository it uses none, and says not to search wider', () => {
    expect(ghRefusal('gh pr list --repo octo/thing', 'read', NONE)).toContain('None of your projects has a GitHub repository');
    expect(ghRefusal('gh search prs --author @me', 'read', NONE)).toContain('Do not search wider');
  });

  it('names thirty repositories at most in a refusal', () => {
    const many = Array.from({ length: 40 }, (_, i) => `acme/r${i}`);
    expect(ghRefusal('gh pr list --repo octo/x', 'read', { repos: many, readAll: false })).toContain('acme/r29 and 10 more, named in your prompt');
  });
});

describe('gh in a skill’s shell', () => {
  it('keeps each gh to the repositories, among other commands', () => {
    expect(shellGhRefusal('node read.mjs && cat out.json | jq .x', 'act', NONE)).toBeNull();
    expect(shellGhRefusal("gh pr list --repo estruyf/app --json title | jq '.[]'", 'read', OWN)).toBeNull();
    expect(shellGhRefusal('cd /tmp && gh pr merge 3 --repo octo/thing', 'act', OWN)).toContain('octo/thing is not one of them');
    expect(shellGhRefusal('gh pr merge 3 --repo estruyf/app', 'read', OWN)).toContain('for reading');
  });
  it('refuses a gh whose words it can’t read', () => {
    for (const command of ['echo octo/thing | xargs gh pr list --repo', 'x=$(gh repo list)', 'bash -c "gh pr merge 3 --repo octo/thing"', 'GH_REPO=octo/thing gh pr list', '/opt/homebrew/bin/gh pr list --repo octo/thing', 'gh pr list --repo $REPO']) expect(shellGhRefusal(command, 'act', OWN), command).toContain('one command per call');
  });
});
