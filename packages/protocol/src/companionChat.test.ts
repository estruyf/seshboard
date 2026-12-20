import { describe, expect, it } from 'vitest';
import { COMPANION_SIMPLE_CHAT, readCompanionChat } from './companionChat.ts';
import { canvasChangeOf, CANVAS_RETURNED, readCanvasChange } from './canvasChange.ts';
import { COMPANION_TOOLS, companionRoleText, RULE_TOOLS, autonomyPresetOf, presetTools } from './companions.ts';

const ROLE = { name: 'MsHealth', projects: [{ name: 'diary', root: '/w/diary' }], allProjects: false, instructions: '', notesPath: '/n/notes.md' };

describe('a companion’s chat settings', () => {
  it('are Detailed, without a canvas, when nothing is stored', () => {
    expect(readCompanionChat(null)).toEqual({ chatStyle: 'detailed', canvas: null, canvasOpen: true });
    expect(readCompanionChat({ chatStyle: 'cosy', canvas: { project: '/w' }, canvasOpen: 'no' })).toEqual({ chatStyle: 'detailed', canvas: null, canvasOpen: true });
  });
  it('keep the style, the canvas and whether it opens', () => {
    expect(readCompanionChat({ chatStyle: 'simple', canvas: { id: 'week', project: '/w/diary', name: 'This week' }, canvasOpen: false })).toEqual({ chatStyle: 'simple', canvas: { id: 'week', project: '/w/diary', name: 'This week' }, canvasOpen: false });
    expect(readCompanionChat({ canvas: { id: '~week', project: null } }).canvas).toEqual({ id: '~week', project: null });
  });
});

describe('a companion’s instructions', () => {
  it('have how to talk in Simple chat only there', () => {
    expect(companionRoleText(ROLE)).not.toContain(COMPANION_SIMPLE_CHAT);
    expect(companionRoleText({ ...ROLE, chatStyle: 'detailed' })).toBe(companionRoleText(ROLE));
    const simple = companionRoleText({ ...ROLE, chatStyle: 'simple' });
    expect(simple).toContain(COMPANION_SIMPLE_CHAT);
    expect(simple).not.toContain('Keep replies short: what you started');
  });
  it('name its canvas, and say it has no projects', () => {
    const text = companionRoleText({ ...ROLE, canvas: { id: 'week', project: '/w/diary', name: 'This week' } });
    expect(text).toContain('Your canvas is "This week" (week) in diary');
    expect(companionRoleText({ ...ROLE, projects: [] })).toContain('You have no projects.');
  });
  it('have the canvas tools, behind a rule no preset sets', () => {
    for (const tool of ['list_canvases', 'open_canvas', 'canvas_action', 'canvas_log']) expect(COMPANION_TOOLS).toContain(tool);
    expect(RULE_TOOLS).toContain('canvas_action');
    // Companions from before keep the preset they had.
    expect(autonomyPresetOf(presetTools('automation').map((tool) => ({ projectRoot: null, tool, choice: 'allow' as const })))).toBe('automation');
    expect(presetTools('automation')).not.toContain('canvas_action');
  });
});

describe('what a canvas changed', () => {
  const changed = {
    title: 'Thursday changed in This week',
    lines: [{ label: 'Thu', before: 'VO2max 5×4 min', after: 'Sweet spot 2×20 min' }],
    show: { action: 'show_day', input: { day: 'thu' } },
    undo: { action: 'set_day', input: { day: 'thu' } },
  };
  it('reads a change from an action’s result and from the text the agent got', () => {
    expect(readCanvasChange({ ok: true, changed })).toEqual(changed);
    expect(canvasChangeOf(`${CANVAS_RETURNED}${JSON.stringify({ changed }, null, 2)}`)).toEqual(changed);
  });
  it('leaves out what is malformed', () => {
    expect(readCanvasChange({ ok: true })).toBeNull();
    expect(readCanvasChange({ changed: { lines: changed.lines } })).toBeNull();
    expect(readCanvasChange({ changed: 'Thursday' })).toBeNull();
    expect(readCanvasChange({ changed: { title: 'T', lines: [null, { label: 'x' }, { label: 'y', after: 3 }], show: { action: 'Not a name!' }, undo: 'undo' } })).toEqual({ title: 'T', lines: [{ label: 'y', before: null, after: '3' }], show: null, undo: null });
    expect(canvasChangeOf('{"changed":{"title":"said by the agent"}}')).toBeNull();
    expect(canvasChangeOf(`${CANVAS_RETURNED}{"changed": … (cut`)).toBeNull();
  });
  it('cuts long text to size', () => {
    const read = readCanvasChange({ changed: { title: 'x'.repeat(500), lines: Array.from({ length: 50 }, () => ({ label: 'a', after: 'b' })) } })!;
    expect(read.title).toHaveLength(120);
    expect(read.lines).toHaveLength(20);
  });
});
