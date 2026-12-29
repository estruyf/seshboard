import { describe, expect, it } from 'vitest';
import type { CommandRun } from '../transcript/commandRuns.ts';
import type { DisplayItem } from '../transcript/displayItems.ts';
import { accessLimit, folderDetail, siteDetail, siteRows, siteText, usingNow } from './accessModel.ts';

const call = (id: string, name: string, input: unknown, done = false): DisplayItem => ({ kind: 'tool', key: id, id, at: 1, name, input, inputTruncated: false, result: done ? { text: 'ok', isError: false, truncated: false, images: [], at: 2 } as never : null, subagent: false });
const run = (over: Partial<CommandRun>): CommandRun => ({ item: null, startedAt: 1, taskId: 't1', kind: 'shell', command: 'npm run dev', what: 'Start the dev server', outputFile: null, state: 'running', exitCode: null, summary: null, endedAt: null, ...over });
const now = { working: true, waiting: new Set<string>(), commands: [], cwd: '/w/app' };

describe('usingNow', () => {
  it('lists the calls without a result, by kind, with what the label leaves out', () => {
    const rows = usingNow(
      [
        call('a', 'Read', { file_path: '/w/app/src/a.ts' }, true),
        call('b', 'Read', { file_path: '/w/app/src/b.ts' }),
        call('c', 'Bash', { command: 'npm test', description: 'Run the tests' }),
        call('d', 'mcp__github__create_issue', { title: 'x' }),
        call('e', 'mcp__browser__open', { url: 'http://localhost:3000/' }),
        call('f', 'Agent', { description: 'Look at the engine' }),
      ],
      now,
    );
    expect(rows.map((r) => [r.key, r.kind])).toEqual([['b', 'file'], ['c', 'command'], ['d', 'tool'], ['e', 'web'], ['f', 'agent']]);
    expect(rows[0]).toMatchObject({ label: 'Reading src/b.ts', detail: null, state: 'running' });
    expect(rows[1]).toMatchObject({ label: 'Running the tests', detail: 'npm test' });
    expect(rows[2]!.detail).toBe('github · create_issue');
  });

  it('says which call waits for your answer', () => {
    expect(usingNow([call('a', 'Bash', { command: 'rm x' })], { ...now, waiting: new Set(['a']) })[0]!.state).toBe('waiting');
  });

  it('counts a call cut short as nothing once the turn is over, but keeps commands in the background', () => {
    const rows = usingNow([call('a', 'Bash', { command: 'npm test' })], { ...now, working: false, commands: [run({}), run({ taskId: 't2', state: 'completed' })] });
    expect(rows).toEqual([{ key: 'task:t1', kind: 'command', label: 'Start the dev server', detail: 'npm run dev', state: 'background' }]);
  });
});

describe('sites and folders', () => {
  it('shows a site once per place it was allowed, and says when scripts may run there too', () => {
    const site = 'https://app.example.com';
    const rows = siteRows([{ site, kind: 'site', from: 'project' }, { site, kind: 'scripts', from: 'project' }, { site, kind: 'site', from: 'session' }, { site: '*', kind: 'site', from: 'project' }]);
    expect(rows.map((r) => [siteText(r.site), siteDetail(r), r.entries.length])).toEqual([
      ['app.example.com', 'Scripts too · Always in this project', 2],
      ['app.example.com', 'This session only', 1],
      ['Any web site', 'Always in this project', 1],
    ]);
  });

  it('says what a folder allows and who gave it', () => {
    expect(folderDetail({ path: '/docs', can: 'read', from: 'session' })).toBe('Reads without asking · This session only');
    expect(folderDetail({ path: '/docs', can: 'folder', from: 'project' })).toBe("Like its own folder · The project's settings");
  });
});

describe('accessLimit', () => {
  it('never promises that the list is everything', () => {
    expect(accessLimit({ agent: 'Claude', mode: 'default', sandbox: false })).toEqual({ level: 'note', text: "This is what Claude's own tools can use. A command it runs can reach everything your account can." });
    expect(accessLimit({ agent: 'Codex', mode: null, sandbox: null }).text).toContain('Codex');
    expect(accessLimit({ agent: 'Claude', mode: 'bypassPermissions', sandbox: false }).level).toBe('caution');
    expect(accessLimit({ agent: 'Claude', mode: 'default', sandbox: true }).text).toContain('sandbox is on');
  });
});
