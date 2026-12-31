import { describe, expect, it } from 'vitest';
import { closestSource, levelGroups, matchSources, mcpToolName, readRepos, repoName, reposLine, sentenceRepos, sourceName, sourceTools, sourcesLine, toolGroup, toolsOn, withRepos, type CompanionSource, type SourceTool } from './companionSources.ts';

const GMAIL_TOOLS: SourceTool[] = [
  { name: 'search_threads', description: null, group: toolGroup({ name: 'search_threads', readOnly: true }) },
  { name: 'create_draft', description: null, group: toolGroup({ name: 'create_draft', readOnly: false, destructive: false }) },
  { name: 'send_message', description: null, group: toolGroup({ name: 'send_message' }) },
  { name: 'delete_thread', description: null, group: toolGroup({ name: 'delete_thread', readOnly: false, destructive: true }) },
];

describe('MCP tool grouping', () => {
  it('groups by annotations: read-only is Read, not destructive is Draft, no hints is Act', () => {
    expect(GMAIL_TOOLS.map((t) => [t.name, t.group])).toEqual([
      ['search_threads', 'read'],
      ['create_draft', 'draft'],
      ['send_message', 'act'],
      ['delete_thread', 'act'],
    ]);
    // A name that says it drafts, without hints.
    expect(toolGroup({ name: 'save_draft' })).toBe('draft');
  });
  it('turns groups on by level, and keeps a tool off when you unticked it', () => {
    expect(levelGroups('read')).toEqual(['read']);
    expect(levelGroups('draft')).toEqual(['read', 'draft']);
    expect(toolsOn(GMAIL_TOOLS, 'read').map((t) => t.name)).toEqual(['search_threads']);
    expect(toolsOn(GMAIL_TOOLS, 'draft').map((t) => t.name)).toEqual(['search_threads', 'create_draft']);
    expect(toolsOn(GMAIL_TOOLS, 'act', { delete_thread: false }).map((t) => t.name)).toEqual(['search_threads', 'create_draft', 'send_message']);
  });
});

describe('sourceTools', () => {
  const gmail: CompanionSource = { id: 'g', kind: 'mcp', ref: 'claude.ai Gmail', on: true, level: 'act', notes: '', tools: { delete_thread: false } };
  const serverTools = (s: CompanionSource) => (s.ref === 'claude.ai Gmail' ? GMAIL_TOOLS : []);

  it('gives the base tools and each source’s tools at the lower of its level and the run’s', () => {
    const read = sourceTools([gmail], 'read', serverTools);
    expect(read).toContain('read_notes');
    expect(read).toContain('report_action');
    expect(read).toContain(mcpToolName('claude.ai Gmail', 'search_threads'));
    expect(read).not.toContain(mcpToolName('claude.ai Gmail', 'create_draft'));
    const act = sourceTools([gmail], 'act', serverTools);
    expect(act).toContain('mcp__claude_ai_Gmail__send_message');
    expect(act).not.toContain('mcp__claude_ai_Gmail__delete_thread');
    // A source on Read stays Read, whatever the run.
    expect(sourceTools([{ ...gmail, level: 'read' }], 'act', serverTools)).not.toContain('mcp__claude_ai_Gmail__create_draft');
  });

  it('gives nothing for a source that is off, and a built-in’s own tools', () => {
    expect(sourceTools([{ ...gmail, on: false }], 'act', serverTools).some((t) => t.startsWith('mcp__'))).toBe(false);
    const gh: CompanionSource = { id: 'h', kind: 'builtin', ref: 'github', on: true, level: 'act', notes: '' };
    expect(sourceTools([gh], 'read')).toContain('Bash(gh:read)');
    expect(sourceTools([gh], 'act')).toContain('Bash(gh)');
    const sessions: CompanionSource = { id: 's', kind: 'builtin', ref: 'sessions', on: true, level: 'read', notes: '' };
    expect(sourceTools([sessions], 'act')).not.toContain('start_session');
  });

  it('gives a skill the Skill tool and its shell', () => {
    expect(sourceTools([{ id: 'p', kind: 'skill', ref: 'productive-api', on: true, level: 'read', notes: '' }], 'read')).toEqual(expect.arrayContaining(['Skill', 'Bash']));
  });
});

describe('names and suggestions', () => {
  const options = [
    { kind: 'skill' as const, ref: 'productive-api', name: '/productive-api' },
    { kind: 'skill' as const, ref: 'productive-backlog', name: '/productive-backlog' },
    { kind: 'mcp' as const, ref: 'claude.ai Gmail', name: '@gmail' },
  ];
  it('names sources as Settings writes them', () => {
    expect(sourceName({ kind: 'skill', ref: 'productive-api' })).toBe('/productive-api');
    expect(sourceName({ kind: 'mcp', ref: 'claude.ai Google Calendar' })).toBe('@google-calendar');
    expect(sourceName({ kind: 'builtin', ref: 'github' })).toBe('GitHub');
    expect(sourcesLine(7, 2)).toBe('7 sources · 2 need attention');
    expect(sourcesLine(1, 0)).toBe('1 source');
  });
  it('lists skills for / and servers for @', () => {
    expect(matchSources(options, '/prod').map((o) => o.name)).toEqual(['/productive-api', '/productive-backlog']);
    expect(matchSources(options, '@gm').map((o) => o.name)).toEqual(['@gmail']);
    expect(matchSources(options, 'gm')).toEqual([]);
  });
  it('finds the closest name for one it can’t find', () => {
    expect(closestSource(options, '/productiv')?.name).toBe('/productive-api');
    expect(closestSource(options, '/zzz')).toBeNull();
  });
});

describe('GitHub’s repositories', () => {
  it('reads a repository from what you type or paste', () => {
    for (const text of ['Estruyf/Teleport', ' github.com/estruyf/teleport ', 'https://github.com/estruyf/teleport.git', 'https://github.com/estruyf/teleport/pull/4', 'git@github.com:estruyf/teleport.git']) expect(repoName(text), text).toBe('estruyf/teleport');
    for (const text of ['teleport', 'estruyf/', 'src/app/main.ts', 'https://ghe.example/estruyf/teleport', '../x', 'a b/c']) expect(repoName(text), text).toBeNull();
  });
  it('falls back to its projects for anything it doesn’t know', () => {
    for (const value of [null, undefined, 'all', { reach: 'everything' }]) expect(readRepos(value)).toEqual({ reach: 'projects', names: [] });
    expect(readRepos({ reach: 'named', names: ['Octo/Thing', 'octo/thing', 'nope', 3] })).toEqual({ reach: 'named', names: ['octo/thing'] });
  });
  it('says the setting in short, and adds repositories to it', () => {
    expect(reposLine(undefined)).toBe('Its projects');
    expect(reposLine({ reach: 'named', names: [] })).toBe('Its projects');
    expect(reposLine({ reach: 'named', names: ['a/b', 'c/d'] })).toBe('Its projects + a/b, c/d');
    expect(reposLine({ reach: 'all', names: [] })).toBe('Reads all');
    // Names kept from before don't come back with it.
    expect(withRepos({ reach: 'projects', names: ['old/one'] }, ['a/b'])).toEqual({ reach: 'named', names: ['a/b'] });
    expect(withRepos({ reach: 'all', names: ['c/d'] }, ['a/b'])).toEqual({ reach: 'all', names: ['c/d', 'a/b'] });
  });
  it('finds the repositories a sentence names', () => {
    expect(sentenceRepos('check estruyf/teleport, https://github.com/octo/thing/issues and PRs/issues 24/7.')).toEqual(['estruyf/teleport', 'octo/thing']);
  });
});
