import { describe, expect, it } from 'vitest';
import { blanksOf, fill, missing, PROMPT_NAME_MAX } from '@seshboard/protocol/client';
import { BUILT_IN_PROMPTS, CANVAS_SCOPES, CREATE_CANVAS, isBuiltInPrompt, startValues } from './builtInPrompts.ts';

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

  it('tells the agent to read canvas_guide and use the theme colours', () => {
    const text = fill(prompt.text, { for: 'all my projects', 'what it does': 'list my open pull requests' });
    expect(text.startsWith('Create a canvas for all my projects. It should: list my open pull requests')).toBe(true);
    for (const words of ['canvas_guide', 'save_canvas', 'open_canvas', '--sb-*', '.seshboard/canvases']) expect(text).toContain(words);
    expect(text).not.toMatch(/—/);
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
