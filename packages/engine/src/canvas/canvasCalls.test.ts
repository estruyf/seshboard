import { describe, expect, it } from 'vitest';
import type { CompanionSession, LaterDraft } from '@seshboard/protocol';
import { CANVAS_NOTIFY_GAP_MS, CanvasCalls, CanvasCallError, canvasSessions, type CanvasCallsDeps } from './canvasCalls.ts';

const session = (id: string, over: Partial<CompanionSession> = {}): CompanionSession => ({ id, title: `Session ${id}`, cwd: '/code/blog', projectRoot: '/code/blog', branch: 'main', status: 'idle', updatedAt: 1, inApp: true, ...over });
const SESSIONS = [
  session('a', { status: 'needs-you', branch: 'fix/1', updatedAt: 3 }),
  session('b', { status: 'working', cwd: '/code/blog-wt/feat', branch: 'feat', updatedAt: 5 }),
  session('c', { projectRoot: '/code/api', cwd: '/code/api', updatedAt: 4 }),
];
const repoOf = (root: string) => (root === '/code/blog' ? 'me/blog' : null);

function setup(over: Partial<CanvasCallsDeps> = {}) {
  let now = 1_000_000;
  let answer = true;
  const asked: unknown[][] = [];
  const started: Array<{ draft: LaterDraft; title: string | null }> = [];
  const shown: string[] = [];
  const files: Array<[string, number | null]> = [];
  const notices: Array<{ name: string; title: string; body: string }> = [];
  const deps: CanvasCallsDeps = {
    sessions: () => SESSIONS,
    repoOf,
    prsOf: () => [],
    showSession: (_folder, _id, sessionId) => void shown.push(sessionId),
    openFile: async (path, line) => void files.push([path, line]),
    profiles: () => [
      { id: 'p1', name: 'Work' },
      { id: 'p2', name: 'Copilot' },
    ],
    hasProfile: (id) => id === 'p1' || id === 'p2',
    defaultProfile: () => 'p1',
    planUsage: async (id) => (id === 'p1' ? { usage: { fetchedAt: 9, limits: [{ kind: 'session', percent: 40, resetsAt: 99, scope: null, severity: 'normal', group: 'x', isActive: true } as never] }, error: null } : null),
    tokens: (profileId, params) => ({ profileId, ...params }),
    activity: async (params) => [params],
    notify: (_folder, _id, name, title, body) => void notices.push({ name, title, body }),
    timeZone: () => 'Europe/Brussels',
    now: () => now,
    projectByRepo: (repo) => (repo === 'me/blog' ? '/code/blog' : null),
    projectRoot: (folder) => (folder.startsWith('/code/api') ? '/code/api' : '/code/blog'),
    projectName: (root) => root.split('/').at(-1)!,
    pullRequest: async (_repo, number) => (number === 7 ? { title: 'Add a post', branch: 'feat/post', fork: false } : null),
    askStart: async (_caller, plans) => {
      asked.push(plans);
      return answer;
    },
    start: async (draft, title) => {
      started.push({ draft, title });
      if (draft.cwd === '/code/api') throw new Error('No room');
      return `s${started.length}`;
    },
    ...over,
  };
  const calls = new CanvasCalls(deps);
  const caller = { id: '~prs', folder: '/code/blog', name: 'PRs' };
  return { calls, caller, shown, files, notices, asked, started, say: (yes: boolean) => void (answer = yes), tick: (ms: number) => void (now += ms) };
}

describe('host.companions', () => {
  it('lists your companions here, and none without them', async () => {
    const nova = { id: 'c1', name: 'Nova', paused: false, projects: null };
    const atlas = { id: 'c2', name: 'Atlas', paused: true, projects: ['/code/blog'] };
    const { calls, caller } = setup({ companions: () => [nova, atlas] });
    // Only the ones its settings.json attaches, by name in any case or by id.
    expect(await calls.run({ ...caller, companions: ['nova'] }, 'companions', null)).toEqual([nova]);
    expect(await calls.run({ ...caller, companions: ['c2', 'Juno'] }, 'companions', null)).toEqual([atlas]);
    expect(await calls.run(caller, 'companions', null)).toEqual([]);
    const without = setup();
    expect(await without.calls.run({ ...without.caller, companions: ['Nova'] }, 'companions', null)).toEqual([]);
  });
});

describe('host.sessions', () => {
  it('lists the sessions newest first, with their repository and pull requests', () => {
    const prs = (id: string) => (id === 'b' ? [{ repo: 'me/blog', number: 7, url: 'https://github.com/me/blog/pull/7', state: 'open' as const }] : []);
    expect(canvasSessions(SESSIONS, {}, repoOf, prs).map((s) => [s.id, s.repo, s.pullRequests.map((pr) => pr.number)])).toEqual([
      ['b', 'me/blog', [7]],
      ['c', null, []],
      ['a', 'me/blog', []],
    ]);
  });

  it('narrows by repository, folder, branch and status', () => {
    const ids = (filter: Parameters<typeof canvasSessions>[1]) => canvasSessions(SESSIONS, filter, repoOf).map((s) => s.id);
    expect(ids({ repo: 'ME/Blog' })).toEqual(['b', 'a']);
    expect(ids({ folder: '/code/api' })).toEqual(['c']);
    // A worktree's folder lists the session that works there.
    expect(ids({ folder: '/code/blog-wt/feat' })).toEqual(['b']);
    expect(ids({ branch: 'fix/1' })).toEqual(['a']);
    expect(ids({ status: ['needs-you', 'working'] })).toEqual(['b', 'a']);
  });

  it('refuses a filter it cannot read, and says what is wrong', async () => {
    const { calls, caller } = setup();
    await expect(calls.run(caller, 'sessions', { repo: 'not a repo' })).rejects.toThrow(/host\.sessions: repo/);
    await expect(calls.run(caller, 'sessions', { status: ['busy'] })).rejects.toBeInstanceOf(CanvasCallError);
  });
});

describe('the calls that act', () => {
  it('shows a session that is listed, and refuses one that is not', async () => {
    const { calls, caller, shown } = setup();
    await calls.run(caller, 'showSession', { sessionId: 'b' });
    expect(shown).toEqual(['b']);
    await expect(calls.run(caller, 'showSession', { sessionId: 'zz' })).rejects.toThrow(/no session zz/);
  });

  it('shows a session on the phone you just tapped the canvas on, when that phone has it', async () => {
    const { calls, caller, shown, tick } = setup({ companionOf: (id) => (id === 'c' ? 'coach' : null) });
    const onPhone: string[] = [];
    const actor = { device: { id: 'd1', name: 'iPhone' }, ask: async () => 'no' as const, reaches: ({ id }: { id: string }) => id === 'coach' || id === 'a', showSession: (_folder: string, _id: string, sessionId: string) => void onPhone.push(sessionId) };
    const touched = { at: 1_000_000, actor };
    await calls.run({ ...caller, touched }, 'showSession', { sessionId: 'a' });
    // A companion's chat, by the companion.
    await calls.run({ ...caller, touched }, 'showSession', { sessionId: 'c' });
    await expect(calls.run({ ...caller, touched }, 'showSession', { sessionId: 'b' })).rejects.toThrow(/iPhone can't open/);
    expect([onPhone, shown]).toEqual([['a', 'c'], []]);
    tick(30_001);
    await calls.run({ ...caller, touched }, 'showSession', { sessionId: 'a' });
    expect(shown).toEqual(['a']);
  });

  it('opens a file from the canvas folder, at most five in ten seconds', async () => {
    const { calls, caller, files, tick } = setup();
    await calls.run(caller, 'openFile', { path: 'notes/a.md', line: 3 });
    await calls.run(caller, 'openFile', { path: '/code/blog/b.md' });
    expect(files[0]?.[0].replace(/\\/g, '/')).toBe('/code/blog/notes/a.md');
    expect(files.map(([, line]) => line)).toEqual([3, null]);
    for (let i = 0; i < 3; i++) await calls.run(caller, 'openFile', { path: 'c.md' });
    await expect(calls.run(caller, 'openFile', { path: 'c.md' })).rejects.toThrow(/5 files in 10 seconds/);
    tick(10_000);
    await calls.run(caller, 'openFile', { path: 'c.md' });
  });

  it('notifies once a minute and ten times an hour at most', async () => {
    const { calls, caller, notices, tick } = setup();
    await calls.run(caller, 'notify', { title: 'Two pull requests need you' });
    expect(notices).toEqual([{ name: 'PRs', title: 'Two pull requests need you', body: '' }]);
    await expect(calls.run(caller, 'notify', { title: 'Again' })).rejects.toThrow(/one notification a minute/);
    for (let i = 0; i < 9; i++) {
      tick(CANVAS_NOTIFY_GAP_MS);
      await calls.run(caller, 'notify', { title: `n${i}`, body: 'b' });
    }
    tick(CANVAS_NOTIFY_GAP_MS);
    await expect(calls.run(caller, 'notify', { title: 'Eleventh' })).rejects.toThrow(/10 notifications an hour/);
    await expect(calls.run(caller, 'notify', { title: '   ' })).rejects.toThrow(/host\.notify: title/);
  });
});

describe('the stats', () => {
  it('gives each profile with a plan its usage, and leaves out one without', async () => {
    const { calls, caller } = setup();
    expect(await calls.run(caller, 'usage', null)).toEqual([{ profile: { id: 'p1', name: 'Work' }, usage: { fetchedAt: 9, limits: [{ kind: 'session', percent: 40, resetsAt: 99, scope: null, severity: 'normal' }] }, error: null }]);
  });

  it('reads tokens for the default profile or a named one, in this computer’s time zone', async () => {
    const { calls, caller } = setup();
    expect(await calls.run(caller, 'tokens', { period: 'week' })).toEqual({ profileId: 'p1', period: 'week', groupBy: 'session', model: null, timeZone: 'Europe/Brussels' });
    expect(await calls.run(caller, 'tokens', { period: 'day', groupBy: 'model', profile: 'p2' })).toMatchObject({ profileId: 'p2', groupBy: 'model' });
    await expect(calls.run(caller, 'tokens', { period: 'day', profile: 'nobody' })).rejects.toThrow(/no profile nobody/);
    await expect(calls.run(caller, 'tokens', { period: 'year' })).rejects.toThrow(/host\.tokens: period/);
  });

  it('reads activity over local days', async () => {
    const { calls, caller } = setup();
    expect(await calls.run(caller, 'activity', { from: '2026-11-01', to: '2026-11-07' })).toEqual([{ from: '2026-11-01', to: '2026-11-07', git: true, timeZone: 'Europe/Brussels' }]);
    await expect(calls.run(caller, 'activity', { from: '2026-11-07', to: '2026-11-01' })).rejects.toThrow(/from is after to/);
  });

  it('says so for a call this Seshboard does not know', async () => {
    const { calls, caller } = setup();
    await expect(calls.run(caller, 'teleport', null)).rejects.toThrow('This Seshboard has no host.teleport. Update Seshboard to use it.');
  });
});

describe('host.startSessions', () => {
  const onScreen = { id: '~prs', folder: '/code/blog', name: 'PRs', onScreen: true, session: { profileId: 'p2', model: 'sonnet', effort: null, workspace: null, permissionMode: 'acceptEdits' as const, instructions: 'Keep it short.' } };

  it('asks first, then starts each, a pull request in a worktree on its branch, with the canvas session settings', async () => {
    const { calls, asked, started } = setup();
    const results = await calls.run(onScreen, 'startSessions', {
      starts: [
        { text: 'Review this pull request.', pullRequest: { repo: 'me/blog', number: 7 }, title: 'Review #7' },
        { text: 'Look at the API.\nThen report.', target: { folder: '/code/api/src' } },
      ],
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toEqual([
      { cwd: '/code/blog', projectName: 'blog', text: 'Review this pull request.', title: 'Review #7', pullRequest: { repo: 'me/blog', number: 7, title: 'Add a post', branch: 'feat/post', fork: false } },
      { cwd: '/code/api', projectName: 'api', text: 'Look at the API.\nThen report.', title: null, pullRequest: null },
    ]);
    expect(started[0]?.draft).toMatchObject({ cwd: '/code/blog', prompt: 'Review this pull request.\n\nKeep it short.', workspace: 'worktree', pullRequest: { number: 7, repo: 'me/blog', branch: 'feat/post', fork: false }, profileId: 'p2', model: 'sonnet', permissionMode: 'acceptEdits' });
    expect(started[0]?.title).toBe('Review #7');
    expect(started[1]?.draft).toMatchObject({ cwd: '/code/api', workspace: 'current', pullRequest: null });
    // One that fails says why; the others still start.
    expect(results).toEqual([
      { sessionId: 's1', error: null },
      { sessionId: null, error: 'No room' },
    ]);
  });

  it('starts nothing when you say no, when the canvas is not on screen, or when a start cannot work', async () => {
    const { calls, caller, started, asked, say } = setup();
    say(false);
    await expect(calls.run(onScreen, 'startSessions', { starts: [{ text: 'Go' }] })).rejects.toThrow('host.startSessions: the user did not start them.');
    await expect(calls.run(caller, 'startSessions', { starts: [{ text: 'Go' }] })).rejects.toThrow(/must be on screen/);
    await expect(calls.run(onScreen, 'startSessions', { starts: [{ text: 'Go' }, { text: 'Go', target: { repo: 'me/elsewhere' } }] })).rejects.toThrow(/me\/elsewhere is not one of your projects/);
    await expect(calls.run(onScreen, 'startSessions', { starts: [{ text: 'Go', pullRequest: { repo: 'me/blog', number: 8 } }] })).rejects.toThrow(/couldn't read me\/blog#8/);
    await expect(calls.run(onScreen, 'startSessions', { starts: Array.from({ length: 11 }, () => ({ text: 'Go' })) })).rejects.toThrow(/host\.startSessions: starts/);
    expect(asked).toHaveLength(1);
    expect(started).toEqual([]);
  });
});
