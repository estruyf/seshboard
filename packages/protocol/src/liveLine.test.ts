import { describe, expect, it } from 'vitest';
import { liveLine, liveStepOf, shortPath } from './liveLine.ts';

const line = (name: string, input: unknown) => liveLine({ step: liveStepOf(name, input) });

describe('liveLine', () => {
  it('says edits, writes and reads with the file and its folder', () => {
    expect(line('Edit', { file_path: '/Users/me/acme/src/sso/redirect.ts' })).toBe('Editing sso/redirect.ts');
    expect(line('MultiEdit', { file_path: '/r/a.ts' })).toBe('Editing r/a.ts');
    expect(line('Write', { file_path: 'C:\\code\\acme\\docs\\sso.md' })).toBe('Writing docs/sso.md');
    expect(line('Read', { file_path: '/r/sso/state.ts' })).toBe('Reading sso/state.ts');
  });

  it('says a listing as listing, not working', () => {
    expect(line('LS', { path: '/r/sso' })).toBe('Listing r/sso');
    expect(line('LS', {})).toBe('Listing');
  });

  it('keeps a long path to its last two parts', () => {
    expect(shortPath('/a/very/long/path/to/some/deeply/nested/folder/file.ts')).toBe('folder/file.ts');
    expect(shortPath('file.ts')).toBe('file.ts');
  });

  it('says a command in code, cut at 40 characters', () => {
    expect(line('Bash', { command: 'npm test' })).toBe('Running `npm test`');
    expect(line('Bash', { command: 'npx vitest run apps/ui/src/components/companions/jobThread.test.ts' })).toBe('Running `npx vitest run apps/ui/src/components/co…`');
    expect(line('Bash', { command: 'git status\ngit diff' })).toBe('Running `git status`');
  });

  it('says searches and subagents', () => {
    expect(line('Grep', { pattern: 'redirectUrl' })).toBe('Searching for redirectUrl');
    expect(line('WebSearch', { query: 'oauth state param' })).toBe('Searching for oauth state param');
    expect(line('Task', { subagent_type: 'Explore', description: 'Find the callers' })).toBe('Asking Explore');
    expect(line('Agent', {})).toBe('Asking an agent');
  });

  it('says the question’s first line while it waits for you', () => {
    expect(liveLine({ step: liveStepOf('Edit', { file_path: '/r/a.ts' }), question: 'Push to dev?\nOr a PR?' })).toBe('Push to dev?');
  });

  it('says Working for anything else, and between calls', () => {
    expect(line('mcp__seshboard__read_session', { session: 'x' })).toBe('Working');
    expect(liveLine({ step: null })).toBe('Working');
    expect(liveLine({})).toBe('Working');
  });

  it('keeps only the target of a call', () => {
    expect(liveStepOf('Edit', { file_path: '/r/a.ts', old_string: 'x'.repeat(5_000) })).toEqual({ tool: 'Edit', file: '/r/a.ts' });
  });
});
