import { describe, expect, it } from 'vitest';
import type { ProjectInfo } from '@seshboard/protocol/client';
import type { MenuBarRow } from '../menuBar/menuBarModel.ts';
import type { ProjectActivity } from '../newSession/projectTiles.ts';
import {
  backspaceAtStart,
  changedOptions,
  EMPTY_FIELD,
  companionPlaceholder,
  companionSend,
  companionsFor,
  companionTokenLabel,
  pickCompanion,
  sentLine,
  escapeStep,
  firstLine,
  moveActive,
  optionsSource,
  pickProject,
  quickStartProjects,
  quickStartSections,
  QUESTION_ROW,
  quickActions,
  lastSession,
  quickListSection,
  firstActive,
  pointerMoved,
  startProblem,
  tokenLabel,
  whereLabel,
  companionReach,
  companionStateLine,
  orderCompanions,
  COMPANIONS_SHOWN,
  type QuickCompanion,
  type QuickOptions,
  type QuickRow,
} from './quickStartModel.ts';

const NOW = 1_700_000_000_000;
const HOUR = 3_600_000;

function project(root: string, name: string, extra: Partial<ProjectInfo> = {}): ProjectInfo {
  return {
    root,
    name,
    nameSource: 'folder',
    icon: null,
    iconSource: null,
    added: true,
    exists: true,
    order: null,
    defaults: { model: null, effort: null, permissionMode: null, workspace: null, baseRef: null, branch: null, defaultBranch: null },
    profileId: null,
    sessionCount: 1,
    lastActivity: null,
    ...extra,
  } as ProjectInfo;
}

const projects = new Map<string, ProjectInfo>([
  ['/p/seshboard', project('/p/seshboard', 'seshboard', { lastActivity: NOW - HOUR, order: 2 })],
  ['/p/demo-time', project('/p/demo-time', 'vscode-demo-time', { lastActivity: NOW - 3 * HOUR, order: 0 })],
  ['/p/worklog', project('/p/worklog', 'worklog-web', { lastActivity: NOW - 2 * HOUR, order: 1 })],
  ['/p/gone', project('/p/gone', 'gone', { exists: false, lastActivity: NOW })],
  ['/p/known', project('/p/known', 'known only', { added: false, lastActivity: NOW })],
]);
const activity = new Map<string, ProjectActivity>([['/p/demo-time', { needsYou: 0, working: 1, open: 1, lastActivity: NOW - 3 * HOUR }]]);
const branches = new Map<string, string | null>([
  ['/p/seshboard', 'dev'],
  ['/p/demo-time', 'main'],
]);
const list = (order: 'recent' | 'yours', filter = '') => quickStartProjects({ projects, activity, branches, order, filter, home: null, now: NOW });

describe('the project list', () => {
  it('lists your projects that are there, in New session’s order', () => {
    expect(list('recent').map((p) => p.name)).toEqual(['seshboard', 'worklog-web', 'vscode-demo-time']);
    expect(list('yours').map((p) => p.name)).toEqual(['vscode-demo-time', 'worklog-web', 'seshboard']);
  });

  it('says the branch and what is going on', () => {
    const [seshboard, , demo] = list('recent');
    expect(seshboard!.meta).toBe('dev · Idle · 1h');
    expect(demo).toMatchObject({ meta: 'main · 1 working', tone: 'working' });
  });

  it('filters by what was typed, best match first', () => {
    expect(list('recent', 'wl').map((p) => p.name)).toEqual(['worklog-web']);
    expect(list('recent', 'zzz')).toEqual([]);
  });
});

describe('the sections', () => {
  const waiting = { id: 's1', section: 'needs-you', title: 'Fix scroll', detail: 'Wants to run npm test' } as MenuBarRow;
  const working = { id: 's2', section: 'working', title: 'Busy', detail: '' } as MenuBarRow;
  const projectsShown = list('recent');

  it('shows Needs you, Projects with ⌘1–⌘9, and More', () => {
    const sections = quickStartSections({ needsYou: [waiting, working], showNeedsYou: true, projects: projectsShown, filter: '', questions: true });
    expect(sections.map((s) => s.id)).toEqual(['needs-you', 'projects', 'more']);
    expect(sections[0]!.rows).toHaveLength(1);
    expect(sections[1]!.rows.map((r) => (r.kind === 'project' ? r.number : null))).toEqual([1, 2, 3]);
  });

  it('numbers only the first nine', () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ ...projectsShown[0]!, root: `/p/${i}` }));
    const rows = quickStartSections({ needsYou: [], showNeedsYou: true, projects: many, filter: '', questions: false })[0]!.rows;
    expect(rows.map((r) => (r.kind === 'project' ? r.number : 'x'))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, null, null]);
  });

  it('leaves out Needs you when it is off, or while typing; Quick question only when it matches', () => {
    expect(quickStartSections({ needsYou: [waiting], showNeedsYou: false, projects: projectsShown, filter: '', questions: true }).map((s) => s.id)).toEqual(['projects', 'more']);
    const question = quickStartSections({ needsYou: [waiting], showNeedsYou: true, projects: [], filter: 'qq', questions: true });
    expect(question.map((s) => s.id)).toEqual(['results']);
    expect(question[0]!.rows.map((r) => r.kind)).toEqual(['question']);
    expect(quickStartSections({ needsYou: [waiting], showNeedsYou: true, projects: [], filter: 'seshb', questions: true })).toEqual([]);
  });

  it('lists Open Seshboard, the last session, and Working and To review when they have sessions', () => {
    expect(quickActions({ canShoot: true, attached: 0 }).map((a) => a.id)).toEqual(['screenshot', 'open-app']);
    const all = quickActions({ canShoot: false, attached: 0, last: { id: 's1', title: 'Fix the build', project: 'seshboard' }, working: 2, review: 1 });
    expect(all.map((a) => [a.id, a.detail])).toEqual([
      ['open-app', 'Bring its window to the front'],
      ['last-session', 'Fix the build · seshboard'],
      ['working', '2 working'],
      ['review', '1 to review'],
    ]);
    expect(all[1]!.sessionId).toBe('s1');
  });

  it('picks the last session on this computer that is not done', () => {
    const row = (id: string, updatedAt: number, extra: object = {}) => ({ id, title: id, projectRoot: '/p', updatedAt, archivedAt: null, ...extra });
    expect(lastSession([row('a', 1), row('b', 3), row('c', 2)])?.id).toBe('b');
    expect(lastSession([row('a', 1), row('b', 3, { archivedAt: 5 }), row('c', 4, { remote: { computer: 'x' } })])?.id).toBe('a');
    expect(lastSession([])).toBeNull();
  });

  it('lists the sessions of Working or To review, filtered by what was typed', () => {
    const session = (id: string, title: string) => ({ ...waiting, id, title, section: 'working' as const });
    const sessions = [session('a', 'Tidy the changelog'), session('b', 'Fix the smoke test')];
    expect(quickListSection('working', sessions, '')[0]!.rows.map((r) => r.id)).toEqual(['session:a', 'session:b']);
    expect(quickListSection('working', sessions, 'smoke')[0]!.rows.map((r) => r.id)).toEqual(['session:b']);
    expect(quickListSection('review', sessions, 'zzqx')).toEqual([]);
  });

  it('offers another screenshot and Remove all images once images are attached', () => {
    expect(quickActions({ canShoot: true, attached: 2 }).map((a) => [a.label, a.detail])).toEqual([
      ['Take another screenshot', 'Add it to the others'],
      ['Remove all images', '2 attached'],
    ]);
    expect(quickActions({ canShoot: false, attached: 1 }).map((a) => a.id)).toEqual(['clear-images']);
    expect(quickActions({ canShoot: false, attached: 0 }).map((a) => a.id)).toEqual(['open-app']);
  });

  it('orders the actions by use, with a tie in the usual order', () => {
    const order = (scores: Record<string, number>) => quickActions({ canShoot: true, attached: 0, working: 1, review: 1, scores }).map((a) => a.id);
    expect(order({})).toEqual(['screenshot', 'open-app', 'working', 'review']);
    expect(order({ review: 3, working: 0.5 })).toEqual(['review', 'working', 'screenshot', 'open-app']);
    // An action not on screen now (no last session) doesn't take a place.
    expect(order({ 'last-session': 9, 'open-app': 1 })).toEqual(['open-app', 'screenshot', 'working', 'review']);
  });

  it('keeps Open Finder folder first whatever is used most, and the image actions as they are', () => {
    const finder = { path: '/Users/me/app', shown: '~/app' };
    expect(quickActions({ canShoot: true, attached: 0, finder, scores: { 'open-app': 5 } }).map((a) => a.id)).toEqual(['finder', 'open-app', 'screenshot']);
    expect(quickActions({ canShoot: true, attached: 1, scores: { 'clear-images': 5 } }).map((a) => a.id)).toEqual(['screenshot', 'clear-images']);
  });

  it('puts Open Finder folder first when the shortcut was pressed over Finder', () => {
    const finder = { path: '/Users/me/app', shown: '~/app' };
    const actions = quickActions({ canShoot: true, attached: 0, finder });
    expect(actions.map((a) => a.id)).toEqual(['finder', 'screenshot', 'open-app']);
    expect(actions[0]).toMatchObject({ label: 'Open Finder folder', detail: '~/app', folder: '/Users/me/app' });
    // With images attached, the actions are only about them.
    expect(quickActions({ canShoot: true, attached: 1, finder }).map((a) => a.id)).not.toContain('finder');
  });

  it('puts Actions first while nothing is typed', () => {
    const QUICK_ACTIONS = quickActions({ canShoot: true, attached: 0 });
    const all = quickStartSections({ actions: QUICK_ACTIONS, needsYou: [waiting], showNeedsYou: true, projects: projectsShown, filter: '', questions: true });
    expect(all.map((s) => s.id)).toEqual(['actions', 'needs-you', 'projects', 'more']);
  });

  describe('while typing', () => {
    const QUICK_ACTIONS = quickActions({ canShoot: true, attached: 0 });
    const results = (filter: string, projects = list('recent', filter)) => {
      const sections = quickStartSections({ actions: QUICK_ACTIONS, needsYou: [waiting], showNeedsYou: true, projects, filter, questions: true });
      expect(sections.map((s) => s.id)).toEqual(sections.length ? ['results'] : []);
      return sections.flatMap((s) => s.rows);
    };
    const name = (row: QuickRow) => (row.kind === 'action' ? row.action.label : row.kind === 'project' ? row.project.name : row.kind === 'question' ? QUESTION_ROW.label : row.id);

    it('lists actions, projects and Quick question in one list, the best match first', () => {
      // The project that matched loosely by its path came first before.
      const playwright = new Map([['/Users/me/Developer/projects/playwright-github-actions-reporter', project('/Users/me/Developer/projects/playwright-github-actions-reporter', 'playwright-github-actions-reporter', { lastActivity: NOW - HOUR })]]);
      const loose = quickStartProjects({ projects: playwright, activity, branches, order: 'recent', filter: 'scree', home: '/Users/me', now: NOW });
      expect(loose).toHaveLength(1);
      expect(results('scree', loose).map(name)).toEqual(['Take a screenshot', 'playwright-github-actions-reporter']);
      expect(name(results('quick')[0]!)).toBe('Quick question');
      expect(name(results('question')[0]!)).toBe('Quick question');
      expect(name(results('wl')[0]!)).toBe('worklog-web');
      expect(name(results('seshb')[0]!)).toBe('seshboard');
    });

    it('a project scored higher than an action stays above it, with ⌘ numbers in the order listed', () => {
      const rows = results('se');
      const projects = rows.filter((r) => r.kind === 'project');
      expect(projects.map((r) => (r.kind === 'project' ? r.number : null))).toEqual(projects.map((_, i) => i + 1));
    });

    it('keeps only what matches', () => {
      expect(results('xyzq')).toEqual([]);
      expect(results('screen').map((r) => r.kind)).not.toContain('project');
    });
  });

  it('starts on the first row: the best match while typing, the first project once something is attached', () => {
    const QUICK_ACTIONS = quickActions({ canShoot: true, attached: 0 });
    const rows = quickStartSections({ actions: QUICK_ACTIONS, needsYou: [], showNeedsYou: true, projects: projectsShown, filter: '', questions: true }).flatMap((s) => s.rows);
    expect(firstActive(rows, { typed: false, attached: false })).toBe(0);
    expect(rows[firstActive(rows, { typed: false, attached: true })]!.kind).toBe('project');
    expect(firstActive(rows, { typed: true, attached: false })).toBe(0);
    expect(firstActive(rows, { typed: true, attached: true })).toBe(0);
    expect(firstActive(rows.filter((r) => r.kind !== 'project'), { typed: false, attached: true })).toBe(0);
  });

  it('selects a row under the pointer only once the pointer moves, not when the panel opens under it', () => {
    const rest = { x: 960, y: 600 };
    expect(pointerMoved(null, rest)).toBe(false);
    expect(pointerMoved(rest, { ...rest })).toBe(false);
    expect(pointerMoved(rest, { x: 960, y: 601 })).toBe(true);
  });

  it('moves with ↑ and ↓, staying at the ends', () => {
    expect(moveActive(3, 0, 'ArrowDown')).toBe(1);
    expect(moveActive(3, 2, 'ArrowDown')).toBe(2);
    expect(moveActive(3, 0, 'ArrowUp')).toBe(0);
    expect(moveActive(3, 1, 'End')).toBe(2);
    expect(moveActive(0, 0, 'ArrowDown')).toBe(-1);
  });
});

describe('the token', () => {
  it('takes the place of the query, and the field takes the task', () => {
    const picked = pickProject({ ...EMPTY_FIELD, query: 'sesh' }, '/p/seshboard');
    expect(picked).toEqual({ project: '/p/seshboard', companion: null, query: '', task: '' });
  });

  it('goes with ⌫ at the start, keeping the task for when a project is picked again', () => {
    const field = { project: '/p/seshboard', companion: null, query: '', task: 'Fix it' };
    expect(backspaceAtStart(field, { start: 0, end: 0 })).toEqual({ project: null, companion: null, query: '', task: 'Fix it' });
    expect(pickProject(backspaceAtStart(field, { start: 0, end: 0 })!, '/p/worklog').task).toBe('Fix it');
  });

  it('stays when the caret is not at the start, or text is selected', () => {
    const field = { project: '/p/seshboard', companion: null, query: '', task: 'Fix it' };
    expect(backspaceAtStart(field, { start: 3, end: 3 })).toBeNull();
    expect(backspaceAtStart(field, { start: 0, end: 3 })).toBeNull();
    expect(backspaceAtStart(EMPTY_FIELD, { start: 0, end: 0 })).toBeNull();
  });

  it('is announced with how to change it', () => {
    expect(tokenLabel('seshboard')).toBe('Project: seshboard. Backspace to change.');
  });
});

describe('Esc', () => {
  const field = (extra: Partial<typeof EMPTY_FIELD> = {}) => ({ ...EMPTY_FIELD, ...extra });

  it('goes back one step at a time: the task, out of the project, then the typed text, then the panel', () => {
    expect(escapeStep({ done: false, list: false, field: field({ project: '/p/seshboard', task: 'Fix it' }) })).toBe('clear-task');
    expect(escapeStep({ done: false, list: false, field: field({ project: '/p/seshboard' }) })).toBe('unpick');
    expect(escapeStep({ done: false, list: false, field: field({ query: 'sesh' }) })).toBe('clear-query');
    expect(escapeStep({ done: false, list: false, field: field() })).toBe('close');
  });

  it('leaves a list before it clears what was typed in it', () => {
    expect(escapeStep({ done: false, list: true, field: field({ query: 'zz' }) })).toBe('leave-list');
    expect(escapeStep({ done: false, list: true, field: field() })).toBe('leave-list');
  });

  it('closes the confirmation after a start', () => {
    expect(escapeStep({ done: true, list: false, field: field({ query: 'sesh' }) })).toBe('close');
  });
});

describe('the options', () => {
  const defaults: QuickOptions = { profileId: 'personal', model: 'opus', effort: 'high', permissionMode: 'default', workspace: 'current' };

  it('count as changed only where they differ from the project’s defaults', () => {
    expect(changedOptions(defaults, { ...defaults })).toEqual([]);
    expect(changedOptions(defaults, { ...defaults, model: 'sonnet', workspace: 'worktree' })).toEqual(['model', 'workspace']);
    expect(changedOptions(defaults, { ...defaults, profileId: 'work' })).toEqual(['profileId']);
  });

  it('say where they come from', () => {
    expect(optionsSource(false, 'seshboard')).toBe('From seshboard’s defaults');
    expect(optionsSource(true, 'seshboard')).toBe('Changed for this session');
  });

  it('name where it runs', () => {
    expect(whereLabel('current', 'dev')).toBe('dev, this folder');
    expect(whereLabel('current', null)).toBe('This folder');
    expect(whereLabel('worktree', 'dev')).toBe('New worktree');
  });
});

describe('after a start', () => {
  it('shows the task’s first line, cut short', () => {
    expect(firstLine('  Make it wider\nand more')).toBe('Make it wider');
    expect(firstLine('x'.repeat(80), 20)).toBe(`${'x'.repeat(19)}…`);
  });

  it('says why it failed, with the fix', () => {
    const ok = { folderExists: true, projectName: 'seshboard', signedIn: true, profileName: 'Personal' };
    expect(startProblem(ok)).toBeNull();
    expect(startProblem({ ...ok, folderExists: false })).toEqual({ message: 'seshboard’s folder is gone.', fix: 'pick-project' });
    expect(startProblem({ ...ok, signedIn: false })).toEqual({ message: 'Personal isn’t signed in to Claude Code.', fix: 'sign-in' });
    expect(startProblem({ ...ok, error: 'boom' })).toEqual({ message: 'Couldn’t start: boom', fix: null });
  });
});

describe('companions', () => {
  const companion = (name: string, over: Partial<QuickCompanion> = {}): QuickCompanion => ({ key: name, id: name, name, computerId: null, computerName: null, offline: false, reach: 'Seshboard', tone: 'idle', state: 'Idle', lastUsed: 0, chat: `chat-${name}`, ...over });
  const nova = companion('Nova', { tone: 'working', state: 'Working · 2 running', lastUsed: 5 });
  const innie = companion('Innie', { key: 'm1:Innie', computerId: 'm1', computerName: 'involv-elio', reach: null });
  const away = companion('Away', { key: 'm2:Away', computerId: 'm2', computerName: 'old-mac', reach: null, offline: true, state: 'Offline' });
  const waiting = { id: 's1', section: 'needs-you', title: 'Fix scroll', detail: 'Wants to run npm test' } as MenuBarRow;
  const projects = list('recent');
  const actions = quickActions({ canShoot: false, attached: 0 });

  it('lists Actions first, then Companions, then the sessions that need you, then Projects', () => {
    const sections = quickStartSections({ actions, companions: [innie, nova, away], needsYou: [waiting], showNeedsYou: true, projects, filter: '', questions: true });
    expect(sections.map((s) => s.id)).toEqual(['actions', 'companions', 'needs-you', 'projects', 'more']);
    // Working before idle, an offline computer's last; another computer's keeps its computer.
    const rows = sections[1]!.rows.map((r) => (r.kind === 'companion' ? r.companion : null));
    expect(rows.map((c) => c?.name)).toEqual(['Nova', 'Innie', 'Away']);
    expect(rows[1]).toMatchObject({ computerName: 'involv-elio', offline: false });
    expect(rows[2]).toMatchObject({ offline: true, state: 'Offline' });
  });

  it('keeps ⌘1–⌘9 on the projects', () => {
    const rows = quickStartSections({ companions: [nova, innie], needsYou: [], showNeedsYou: true, projects, filter: '', questions: false }).flatMap((s) => s.rows);
    expect(rows.filter((r) => r.kind === 'project').map((r) => (r.kind === 'project' ? r.number : null))).toEqual([1, 2, 3]);
  });

  it('orders needs you, then working, then the most recently used, and shows a few', () => {
    const list = [companion('A', { lastUsed: 1 }), companion('B', { lastUsed: 9 }), companion('C', { tone: 'needs-you' }), companion('D', { tone: 'working' })];
    expect(orderCompanions(list).map((c) => c.name)).toEqual(['C', 'D', 'B', 'A']);
    const many = Array.from({ length: 8 }, (_, i) => companion(`C${i}`));
    expect(quickStartSections({ companions: many, needsYou: [], showNeedsYou: true, projects: [], filter: '', questions: false })[0]!.rows).toHaveLength(COMPANIONS_SHOWN);
  });

  it('finds companions by name while typing, the ones past the cap too', () => {
    const many = [...Array.from({ length: 6 }, (_, i) => companion(`Helper${i}`)), companion('Nova')];
    const results = quickStartSections({ actions, companions: [...many, innie], needsYou: [], showNeedsYou: true, projects, filter: 'nova', questions: true });
    expect(results.map((s) => s.id)).toEqual(['results']);
    expect(results[0]!.rows[0]).toMatchObject({ kind: 'companion', companion: { name: 'Nova' } });
    expect(results[0]!.rows.filter((r) => r.kind === 'companion')).toHaveLength(1);
    const remote = quickStartSections({ companions: [nova, innie], needsYou: [], showNeedsYou: true, projects: [], filter: 'inn', questions: false });
    expect(remote[0]!.rows.map((r) => r.id)).toEqual(['companion:m1:Innie']);
  });

  it('says what it reaches, short', () => {
    const nameOf = (root: string) => root.split('/').pop()!;
    expect(companionReach(['/dev/seshboard'], nameOf)).toBe('seshboard');
    expect(companionReach(['/a', '/b', '/c'], nameOf)).toBe('3 projects');
    expect(companionReach(null, nameOf)).toBe('All projects');
    expect(companionReach([], nameOf)).toBe('No projects');
  });

  it('says how it is', () => {
    expect(companionStateLine({ own: 'running', hasSession: true, started: ['running', 'background', null], paused: false })).toEqual({ tone: 'working', state: 'Working · 2 running' });
    expect(companionStateLine({ own: null, hasSession: true, started: ['running'], paused: false })).toEqual({ tone: 'working', state: '1 running' });
    expect(companionStateLine({ own: null, hasSession: true, started: ['running', 'needs-you'], paused: false })).toEqual({ tone: 'needs-you', state: 'Needs you' });
    expect(companionStateLine({ own: 'needs-you', hasSession: true, started: [], paused: true })).toEqual({ tone: 'needs-you', state: 'Paused · Needs you' });
    expect(companionStateLine({ own: null, hasSession: true, started: [], paused: false })).toEqual({ tone: 'idle', state: 'Idle' });
    expect(companionStateLine({ own: 'unread', hasSession: true, started: [], paused: false })).toEqual({ tone: 'idle', state: 'New reply' });
    expect(companionStateLine({ own: undefined, hasSession: false, started: [], paused: false })).toEqual({ tone: 'idle', state: 'Not started' });
    expect(companionStateLine({ own: 'running', hasSession: true, started: [], paused: false, offline: true })).toEqual({ tone: 'idle', state: 'Offline' });
  });

  it('picks a companion as the token, and ⌫ at the start goes back to the list', () => {
    const field = pickCompanion({ ...EMPTY_FIELD, query: 'nov', task: 'kept' }, 'Nova');
    expect(field).toEqual({ project: null, companion: 'Nova', query: '', task: 'kept' });
    // A project picked after drops the companion, and the other way round.
    expect(pickCompanion({ ...EMPTY_FIELD, project: '/p' }, 'Nova').project).toBeNull();
    expect(pickProject(field, '/p').companion).toBeNull();
    expect(backspaceAtStart(field, { start: 0, end: 0 })).toEqual({ project: null, companion: null, query: '', task: 'kept' });
    expect(backspaceAtStart(field, { start: 2, end: 2 })).toBeNull();
    expect(escapeStep({ done: false, list: false, field })).toBe('clear-task');
    expect(escapeStep({ done: false, list: false, field: { ...field, task: '' } })).toBe('unpick');
  });

  it('names the companion on the token and in the field', () => {
    expect(companionPlaceholder('Nova')).toBe('Message Nova…');
    expect(companionTokenLabel(nova)).toBe('Companion: Nova. Backspace to change.');
    expect(companionTokenLabel(innie)).toBe('Companion: Innie on involv-elio. Backspace to change.');
  });

  it('sends, opens, or says why not', () => {
    expect(companionSend(nova, { text: ' hi ', attachments: 0, open: false })).toEqual({ kind: 'send', text: 'hi', open: false });
    expect(companionSend(nova, { text: 'hi', attachments: 0, open: true })).toEqual({ kind: 'send', text: 'hi', open: true });
    // Send and open with nothing typed only opens it; Send does nothing.
    expect(companionSend(nova, { text: '  ', attachments: 0, open: true })).toEqual({ kind: 'open' });
    expect(companionSend(nova, { text: '', attachments: 0, open: false })).toEqual({ kind: 'none' });
    // Pictures alone go to one here.
    expect(companionSend(nova, { text: '', attachments: 1, open: false })).toEqual({ kind: 'send', text: '', open: false });
    // Another computer's: text only, once it has a chat there, and only while it is online.
    expect(companionSend(innie, { text: 'hi', attachments: 0, open: false })).toEqual({ kind: 'send', text: 'hi', open: false });
    expect(companionSend(innie, { text: 'hi', attachments: 1, open: false })).toMatchObject({ kind: 'blocked', message: expect.stringContaining("Pictures can't go") });
    expect(companionSend({ ...innie, chat: null }, { text: 'hi', attachments: 0, open: false })).toEqual({ kind: 'blocked', message: 'Innie has no chat on involv-elio yet.' });
    expect(companionSend(away, { text: 'hi', attachments: 0, open: true })).toEqual({ kind: 'blocked', message: 'old-mac is offline. Message Away once it is back.' });
  });

  it('offers only the companions here while pictures are attached', () => {
    expect(companionsFor([nova, innie, away], false).map((c) => c.name)).toEqual(['Nova', 'Innie', 'Away']);
    expect(companionsFor([nova, innie, away], true).map((c) => c.name)).toEqual(['Nova']);
  });

  it('confirms what was sent', () => {
    expect(sentLine('Nova', 'Look at the build\nand more', 0)).toEqual({ title: 'Sent to Nova', detail: '“Look at the build” went to its chat.' });
    expect(sentLine('Nova', '', 2)).toEqual({ title: 'Sent to Nova', detail: 'The pictures went to its chat.' });
  });
});
