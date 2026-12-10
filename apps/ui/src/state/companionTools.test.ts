import { describe, expect, it } from 'vitest';
import { companionToolChoice, companionToolPlaces, placeForFile, reachCanvases, type CompanionTool } from './companionTools.ts';

const projects = [
  { root: '/work/api', name: 'api' },
  { root: '/work/web', name: 'Web app' },
  { root: '/work/docs', name: 'docs' },
];
const companion = (over: Partial<{ projects: string[] | null; reach: 'projects' | 'folders' | 'anywhere'; folders: string[] }> = {}) => ({
  projects: ['/work/web'],
  reach: 'projects' as const,
  folders: [],
  folder: '/home/me/.seshboard/companions/c1',
  ...over,
});
const choice = (c: ReturnType<typeof companion>, tool: CompanionTool, remembered: string | null = null) => companionToolChoice(c, companionToolPlaces(c, projects, tool), remembered);

describe('companionToolPlaces', () => {
  it('lists its projects by name, and Notes last for Files only', () => {
    const c = companion({ projects: ['/work/web', '/work/api'] });
    expect(companionToolPlaces(c, projects, 'terminal')).toEqual([
      { root: '/work/web', name: 'Web app', kind: 'project' },
      { root: '/work/api', name: 'api', kind: 'project' },
    ]);
    expect(companionToolPlaces(c, projects, 'files').at(-1)).toEqual({ root: c.folder, name: 'Notes', kind: 'notes' });
  });

  it('lists every project for All projects and for Anywhere', () => {
    expect(companionToolPlaces(companion({ projects: null }), projects, 'terminal').map((p) => p.root)).toEqual(projects.map((p) => p.root));
    expect(companionToolPlaces(companion({ reach: 'anywhere' }), projects, 'terminal')).toHaveLength(3);
  });

  it('adds its reach folders after its projects, by folder name, without repeats', () => {
    const c = companion({ reach: 'folders', folders: ['/data/sheets', '/work/web'] });
    expect(companionToolPlaces(c, projects, 'terminal')).toEqual([
      { root: '/work/web', name: 'Web app', kind: 'project' },
      { root: '/data/sheets', name: 'sheets', kind: 'folder' },
    ]);
    // Folders kept under another reach are not used.
    expect(companionToolPlaces({ ...c, reach: 'projects' }, projects, 'terminal')).toHaveLength(1);
  });

  it('never offers its own notes folder as a project', () => {
    const c = companion({ projects: null });
    const withOwn = [...projects, { root: c.folder, name: 'Nova' }];
    expect(companionToolPlaces(c, withOwn, 'terminal').some((p) => p.root === c.folder)).toBe(false);
    expect(companionToolPlaces(c, withOwn, 'files').filter((p) => p.root === c.folder)).toEqual([{ root: c.folder, name: 'Notes', kind: 'notes' }]);
  });
});

describe('companionToolChoice', () => {
  it('opens its one project without asking', () => {
    expect(choice(companion(), 'terminal')).toEqual({ kind: 'place', root: '/work/web' });
    expect(choice(companion(), 'files')).toEqual({ kind: 'place', root: '/work/web' });
  });

  it('asks with several projects, all projects, or reach folders', () => {
    expect(choice(companion({ projects: ['/work/web', '/work/api'] }), 'terminal')).toEqual({ kind: 'pick' });
    expect(choice(companion({ projects: null }), 'terminal')).toEqual({ kind: 'pick' });
    expect(choice(companion({ reach: 'anywhere' }), 'files')).toEqual({ kind: 'pick' });
    expect(choice(companion({ reach: 'folders', folders: ['/data/sheets'] }), 'terminal')).toEqual({ kind: 'pick' });
  });

  it('opens the folder picked last while it is still offered', () => {
    const c = companion({ projects: null });
    expect(choice(c, 'terminal', '/work/docs')).toEqual({ kind: 'place', root: '/work/docs' });
    expect(choice(c, 'files', c.folder)).toEqual({ kind: 'place', root: c.folder });
    // A project it no longer reaches: it asks again.
    expect(choice(companion({ projects: ['/work/web', '/work/api'] }), 'terminal', '/work/docs')).toEqual({ kind: 'pick' });
    // Notes is no folder for the terminal.
    expect(choice(c, 'terminal', c.folder)).toEqual({ kind: 'pick' });
  });

  it('opens Files in its notes, and no terminal, when it reaches no project', () => {
    const c = companion({ projects: [] });
    expect(choice(c, 'files')).toEqual({ kind: 'place', root: c.folder });
    expect(choice(c, 'terminal')).toEqual({ kind: 'none' });
  });
});

describe('placeForFile', () => {
  const c = companion({ projects: null });
  const places = companionToolPlaces(c, projects, 'files');
  it('moves Files to the project that holds a file opened from the chat', () => {
    expect(placeForFile(places, null, '/work/api/src/index.ts')).toBe('/work/api');
    expect(placeForFile(places, '/work/web', '/work/api/src/index.ts')).toBe('/work/api');
    expect(placeForFile(places, '/work/web', `${c.folder}/notes.md`)).toBe(c.folder);
  });
  it('stays for a file in the folder shown, or outside every place', () => {
    expect(placeForFile(places, '/work/api', '/work/api/README.md')).toBeNull();
    expect(placeForFile(places, '/work/api', '/tmp/x.txt')).toBeNull();
  });
});

describe('reachCanvases', () => {
  it('lists each project\'s own canvases with their folder, once per id, never the user\'s', () => {
    const mine = { id: '~prs', source: 'user' as const };
    expect(
      reachCanvases([
        { root: '/work/api', canvases: [{ id: 'board', source: 'project' as const }, mine] },
        { root: '/work/web', canvases: [{ id: 'board', source: 'project' as const }, { id: 'release', source: 'project' as const }, mine] },
      ]),
    ).toEqual([
      { root: '/work/api', canvas: { id: 'board', source: 'project' } },
      { root: '/work/web', canvas: { id: 'release', source: 'project' } },
    ]);
  });
});
