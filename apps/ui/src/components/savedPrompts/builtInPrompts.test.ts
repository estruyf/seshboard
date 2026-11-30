import { describe, expect, it } from 'vitest';
import { blanksOf, fill, missing, PROMPT_NAME_MAX } from '@seshboard/protocol/client';
import { BUILT_IN_PROMPTS, builtInInstructions, CANVAS_SCOPES, CREATE_CANVAS, isBuiltInPrompt, startValues } from './builtInPrompts.ts';
import { fillMessage } from './fillModel.ts';

describe('/create-canvas', () => {
  const { prompt } = CREATE_CANVAS;

  it('asks where the canvas goes, starting on this project, and what it does', () => {
    const blanks = blanksOf(prompt.text);
    expect(blanks.map((b) => [b.name, b.type])).toEqual([
      ['for', 'choice'],
      ['what it does', 'text'],
    ]);
    expect(blanks[0]!.options).toEqual([...CANVAS_SCOPES]);
    expect(startValues(prompt)).toEqual({ for: 'this project' });
    // Only what it does is left to fill in.
    expect(missing(prompt.text, startValues(prompt))).toEqual(['what it does']);
  });

  it('shows only the request in the box, and adds the steps for the agent when it sends', () => {
    expect(prompt.text).not.toContain('canvas_guide');
    const values = { for: 'all my projects', 'what it does': 'list my open pull requests' };
    const text = fillMessage({ prompt, text: prompt.text, values }, 'Make it compact.');
    expect(text.startsWith('Create a canvas for all my projects. It should: list my open pull requests\n\nMake it compact.\n\nCall canvas_guide first')).toBe(true);
    for (const words of ['canvas_guide', 'save_canvas', 'open_canvas', '--sb-*', 'my canvases folder']) expect(text).toContain(words);
    expect(text).not.toContain('.seshboard/canvases');
    expect(text).not.toMatch(/—/);
  });

  it('tells the agent only the chosen scope', () => {
    const here = builtInInstructions(prompt, { for: 'this project' });
    expect(here).toContain('.seshboard/canvases');
    expect(here).not.toContain('save_canvas');
  });

  it('adds nothing to your own prompts, or twice to a draft that still has the steps', () => {
    expect(fillMessage({ prompt: { id: 'mine', name: 'Mine', scope: { kind: 'global' } }, text: 'Hi', values: {} }, '')).toBe('Hi');
    const old = `${prompt.text}\n\nCall canvas_guide first and follow it.`;
    expect(fillMessage({ prompt, text: old, values: { for: 'this project', 'what it does': 'x' } }, '')).toBe(fill(old, { for: 'this project', 'what it does': 'x' }));
  });

  it('is told apart from your own saved prompts', () => {
    expect(isBuiltInPrompt(prompt)).toBe(true);
    expect(isBuiltInPrompt({ id: prompt.id, scope: { kind: 'personal', root: '/repo' } })).toBe(false);
    expect(isBuiltInPrompt({ id: 'create-a-canvas', scope: { kind: 'global' } })).toBe(false);
    expect(startValues({ id: 'mine', scope: { kind: 'global' } })).toEqual({});
  });

  it('has a valid id, name and command for each built-in prompt', () => {
    for (const b of BUILT_IN_PROMPTS) {
      expect(b.prompt.id).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
      expect(b.prompt.name.length).toBeLessThanOrEqual(PROMPT_NAME_MAX);
      expect(b.command).toMatch(/^[a-z0-9-]+$/);
    }
  });
});
