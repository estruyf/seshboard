import { describe, expect, it } from 'vitest';
import { moveRailButton, railGroup, railCanvases, railEntries, railLabel, railStep, railToolState, sameRailGroup, stepRailButton, toggleRailApp, toggleRailTool, type RailAvailable, type RailEntry } from './toolRail.ts';

const ALL: RailAvailable = { changes: true, terminal: true, web: true, files: true, ask: true, agents: true, commands: true, note: false, mods: ['notes'], apps: [] };
const short = (entries: RailEntry[]) => entries.map((e) => (e.kind === 'divider' ? '|' : e.id)).join(' ');

describe('railEntries', () => {
  it('puts Access after Commands and before the note, for a session on this computer', () => {
    expect(short(railEntries({ ...ALL, access: true, note: true, mods: [] }))).toBe('files changes terminal web | ask agents commands access note');
  });

  it('lists every tool in its group, with a divider between groups', () => {
    expect(short(railEntries(ALL))).toBe('files changes terminal web | ask agents commands | mod:notes');
  });

  it('leaves out what does not apply: no folder, no repository, no browser, no mods', () => {
    expect(short(railEntries({ ...ALL, changes: false, web: false, files: false, mods: [] }))).toBe('terminal | ask agents commands');
  });

  it('leaves out the tools the menu hid, and the mods all together', () => {
    expect(short(railEntries(ALL, ['ask', 'terminal', 'mods']))).toBe('files changes web | agents commands');
  });

  it('drops a divider with nothing on one side', () => {
    expect(short(railEntries({ ...ALL, ask: false, agents: false, commands: false }))).toBe('files changes terminal web | mod:notes');
    expect(short(railEntries({ ...ALL, mods: [] }))).toBe('files changes terminal web | ask agents commands');
    expect(short(railEntries({ ...ALL, changes: false, terminal: false, web: false, files: false, mods: [] }))).toBe('ask agents commands');
    expect(railEntries({ changes: false, terminal: false, web: false, files: false, ask: false, agents: false, commands: false, note: false, mods: [], apps: [] })).toEqual([]);
  });

  it('puts the Note after Commands, while the session has a note', () => {
    expect(short(railEntries({ ...ALL, note: true, mods: [] }))).toBe('files changes terminal web | ask agents commands note');
    expect(short(railEntries({ ...ALL, ask: false, agents: false, commands: false, note: true, mods: [] }))).toBe('files changes terminal web | note');
  });

  it('puts the pinned apps last, in their own group, also when the mods are hidden', () => {
    expect(short(railEntries({ ...ALL, apps: ['vscode', 'finder'] }))).toBe('files changes terminal web | ask agents commands | mod:notes | app:vscode app:finder');
    expect(short(railEntries({ ...ALL, apps: ['finder'] }, ['mods']))).toBe('files changes terminal web | ask agents commands | app:finder');
  });
});

describe('the agent\'s page on another computer', () => {
  it('goes last in the first group, whatever the order, and never moves', () => {
    expect(short(railEntries({ ...ALL, agentPage: true, mods: [] }, [], ['web', 'files', 'changes', 'terminal', 'ask', 'agents', 'commands', 'note']))).toBe('web files changes terminal agent-page | ask agents commands');
    expect(short(railEntries({ ...ALL, agentPage: true, mods: [] }, ['web', 'files', 'changes', 'terminal']))).toBe('agent-page | ask agents commands');
    expect(railGroup('agent-page')).toBeNull();
    expect(sameRailGroup('agent-page', 'web')).toBe(false);
    expect(railLabel('agent-page', {})).toBe("Agent's page");
  });
});

describe('canvases on the rail', () => {
  it('puts the project\'s canvases in a group of their own, after the mods and before the apps', () => {
    expect(short(railEntries({ ...ALL, canvases: ['frontmatter', 'notes'], apps: ['vscode'] }))).toBe('files changes terminal web | ask agents commands | mod:notes | canvas:frontmatter canvas:notes | app:vscode');
  });
  it('keeps them when the menu hid the mods, and never moves one', () => {
    expect(short(railEntries({ ...ALL, canvases: ['notes'] }, ['mods']))).toBe('files changes terminal web | ask agents commands | canvas:notes');
    expect(sameRailGroup('canvas:notes', 'canvas:frontmatter')).toBe(false);
    expect(railLabel('canvas:notes', {}, { name: 'Notes' })).toBe('Notes');
  });
});

describe('a click on a tool', () => {
  it('opens a closed tool, brings one behind to the front, and closes the one in front', () => {
    expect(railToolState('ask', ['changes'], 'changes')).toBe('closed');
    expect(railStep('closed', true)).toBe('open');
    expect(railToolState('ask', ['changes', 'ask'], 'changes')).toBe('behind');
    expect(railStep('behind', true)).toBe('front');
    expect(railToolState('changes', ['changes', 'ask'], 'changes')).toBe('front');
    expect(railStep('front', true)).toBe('close');
    // Alone on the side, a tool in front closes.
    expect(railStep('front', false)).toBe('close');
  });
});

describe('railLabel', () => {
  it('says the name and what is there', () => {
    expect(railLabel('changes', { changes: 3 })).toBe('Changes · 3 files');
    expect(railLabel('changes', { changes: 1 }, { separator: ', ' })).toBe('Changes, 1 file');
    expect(railLabel('web', { web: 2 })).toBe('Browser · 2 tabs');
    expect(railLabel('terminal', { terminal: 1 })).toBe('Terminal · 1 running');
    expect(railLabel('ask', {})).toBe('Ask');
    expect(railLabel('web', {}, { name: 'Web' })).toBe('Web');
    expect(railLabel('mod:notes', {}, { name: 'Notes' })).toBe('Notes');
  });
});

describe('toggleRailTool', () => {
  it('hides and shows a tool, in the rail’s order', () => {
    expect(toggleRailTool([], 'ask')).toEqual(['ask']);
    expect(toggleRailTool(['ask'], 'changes')).toEqual(['changes', 'ask']);
    expect(toggleRailTool(['changes', 'ask'], 'changes')).toEqual(['ask']);
  });
});

describe('moving a button on the rail', () => {
  const ORDER = { railOrder: ['files', 'changes', 'terminal', 'web', 'ask', 'agents', 'commands'] as const, railApps: ['finder', 'vscode'] };
  const current = { railOrder: [...ORDER.railOrder], railApps: [...ORDER.railApps] };

  it("follows the dragged order inside each group", () => {
    const order = ['terminal', 'changes', 'files', 'web', 'commands', 'ask', 'agents'] as const;
    expect(short(railEntries({ ...ALL, mods: [] }, [], order))).toBe('terminal changes files web | commands ask agents');
  });

  it('moves a button only among its own group, never a mod pane', () => {
    expect(sameRailGroup('changes', 'web')).toBe(true);
    expect(sameRailGroup('changes', 'ask')).toBe(false);
    expect(sameRailGroup('app:finder', 'app:vscode')).toBe(true);
    expect(sameRailGroup('app:finder', 'commands')).toBe(false);
    expect(sameRailGroup('mod:notes', 'mod:notes')).toBe(false);
  });

  it('steps a button up or down, and stops at the end of its group', () => {
    const ids = ['changes', 'terminal', 'ask', 'app:finder', 'app:vscode'] as const;
    expect(stepRailButton(ids, 'terminal', -1)).toBe(0);
    expect(stepRailButton(ids, 'terminal', 1)).toBeNull();
    expect(stepRailButton(ids, 'app:finder', -1)).toBeNull();
    expect(stepRailButton(ids, 'app:finder', 1)).toBe(4);
  });

  it('keeps the tools that are not on the rail where they were', () => {
    // Web and Preview don't apply now: Terminal moves before Changes, and they stay after both.
    expect(moveRailButton(['changes', 'terminal', 'ask'], 'terminal', 0, current).railOrder).toEqual(['files', 'terminal', 'changes', 'web', 'ask', 'agents', 'commands']);
    // The last of the group: after the one before it.
    expect(moveRailButton(['changes', 'terminal', 'ask', 'agents'], 'ask', 3, current).railOrder).toEqual(['files', 'changes', 'terminal', 'web', 'agents', 'ask', 'commands']);
  });

  it('moves a pinned app among the others', () => {
    expect(moveRailButton(['changes', 'app:finder', 'app:vscode'], 'app:vscode', 1, current)).toEqual({ railOrder: [...ORDER.railOrder], railApps: ['vscode', 'finder'] });
    expect(moveRailButton(['changes', 'app:finder', 'app:vscode'], 'app:finder', 2, current).railApps).toEqual(['vscode', 'finder']);
  });
});

describe('toggleRailApp', () => {
  it('pins an app at the bottom and unpins it again', () => {
    expect(toggleRailApp([], 'finder')).toEqual(['finder']);
    expect(toggleRailApp(['finder'], 'vscode')).toEqual(['finder', 'vscode']);
    expect(toggleRailApp(['finder', 'vscode'], 'finder')).toEqual(['vscode']);
  });
});

describe('railCanvases', () => {
  const canvases = [
    { id: 'board', source: 'project' as const },
    { id: 'notes', source: 'project' as const },
    { id: '~showcase', source: 'user' as const },
  ];
  it('shows the project\'s canvases, not your own', () => {
    expect(railCanvases(canvases, [], [], '/repo')).toEqual(['board', 'notes']);
  });
  it('leaves out a project canvas hidden for this project only', () => {
    expect(railCanvases(canvases, [], ['notes\n/repo'], '/repo')).toEqual(['board']);
    expect(railCanvases(canvases, [], ['notes\n/other'], '/repo')).toEqual(['board', 'notes']);
  });
  it('keeps a button for a canvas open in the session', () => {
    expect(railCanvases(canvases, ['~showcase', 'notes'], ['notes\n/repo'], '/repo')).toEqual(['board', 'notes', '~showcase']);
    // A companion's chat: each canvas hidden for its own project.
    const of = (id: string) => (id === 'notes' ? '/other' : '/repo');
    expect(railCanvases(canvases, [], ['notes\n/other'], of)).toEqual(['board']);
    expect(railCanvases(canvases, [], ['notes\n/repo'], of)).toEqual(['board', 'notes']);
  });
});
