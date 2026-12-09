import { describe, expect, it } from 'vitest';
import { companionScopeCheck, OUT_OF_SCOPE_REASON, repoOfArg, SHELL_BLOCKED_REASON, SHELL_REASON, shellCommands, shellReachesOutside } from './scopeGuard.ts';

const OWN = '/home/me/.seshboard/companions/c1';
const ROOTS = [OWN, '/work/app'];
const REPOS = ['estruyf/app'];
const check = (name: string, input: Record<string, unknown>) => companionScopeCheck(name, input, OWN, ROOTS, 'darwin', '/home/me');
const shell = (rule: 'ask' | 'allow' | 'block', name: string, command: string) => companionScopeCheck(name, { command }, OWN, ROOTS, 'darwin', '/home/me', { rule, repos: REPOS });
const outside = (command: string) => shellReachesOutside(command, OWN, ROOTS, REPOS, 'darwin', '/home/me');

describe('companionScopeCheck', () => {
  it('lets reads and edits in its projects and its own folder go on to the usual permissions', () => {
    expect(check('Read', { file_path: '/work/app/src/a.ts' })).toBeNull();
    expect(check('Grep', { pattern: 'TODO', path: '/work/app' })).toBeNull();
    expect(check('Glob', { pattern: 'src/**/*.ts', path: '/work/app' })).toBeNull();
    expect(check('Glob', { pattern: '/work/app/**/*.md' })).toBeNull();
    expect(check('Read', { file_path: 'notes.md' })).toBeNull();
    expect(check('Grep', { pattern: 'x' })).toBeNull();
    expect(check('Edit', { file_path: `${OWN}/notes/projects/app.md` })).toBeNull();
  });

  it('refuses any path outside them, also through .., ~ or a glob', () => {
    const deny = { decision: 'deny', reason: OUT_OF_SCOPE_REASON };
    expect(check('Read', { file_path: '/work/other/a.ts' })).toMatchObject(deny);
    expect(check('Read', { file_path: '/work/app/../other/a.ts' })).toMatchObject(deny);
    expect(check('Read', { file_path: '../../../../work/other/a.ts' })).toMatchObject(deny);
    expect(check('Read', { file_path: '~/.ssh/config' })).toMatchObject(deny);
    expect(check('Grep', { pattern: 'x', path: '/work' })).toMatchObject(deny);
    expect(check('Glob', { pattern: '/work/**/*.ts' })).toMatchObject(deny);
    expect(check('LS', { path: '/work/application' })).toMatchObject(deny);
    expect(check('Write', { file_path: '/tmp/x' })).toMatchObject(deny);
  });

  it('asks on a card for every shell command while Run shell commands is Ask (the default), also read-only ones', () => {
    expect(check('Bash', { command: 'git status' })).toEqual({ decision: 'ask', reason: SHELL_REASON });
    expect(check('Bash', { command: 'gh repo list estruyf' })).toEqual({ decision: 'ask', reason: SHELL_REASON });
    expect(shell('ask', 'Bash', 'ls')).toEqual({ decision: 'ask', reason: SHELL_REASON });
    expect(shell('ask', 'PowerShell', 'Get-ChildItem')).toEqual({ decision: 'ask', reason: SHELL_REASON });
  });

  it('refuses every shell command while Run shell commands is Block', () => {
    expect(shell('block', 'Bash', 'git status')).toEqual({ decision: 'deny', reason: SHELL_BLOCKED_REASON });
  });

  it('leaves a shell command in its projects to the chat’s mode while Run shell commands is Allow', () => {
    expect(shell('allow', 'Bash', 'git status')).toBeNull();
    expect(shell('allow', 'Bash', 'cd /work/app && git log --oneline -5 && npm test 2>/dev/null')).toBeNull();
    expect(shell('allow', 'Bash', 'gh pr list -R estruyf/app --state open')).toBeNull();
    expect(shell('allow', 'Bash', 'ls notes/projects')).toBeNull();
  });

  it('still asks, saying why, for a command that reaches outside its projects while it is Allow', () => {
    const asked = shell('allow', 'Bash', 'cat /work/other/README.md');
    expect(asked).toMatchObject({ decision: 'ask' });
    expect(asked?.reason).toContain('outside the companion’s projects');
    expect(asked?.reason).toContain('/work/other/README.md');
    expect(shell('allow', 'Bash', 'gh repo list estruyf')).toMatchObject({ decision: 'ask' });
  });

  it('keeps refusing path tools outside its projects, whatever the shell rule says', () => {
    expect(companionScopeCheck('Read', { file_path: '/work/other/a.ts' }, OWN, ROOTS, 'darwin', '/home/me', { rule: 'allow', repos: REPOS })).toMatchObject({ decision: 'deny', reason: OUT_OF_SCOPE_REASON });
  });

  it('lets path tools use any folder with its reach set to Anywhere, also through ~ or ..', () => {
    const anywhere = (name: string, input: Record<string, unknown>) => companionScopeCheck(name, input, OWN, ROOTS, 'darwin', '/home/me', { rule: 'ask', repos: REPOS }, 'anywhere');
    expect(anywhere('Read', { file_path: '/work/other/a.ts' })).toBeNull();
    expect(anywhere('Write', { file_path: '/tmp/x' })).toBeNull();
    expect(anywhere('Read', { file_path: '~/.zshrc' })).toBeNull();
    expect(anywhere('Glob', { pattern: '/work/**/*.ts' })).toBeNull();
    expect(anywhere('Read', { file_path: '../../../../work/other/a.ts' })).toBeNull();
    // Its projects (the default, and said out loud) still refuse them.
    expect(companionScopeCheck('Read', { file_path: '/work/other/a.ts' }, OWN, ROOTS, 'darwin', '/home/me', { rule: 'ask', repos: REPOS }, 'projects')).toMatchObject({ decision: 'deny', reason: OUT_OF_SCOPE_REASON });
  });

  it('follows the shell rule alone with Anywhere: Allow never asks for reaching outside, Ask and Block stay', () => {
    const anywhere = (rule: 'ask' | 'allow' | 'block', command: string, name = 'Bash') => companionScopeCheck(name, { command }, OWN, ROOTS, 'darwin', '/home/me', { rule, repos: REPOS }, 'anywhere');
    for (const command of ['cat /work/other/README.md', 'gh repo list estruyf', 'gh pr list --repo octo/thing', 'cd ~ && ls', 'gh search prs --author @me', 'gh api user/repos']) {
      expect(anywhere('allow', command), command).toBeNull();
      expect(shell('allow', 'Bash', command), command).toMatchObject({ decision: 'ask' });
      expect(anywhere('ask', command), command).toEqual({ decision: 'ask', reason: SHELL_REASON });
      expect(anywhere('block', command), command).toEqual({ decision: 'deny', reason: SHELL_BLOCKED_REASON });
    }
    expect(anywhere('allow', 'Get-Content D:\\elsewhere\\a.txt', 'PowerShell')).toBeNull();
  });

  it('leaves other tools to their own checks', () => {
    expect(check('mcp__seshboard__start_session', { project: 'other' })).toBeNull();
    expect(check('WebFetch', { url: 'https://example.com' })).toBeNull();
  });

  it('reads Windows paths on Windows', () => {
    const roots = ['C:\\Users\\me\\.seshboard\\companions\\c1', 'C:\\work\\app'];
    expect(companionScopeCheck('Read', { file_path: 'C:\\work\\app\\a.ts' }, roots[0]!, roots, 'win32')).toBeNull();
    expect(companionScopeCheck('Read', { file_path: 'c:\\WORK\\app\\a.ts' }, roots[0]!, roots, 'win32')).toBeNull();
    expect(companionScopeCheck('Read', { file_path: 'C:\\work\\other\\a.ts' }, roots[0]!, roots, 'win32')).toMatchObject({ decision: 'deny' });
  });
});

describe('companionScopeCheck: its projects and chosen folders', () => {
  // Under the reach `folders`, the companion passes its folders as roots, next to its projects.
  const FOLDERS = [...ROOTS, '/home/me/notes', '/srv/tools'];
  const files = (name: string, input: Record<string, unknown>) => companionScopeCheck(name, input, OWN, FOLDERS, 'darwin', '/home/me', { rule: 'ask', repos: REPOS }, 'folders');
  const allowed = (command: string, repos = REPOS) => companionScopeCheck('Bash', { command }, OWN, FOLDERS, 'darwin', '/home/me', { rule: 'allow', repos }, 'folders');

  it('lets file tools use a chosen folder as they use a project, also through ~', () => {
    expect(files('Read', { file_path: '/home/me/notes/todo.md' })).toBeNull();
    expect(files('Read', { file_path: '~/notes/2026/dec.md' })).toBeNull();
    expect(files('Edit', { file_path: '/srv/tools/bin/run.sh' })).toBeNull();
    expect(files('Grep', { pattern: 'x', path: '/srv/tools' })).toBeNull();
    expect(files('Glob', { pattern: '/home/me/notes/**/*.md' })).toBeNull();
  });

  it('refuses a .. that climbs out of a chosen folder, a sibling folder, and a name that only starts the same, saying which path', () => {
    expect(files('Read', { file_path: '/home/me/notes/../.ssh/id_ed25519' })).toEqual({ decision: 'deny', reason: OUT_OF_SCOPE_REASON, outside: '/home/me/.ssh/id_ed25519' });
    expect(files('Read', { file_path: '/home/me/notes-old/a.md' })).toMatchObject({ decision: 'deny', outside: '/home/me/notes-old/a.md' });
    expect(files('LS', { path: '/srv/other' })).toMatchObject({ decision: 'deny', outside: '/srv/other' });
    expect(files('Grep', { pattern: 'x', path: '/srv' })).toMatchObject({ decision: 'deny' });
  });

  it('leaves an allowed command that stays in its projects and folders to the chat’s mode, also after a cd into a folder', () => {
    expect(allowed('cat /home/me/notes/todo.md')).toBeNull();
    expect(allowed('cd /srv/tools && ./bin/run.sh && cat ../tools/README.md')).toBeNull();
    expect(allowed('cd ~/notes && ls -la')).toBeNull();
    expect(allowed('git -C /srv/tools log --oneline -3')).toBeNull();
  });

  it('still asks for a command that reaches past them, with the path it reached for', () => {
    expect(allowed('cat /srv/other/a.txt')).toMatchObject({ decision: 'ask', outside: '/srv/other/a.txt' });
    expect(allowed('cd /srv/tools && cat ../../etc/hosts')).toMatchObject({ decision: 'ask', outside: '/etc/hosts' });
    expect(allowed('cd /home/me/notes/.. && ls')).toMatchObject({ decision: 'ask', reason: expect.stringContaining('cd to'), outside: '/home/me' });
    // `gh` on another repository names no folder: it asks, with nothing to offer.
    const gh = allowed('gh pr list -R octo/tools');
    expect(gh).toMatchObject({ decision: 'ask' });
    expect(gh).not.toHaveProperty('outside');
  });

  it('counts the GitHub repository of a chosen folder as its own for gh, once the companion passes it', () => {
    expect(allowed('gh pr list -R octo/tools')).toMatchObject({ decision: 'ask' });
    expect(allowed('gh pr list -R octo/tools', [...REPOS, 'octo/tools'])).toBeNull();
    expect(allowed('gh api repos/octo/tools/issues', [...REPOS, 'octo/tools'])).toBeNull();
    expect(allowed('gh pr list -R octo/other', [...REPOS, 'octo/tools'])).toMatchObject({ decision: 'ask' });
  });
});

describe('shellReachesOutside', () => {
  it('finds nothing in commands that stay in its projects and own folder', () => {
    for (const command of [
      'git status',
      'ls -la',
      'cat notes.md | head -20',
      'cd /work/app && npm test',
      'cd /work/app/packages && ls ..',
      'git -C /work/app log -1',
      'grep -rn "/api/" src',
      'rg -e /v1/ src',
      "sed -n 's/a/b/p' README.md",
      'echo hi > /dev/null 2>&1',
      'git log origin/dev..HEAD',
      'git commit -m "Fix /work/other links"',
      'curl -s https://example.com/a/b',
      'FOO=1 npm run build',
    ]) expect(outside(command), command).toBeNull();
  });

  it('finds an absolute path outside its projects, also in a flag, a redirect or a glob', () => {
    expect(outside('cat /work/other/a.ts')).toBe('/work/other/a.ts');
    expect(outside('ls /work')).toBe('/work');
    expect(outside('ls /work/application')).toBe('/work/application');
    expect(outside('rg TODO --path=/etc')).toBe('--path=/etc');
    expect(outside('echo x > /tmp/out.txt')).toBe('/tmp/out.txt');
    expect(outside('echo x 2>/tmp/err.txt')).toBe('2>/tmp/err.txt');
    expect(outside('ls /work/other/*.md')).toBe('/work/other/*.md');
    expect(outside('cat "/etc/hosts"')).toBe('/etc/hosts');
    expect(outside('grep -rn TODO /work/other')).toBe('/work/other');
  });

  it('finds a ~ or $HOME path outside them', () => {
    expect(outside('cat ~/.ssh/config')).toBe('~/.ssh/config');
    expect(outside('ls $HOME/Developer')).toBe('$HOME/Developer');
    expect(outside('ls ~/.seshboard/companions/c1/notes')).toBeNull();
    expect(shellReachesOutside('cat ~/x', OWN, ROOTS, REPOS, 'darwin', '')).toBe('~/x');
  });

  it('finds a relative path that climbs out with ..', () => {
    expect(outside('cat ../../../../../work/other/a.ts')).toBe('../../../../../work/other/a.ts');
    expect(outside('ls ..')).toBe('..');
  });

  it('finds a cd outside them, and follows a cd for what comes after', () => {
    expect(outside('cd /work/other && git status')).toBe('cd to /work/other');
    expect(outside('cd ~')).toBe('cd to ~');
    expect(outside('cd')).toBe('cd to ~');
    expect(outside('cd .. && ls')).toBe('cd to ..');
    expect(outside('cd /work/app && cd ..')).toBe('cd to ..');
    expect(outside('cd /work/app/src && cat ../package.json')).toBeNull();
    expect(outside('git -C ../other status')).toBe('../other');
  });

  it('finds gh on a repository that is none of its projects’, by flag, argument or URL', () => {
    expect(outside('gh pr list --repo estruyf/other')).toBe('gh on estruyf/other');
    expect(outside('gh pr list --repo=estruyf/other')).toBe('gh on estruyf/other');
    expect(outside('gh -R octo/thing issue list')).toBe('gh on octo/thing');
    expect(outside('gh issue view 3 -R github.com/octo/thing')).toBe('gh on octo/thing');
    expect(outside('gh repo view octo/thing')).toBe('gh on octo/thing');
    expect(outside('gh repo clone octo/thing')).toBe('gh on octo/thing');
    expect(outside('gh pr view https://github.com/octo/thing/pull/4')).toBe('gh on octo/thing');
    expect(outside('gh api repos/octo/thing/pulls')).toBe('gh on octo/thing');
    expect(outside('gh api -X GET /repos/octo/thing/issues')).toBe('gh on octo/thing');
    // Its own repository, in any case, or the current one through placeholders.
    expect(outside('gh pr list --repo EStruyf/App')).toBeNull();
    expect(outside('gh api repos/{owner}/{repo}/pulls')).toBeNull();
    expect(outside('gh api repos/estruyf/app/pulls/1/comments')).toBeNull();
    expect(outside('gh pr view https://github.com/estruyf/app/pull/12')).toBeNull();
    // A name without its owner can't be told apart: left to the chat's mode.
    expect(outside('gh repo view app')).toBeNull();
  });

  it('finds gh reading across repositories', () => {
    expect(outside('gh search prs --author @me')).toBe('gh search across repositories');
    expect(outside('gh search issues bug --repo octo/thing')).toBe('gh on octo/thing');
    expect(outside('gh search issues bug --repo estruyf/app')).toBeNull();
    expect(outside('gh repo list estruyf')).toBe('gh repo list');
    expect(outside('gh status')).toBe('gh status across repositories');
    expect(outside('gh api search/issues?q=bug')).toBe('gh api search');
    expect(outside('gh api user/repos')).toBe('gh api across repositories');
    expect(outside('gh api /orgs/acme/repos')).toBe('gh api across repositories');
    expect(outside('cd /work/app && gh pr list && gh pr checks 3')).toBeNull();
  });

  it('reads Windows paths for PowerShell', () => {
    const roots = ['C:\\Users\\me\\.seshboard\\companions\\c1', 'C:\\work\\app'];
    const win = (command: string) => shellReachesOutside(command, roots[0]!, roots, [], 'win32', 'C:\\Users\\me');
    expect(win('Get-Content C:\\work\\app\\README.md')).toBeNull();
    expect(win('Get-Content C:\\work\\other\\README.md')).toBe('C:\\work\\other\\README.md');
    expect(win('Set-Location D:\\elsewhere')).toBe('cd to D:\\elsewhere');
    expect(win('Get-ChildItem > $null')).toBeNull();
  });
});

describe('shellCommands and repoOfArg', () => {
  it('splits a command line into its commands and words, quotes kept together', () => {
    expect(shellCommands('a "b c" && d | e; f').map((c) => c.map((w) => w.text))).toEqual([['a', 'b c'], ['d'], ['e'], ['f']]);
  });

  it('reads a repository from the forms gh takes', () => {
    expect(repoOfArg('Octo/Thing')).toBe('octo/thing');
    expect(repoOfArg('github.com/octo/thing')).toBe('octo/thing');
    expect(repoOfArg('https://github.com/octo/thing.git')).toBe('octo/thing');
    expect(repoOfArg('git@github.com:octo/thing.git')).toBe('octo/thing');
    expect(repoOfArg('thing')).toBeNull();
  });
});
