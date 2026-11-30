/*
 * Prompts Seshboard ships, offered as commands in the message box's / list (docs/canvases.md, Making a canvas). Each one
 * fills the box as a saved prompt does, blanks and all, with only the request in it: the steps for the agent stay out
 * of the box (they read as part of what you type) and are added when it sends. They are not in the saved prompts'
 * lists: nobody edits or deletes them, and they are not counted. Pure, for testing.
 */
import type { SavedPrompt } from '@seshboard/protocol/client';

/** A prompt Seshboard ships: the prompt, how the / list shows it, and what its blanks start with. */
export interface BuiltInPrompt {
  /** The command's name in the / list, without the `/`. */
  command: string;
  /** The line next to it in the list. */
  description: string;
  prompt: SavedPrompt;
  /** Blanks filled from the start, by name: a choice's usual option. */
  values: Record<string, string>;
  /** The steps for the agent, added under the prompt when it sends, for the blanks as filled. Not shown in the box. */
  instructions?(values: Record<string, string>): string;
}

/** The scopes of `/create-canvas`, as its choice shows them. The first is where it starts. */
export const CANVAS_SCOPES = ['this project', 'all my projects'] as const;

/**
 * `/create-canvas`: the agent builds a canvas, for this project or one of the user's own, with `canvas_guide`. The
 * text works for every agent Seshboard runs, since every one has the `seshboard` tools.
 */
export const CREATE_CANVAS: BuiltInPrompt = {
  command: 'create-canvas',
  description: 'Build a canvas with the agent, for this project or all your projects',
  prompt: {
    // An id a saved prompt of the user's is unlikely to have (one made from the name "Create a canvas" is `create-a-canvas`).
    id: 'seshboard-create-canvas',
    name: 'Create a canvas',
    text: `Create a canvas for {{for:choice=${CANVAS_SCOPES.join('|')}}}. It should: {{what it does}}`,
    scope: { kind: 'global' },
    createdAt: 0,
    updatedAt: 0,
    uses: 0,
    lastUsedAt: null,
  },
  values: { for: CANVAS_SCOPES[0] },
  // Only the chosen scope's step, so the agent isn't told about the other one.
  instructions: (values) =>
    [
      'Call canvas_guide first and follow it.',
      values.for === CANVAS_SCOPES[1]
        ? 'Put it in my canvases folder. Ask me which projects it works on, then save that with save_canvas.'
        : "Put it in this project's .seshboard/canvases folder.",
      "Use Seshboard's theme colours (the --sb-* variables in canvas_guide), unless I ask for other colours. Give it an icon. When it is written, open it with open_canvas.",
    ].join('\n'),
};

export const BUILT_IN_PROMPTS: readonly BuiltInPrompt[] = [CREATE_CANVAS];

const builtIn = (prompt: Pick<SavedPrompt, 'id' | 'scope'>) => (prompt.scope.kind === 'global' ? BUILT_IN_PROMPTS.find((b) => b.prompt.id === prompt.id) : undefined);

/** True for a prompt Seshboard ships: it is never counted as used (it is in no list). */
export const isBuiltInPrompt = (prompt: Pick<SavedPrompt, 'id' | 'scope'>): boolean => builtIn(prompt) !== undefined;

/** The blanks a prompt starts with: a built-in one's defaults, none for the others. */
export const startValues = (prompt: Pick<SavedPrompt, 'id' | 'scope'>): Record<string, string> => ({ ...builtIn(prompt)?.values });

/**
 * The steps a built-in prompt adds when it sends, for these blanks; empty for the others. A draft kept from before the
 * steps left the box still has them in its text, so they aren't added twice.
 */
export function builtInInstructions(prompt: Pick<SavedPrompt, 'id' | 'scope'>, values: Record<string, string>, filled = ''): string {
  const steps = builtIn(prompt)?.instructions?.(values) ?? '';
  const first = steps.split('\n')[0]!;
  return first && filled.includes(first) ? '' : steps;
}
