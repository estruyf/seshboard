import { BUILT_IN_HIGHLIGHTS, type HighlightBlock, type HighlightOverride, type HighlightSettings, type OwnHighlight } from '@seshboard/protocol/client';

/** The same actions, in any order. */
const sameActions = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((action) => b.includes(action));

/**
 * The settings with a block saved: a built-in one keeps only what differs from how it came (its sentence, example,
 * actions and switch), so a later change to Seshboard's own wording still reaches it; your own replaces the one it
 * was (`previous`, its token before the edit) or goes at the end.
 */
export function withBlock(settings: HighlightSettings, block: HighlightBlock, previous?: string): HighlightSettings {
  const base = BUILT_IN_HIGHLIGHTS.find((b) => b.token === block.token);
  if (base) {
    const override: HighlightOverride = { token: block.token };
    if (block.when.trim() && block.when.trim() !== base.when) override.when = block.when.trim();
    if (block.example?.trim()) override.example = block.example.trim();
    if (!sameActions(block.actions, base.actions)) override.actions = [...block.actions];
    if (block.enabled !== base.enabled) override.enabled = block.enabled;
    const others = settings.overrides.filter((o) => o.token !== block.token);
    return { ...settings, overrides: Object.keys(override).length > 1 ? [...others, override] : others };
  }
  const own: OwnHighlight = {
    token: block.token,
    name: block.name.trim(),
    icon: block.icon,
    colour: block.colour,
    when: block.when.trim(),
    ...(block.example?.trim() ? { example: block.example.trim() } : {}),
    actions: [...block.actions],
    enabled: block.enabled,
  };
  const at = settings.own.findIndex((o) => o.token === (previous ?? block.token));
  return { ...settings, own: at >= 0 ? settings.own.map((o, i) => (i === at ? own : o)) : [...settings.own, own] };
}

/** The settings without one of your own blocks. */
export function withoutOwn(settings: HighlightSettings, token: string): HighlightSettings {
  return { ...settings, own: settings.own.filter((o) => o.token !== token) };
}

/** What is wrong with a block before it can be saved, or null. `taken`: the tokens of the other blocks. */
export function blockProblem(block: Pick<HighlightBlock, 'name' | 'token' | 'when'>, taken: readonly string[]): string | null {
  if (!block.name.trim()) return 'Give it a name.';
  if (!block.token) return 'Start the name with a letter.';
  if (taken.includes(block.token)) return `There is a block called [!${block.token}] already.`;
  if (!block.when.trim()) return 'Say when the agent should use it.';
  return null;
}
