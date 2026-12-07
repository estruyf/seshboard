import { describe, expect, it } from 'vitest';
import { companionScopeCheck, OUT_OF_SCOPE_REASON, SHELL_REASON } from './scopeGuard.ts';

const OWN = '/home/me/.seshboard/companions/c1';
const ROOTS = [OWN, '/work/app'];
const check = (name: string, input: Record<string, unknown>) => companionScopeCheck(name, input, OWN, ROOTS, 'darwin', '/home/me');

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
    expect(check('Read', { file_path: '/work/other/a.ts' })).toEqual(deny);
    expect(check('Read', { file_path: '/work/app/../other/a.ts' })).toEqual(deny);
    expect(check('Read', { file_path: '../../../../work/other/a.ts' })).toEqual(deny);
    expect(check('Read', { file_path: '~/.ssh/config' })).toEqual(deny);
    expect(check('Grep', { pattern: 'x', path: '/work' })).toEqual(deny);
    expect(check('Glob', { pattern: '/work/**/*.ts' })).toEqual(deny);
    expect(check('LS', { path: '/work/application' })).toEqual(deny);
    expect(check('Write', { file_path: '/tmp/x' })).toEqual(deny);
  });

  it('asks on a card for every shell command, also read-only ones', () => {
    expect(check('Bash', { command: 'git status' })).toEqual({ decision: 'ask', reason: SHELL_REASON });
    expect(check('Bash', { command: 'gh repo list estruyf' })).toEqual({ decision: 'ask', reason: SHELL_REASON });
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
