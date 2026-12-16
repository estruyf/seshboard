import { describe, expect, it } from 'vitest';
import { candidateIds, matchFolders, normaliseRemote, parseProjectId, projectIdOf, projectLabel, subfolderOf, type FolderFacts } from './projectIds.ts';
import { stripJson, fillJson, stripToml, fillToml, SECRET_PLACEHOLDER, serverOf } from './syncSecrets.ts';

describe('project ids', () => {
  it('makes every way of writing a remote the same id', () => {
    for (const url of ['git@github.com:Acme/App.git', 'https://github.com/acme/app', 'https://user@github.com/acme/app.git/', 'ssh://git@github.com:22/acme/app.git', 'git://github.com/acme/app']) {
      expect(normaliseRemote(url)).toBe('github.com/acme/app');
    }
    expect(normaliseRemote('https://dev.azure.com/org/proj/_git/repo')).toBe('dev.azure.com/org/proj/repo');
    expect(normaliseRemote('git@ssh.dev.azure.com:v3/org/proj/repo')).toBe('dev.azure.com/org/proj/repo');
    expect(normaliseRemote('https://gitlab.example.com/group/sub/repo.git')).toBe('gitlab.example.com/group/sub/repo');
  });

  it('names nothing for a remote that is a folder on this computer', () => {
    for (const url of ['/srv/git/app.git', 'C:\\repos\\app.git', 'file:///srv/app.git', '../app.git']) expect(normaliseRemote(url)).toBeNull();
  });

  it('adds a monorepo project’s folder, in / form on a Mac and on Windows', () => {
    expect(subfolderOf('/Users/me/acme/apps/web', '/Users/me/acme')).toBe('apps/web');
    expect(subfolderOf('C:\\Users\\me\\Acme\\apps\\web', 'c:\\users\\me\\acme')).toBe('apps/web');
    expect(projectIdOf('github.com/acme/app', 'apps/web')).toBe('github.com/acme/app#apps/web');
    expect(parseProjectId('github.com/acme/app#apps/web')).toEqual({ remote: 'github.com/acme/app', subfolder: 'apps/web' });
    expect(projectLabel('github.com/acme/app#apps/web')).toBe('acme/app › apps/web');
  });

  const folder = (root: string, remotes: Record<string, string>, extra: Partial<FolderFacts> = {}): FolderFacts => ({ root, repoTop: root, subfolder: '', remotes, projectPath: root, ...extra });

  it('matches origin first, then upstream (a fork)', () => {
    const fork = folder('/w/fork', { origin: 'git@github.com:me/app.git', upstream: 'https://github.com/acme/app' });
    expect(candidateIds(fork)).toEqual(['github.com/me/app', 'github.com/acme/app']);
    const original = folder('/w/app', { origin: 'https://github.com/acme/app' });
    expect(matchFolders('github.com/acme/app', [fork, original])).toEqual({ strong: ['/w/app'], fork: ['/w/fork'] });
    expect(matchFolders('github.com/acme/app', [fork])).toEqual({ strong: [], fork: ['/w/fork'] });
  });

  it('finds two clones, and counts a worktree as its repository', () => {
    const a = folder('/w/app', { origin: 'git@github.com:acme/app.git' });
    const b = folder('/x/app-copy', { origin: 'https://github.com/acme/app.git' });
    const worktree = folder('/w/app/.claude/worktrees/x', { origin: 'git@github.com:acme/app.git' }, { repoTop: '/w/app', projectPath: '/w/app' });
    expect(matchFolders('github.com/acme/app', [a, worktree, b]).strong).toEqual(['/w/app', '/x/app-copy']);
  });
});

describe('tokens in synced settings', () => {
  it('takes tokens out of JSON and puts this device’s own back in', () => {
    const mine = JSON.stringify({ mcpServers: { github: { command: 'gh-mcp', env: { GITHUB_TOKEN: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789' } }, docs: { env: { API_KEY: '${DOCS_KEY}' } } } }, null, 2);
    const stripped = stripJson(mine)!;
    expect(stripped.secrets).toEqual([{ pointer: '/mcpServers/github/env/GITHUB_TOKEN', value: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789' }]);
    expect(stripped.text).toContain(SECRET_PLACEHOLDER);
    // A reference to a variable isn't a token.
    expect(stripped.text).toContain('${DOCS_KEY}');
    // Another device with its own token keeps it; one without gets the placeholder, and it is something to fix there.
    const theirs = JSON.stringify({ mcpServers: { github: { command: 'old', env: { GITHUB_TOKEN: 'ghp_ZYXWVUTSRQPONMLKJIHGFEDCBA9876543210' } } } });
    expect(JSON.parse(fillJson(stripped.text, theirs, new Map()).text).mcpServers.github.env.GITHUB_TOKEN).toBe('ghp_ZYXWVUTSRQPONMLKJIHGFEDCBA9876543210');
    expect(fillJson(stripped.text, null, new Map()).missing).toEqual(['/mcpServers/github/env/GITHUB_TOKEN']);
    expect(serverOf('/mcpServers/github/env/GITHUB_TOKEN')).toBe('github');
    // Round trip: what comes in and goes out again is the same item.
    const filled = fillJson(stripped.text, theirs, new Map()).text;
    expect(stripJson(filled)!.text).toBe(stripped.text);
  });

  it('keeps JSON without tokens byte for byte', () => {
    const text = '{"model":"opus",  "theme":"dark"}\n';
    expect(stripJson(text)).toEqual({ text, secrets: [] });
    expect(stripJson('{not json')).toBeNull();
  });

  it('takes tokens out of TOML line by line, inline tables too', () => {
    const toml = ['model = "gpt-5"', '[mcp_servers.linear]', 'command = "npx"', 'env = { LINEAR_API_KEY = "lin_api_abcdefghijklmnop", MODE = "fast" }', 'bearer_token = "abc123456789"', ''].join('\n');
    const stripped = stripToml(toml);
    expect(stripped.secrets.map((s) => s.pointer)).toEqual(['mcp_servers.linear.env.LINEAR_API_KEY', 'mcp_servers.linear.bearer_token']);
    expect(stripped.text).toContain('MODE = "fast"');
    expect(stripped.text).toContain('model = "gpt-5"');
    const filled = fillToml(stripped.text, toml, new Map());
    expect(filled).toEqual({ text: toml, missing: [] });
    expect(fillToml(stripped.text, null, new Map([['mcp_servers.linear.bearer_token', 'kept-in-keychain']])).missing).toEqual(['mcp_servers.linear.env.LINEAR_API_KEY']);
  });
});
