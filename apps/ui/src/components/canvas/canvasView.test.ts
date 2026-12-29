import { describe, expect, it } from 'vitest';
import { canvasChangeLine, canvasChat, canvasFirstMessage, canvasLine, canvasSessions, composeRoute, panelProjects, pickedProject, pickerProjects, resolvedScope, unlistedSession, viewPageKey, withCanvasSession, chatWidthForKey, clampChatWidth } from './canvasView.ts';

const added = [
  { root: '/blog', name: 'Blog' },
  { root: '/site', name: 'Site' },
  { root: '/app', name: 'App' },
];

describe('the canvas view\'s project picker', () => {
  it('offers nothing with no project or one', () => {
    expect(pickerProjects('none', added)).toEqual([]);
    expect(pickerProjects([{ folder: '/blog', remote: null }], added)).toEqual([]);
    expect(pickedProject('none', [], undefined)).toBeNull();
    expect(pickedProject([{ folder: '/blog', remote: null }], [], undefined)).toBe('/blog');
  });

  it('offers the canvas\'s projects, with their names, or every project for any', () => {
    expect(pickerProjects([{ folder: '/blog', remote: null }, { folder: '/gone/notes', remote: null }], added)).toEqual([
      { root: '/blog', name: 'Blog' },
      { root: '/gone/notes', name: 'notes' },
    ]);
    expect(pickerProjects(undefined, added)).toEqual(added);
  });

  it('leaves out a project that is not on this computer', () => {
    const synced = [{ folder: '/blog', remote: 'github.com/me/blog' }, { folder: 'seshboard-project:github.com/me/site', remote: 'github.com/me/site' }];
    expect(pickerProjects(synced, added)).toEqual([]);
    expect(pickedProject(synced, [], undefined)).toBe('/blog');
    expect(pickedProject([{ folder: 'seshboard-project:github.com/me/site', remote: null }], [], undefined)).toBeNull();
  });

  it('keeps the pick while it is offered, else the first', () => {
    expect(pickedProject(undefined, added, '/site')).toBe('/site');
    expect(pickedProject(undefined, added, '/elsewhere')).toBe('/blog');
    expect(pickedProject(undefined, [], undefined)).toBeNull();
  });

  it('keys the view\'s page apart from a session\'s', () => {
    expect(viewPageKey('~a', '/blog')).not.toBe(viewPageKey('~a', '/site'));
    expect(viewPageKey('~a', null)).toBe('view\n~a\n');
  });
});

describe('the sessions a canvas starts', () => {
  it('starts with a line about the canvas, then its instructions and what you typed', () => {
    const line = canvasLine('Blog', '~blog', '/blog');
    expect(line).toBe('(Seshboard: I have the canvas "Blog" (~blog) open on /blog. Use canvas_action to read what I picked in it.)');
    expect(canvasFirstMessage(line, ' Write in my voice. ', 'A post about XYZ')).toBe(`${line}\n\nWrite in my voice.\n\nA post about XYZ`);
    expect(canvasFirstMessage('l', '', 't')).toBe('l\n\nt');
  });

  it('lists the ones still here and not done, newest first', () => {
    const here = (id: string) => ({ a: { title: 'A', archivedAt: null }, b: { title: 'B', archivedAt: 5 }, c: { title: 'C', archivedAt: null } })[id];
    expect(canvasSessions(['a', 'b', 'c', 'gone'], here)).toEqual([
      { id: 'c', title: 'C' },
      { id: 'a', title: 'A' },
    ]);
    expect(canvasSessions(undefined, here)).toEqual([]);
  });

  it('remembers each once, at most 20', () => {
    expect(withCanvasSession(['a', 'b'], 'a')).toEqual(['b', 'a']);
    expect(withCanvasSession(Array.from({ length: 20 }, (_, i) => `s${i}`), 'new')).toHaveLength(20);
  });
});

describe('canvasChat', () => {
  const rows = (ids: string[], archived: string[] = []) => (id: string) => (ids.includes(id) ? { title: id, archivedAt: archived.includes(id) ? 1 : null } : undefined);
  const none = () => null;

  it('shows the picked session while it is here, else the newest, else a new one', () => {
    expect(canvasChat(['a', 'b'], 'a', rows(['a', 'b']), none).shown).toBe('a');
    expect(canvasChat(['a', 'b'], 'new', rows(['a', 'b']), none).shown).toBe('new');
    expect(canvasChat(['a', 'b'], 'gone', rows(['a', 'b']), none).shown).toBe('b');
    expect(canvasChat(['a', 'b'], 'b', rows(['a', 'b'], ['b']), () => 'ended').shown).toBe('a');
    expect(canvasChat(undefined, undefined, rows([]), none).shown).toBe('new');
  });

  it('shows and offers the session /clear went on as before it has a message, also before the canvas’s list has it', () => {
    const running = (id: string) => (id === 'a2' ? ('here' as const) : null);
    expect(canvasChat(['a', 'b'], 'a2', rows(['a', 'b']), running).shown).toBe('a2');
    expect(canvasChat(['a', 'a2', 'b'], 'a2', rows(['a', 'b']), running).listed.map((s) => s.id)).toEqual(['b', 'a2', 'a']);
  });

  it('is a new session, not the older one, while one starts or once it ended with no message, picked or the newest', () => {
    for (const state of ['starting', 'ended'] as const) for (const picked of ['a2', undefined]) expect(canvasChat(['a', 'a2'], picked, rows(['a']), (id) => (id === 'a2' ? state : null))).toEqual({ listed: [{ id: 'a', title: 'a' }], shown: 'new' });
    // The older one, once you pick it.
    expect(canvasChat(['a', 'a2'], 'a', rows(['a']), () => 'ended').shown).toBe('a');
  });

  it('shows one that failed to start, with its error, once your message is back in its box', () => {
    expect([unlistedSession(true, 'error'), unlistedSession(false, 'error'), unlistedSession(false, 'idle'), unlistedSession(false, 'closed'), unlistedSession(false, undefined)]).toEqual(['starting', 'here', 'here', 'ended', null]);
  });
});

describe('composeRoute', () => {
  it('keeps a message for this project here, sends one for another to a new session there, and offers a clone for a stranger', () => {
    expect(composeRoute(null, '/blog')).toEqual({ kind: 'here' });
    expect(composeRoute({ folder: '/blog', repo: 'me/blog' }, '/blog')).toEqual({ kind: 'here' });
    expect(composeRoute({ folder: '/site', repo: null }, '/blog')).toEqual({ kind: 'project', folder: '/site' });
    expect(composeRoute({ folder: '/site', repo: null }, null)).toEqual({ kind: 'project', folder: '/site' });
    expect(composeRoute({ folder: null, repo: 'me/other' }, '/blog')).toEqual({ kind: 'clone', repo: 'me/other' });
    expect(composeRoute({ folder: null, repo: null }, '/blog')).toEqual({ kind: 'here' });
  });

  it('sends a message for a companion to its chat, unless the box is its chat already', () => {
    const nova = { id: 'c1', name: 'Nova' };
    expect(composeRoute({ folder: null, repo: null, companion: nova }, '/blog')).toEqual({ kind: 'companion', id: 'c1', name: 'Nova' });
    expect(composeRoute({ folder: null, repo: null, companion: nova }, null, 'c2')).toEqual({ kind: 'companion', id: 'c1', name: 'Nova' });
    expect(composeRoute({ folder: null, repo: null, companion: nova }, '/notes', 'c1')).toEqual({ kind: 'here' });
  });
});

describe('a session that changes a canvas', () => {
  it('says which canvas, and to read the guide first', () => {
    const line = canvasChangeLine('Blog posts', '~blog-posts');
    expect(line).toContain('"Blog posts" (~blog-posts)');
    expect(line).toContain('canvas_guide');
    expect(canvasFirstMessage(line, '', 'Add a tag filter')).toBe(`${line}\n\nAdd a tag filter`);
  });
});

describe('the project picker in a session panel', () => {
  const added = [
    { root: '/code/blog', name: 'Blog' },
    { root: '/code/intranet', name: 'Intranet' },
  ];
  const list = (...folders: string[]) => folders.map((folder) => ({ folder, remote: null }));
  it('offers the canvas list when it has several, or when the session project is not on it', () => {
    expect(panelProjects(list('/code/blog', '/code/intranet'), added, '/code/blog').map((p) => p.name)).toEqual(['Blog', 'Intranet']);
    expect(panelProjects(list('/code/blog'), added, '/code/app').map((p) => p.name)).toEqual(['Blog']);
    expect(panelProjects(list('/code/blog'), added, '/code/blog')).toEqual([]);
    expect(panelProjects(undefined, added, '/code/blog')).toEqual([]);
    expect(panelProjects('none', added, '/code/blog')).toEqual([]);
  });
});

describe('the message box width', () => {
  it('stays between its limits, and the default for anything else', () => {
    expect(clampChatWidth(500, 1600)).toBe(500);
    expect(clampChatWidth(100, 1600)).toBe(320);
    expect(clampChatWidth(5000, 1000)).toBe(700);
    expect(clampChatWidth(NaN, 1600)).toBe(440);
  });
  it('widens with ← and narrows with →', () => {
    expect(chatWidthForKey('ArrowLeft', 440, 1600)).toBe(464);
    expect(chatWidthForKey('ArrowRight', 440, 1600)).toBe(416);
    expect(chatWidthForKey('Enter', 440, 1600)).toBeNull();
  });
});

describe('projects synced by id', () => {
  const added = [
    { root: '/code/blog', name: 'Blog' },
    { root: '/code/intranet', name: 'Intranet' },
  ];
  const canvas = {
    settings: { projects: [{ folder: 'seshboard-project:github.com/me/blog', remote: 'github.com/me/blog' }, { folder: '/code/intranet', remote: null }] },
    projectFolders: ['/code/blog', '/code/intranet'],
  };
  it('offers the project the engine found for an id, beside a folder', () => {
    expect(pickerProjects(resolvedScope(canvas), added).map((p) => p.name)).toEqual(['Blog', 'Intranet']);
    expect(panelProjects(resolvedScope(canvas), added, '/code/blog').map((p) => p.name)).toEqual(['Blog', 'Intranet']);
  });
  it('keeps the list as it is when none of it is here, and any or none as they are', () => {
    const away = { settings: { projects: [{ folder: 'seshboard-project:github.com/me/blog', remote: null }] }, projectFolders: [] };
    expect(resolvedScope(away)).toEqual(away.settings.projects);
    expect(pickedProject(resolvedScope(away), [], undefined)).toBeNull();
    expect(resolvedScope({ settings: { projects: 'none' }, projectFolders: [] })).toBe('none');
    expect(resolvedScope({ settings: {}, projectFolders: [] })).toBeUndefined();
  });
});
