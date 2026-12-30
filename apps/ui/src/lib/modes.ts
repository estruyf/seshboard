import type { NewSessionMode, PermissionMode, ProviderMode } from '@seshboard/protocol/client';

export const MODE_LABEL: Record<PermissionMode, string> = {
  default: 'Ask before edits',
  acceptEdits: 'Accept edits',
  plan: 'Plan mode',
  auto: 'Auto mode',
  dontAsk: "Don't ask",
  bypassPermissions: 'Bypass permissions',
};

/** The line under Settings › New sessions › Global permission mode, also what Settings' search shows. */
export const GLOBAL_MODE_DETAIL = 'What new sessions start in, unless their Claude profile or project sets a mode. A session can still change it. A link never starts in Auto mode.';

/** The lines under Settings › New sessions › Global model and Global effort, also what Settings' search shows. */
export const GLOBAL_MODEL_DETAIL = 'What new sessions start on, unless their Claude profile or project sets a model. A session can still change it.';
export const GLOBAL_EFFORT_DETAIL = 'How hard new sessions think, unless their Claude profile or project sets an effort. A session can still change it.';
export const GLOBAL_FALLBACK_DETAIL = 'Claude Code switches to this model when the main one is overloaded or unavailable, unless the Claude profile or project sets one. The main model is tried again on each turn.';

/** The global permission mode as a menu names it: its mode, or the one picked last. */
export const globalModeLabel = (setting: NewSessionMode) => (setting === 'remember' ? 'Last picked' : MODE_LABEL[setting]);

/** The status dot per mode, as a theme colour. */
export const MODE_DOT: Partial<Record<PermissionMode, string>> = {
  default: 'bg-ok',
  acceptEdits: 'bg-link',
  plan: 'bg-faint',
  auto: 'bg-accent-ink',
  dontAsk: 'bg-muted',
};

/** Modes offered in menus. Bypass is left out on purpose. */
export const MODE_CHOICES: PermissionMode[] = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk'];

/**
 * The modes a menu offers for a session: its provider's own (`own`), else Claude Code's. The current one is always
 * there, so the checked one shows.
 */
export function offeredModes(own: readonly Pick<ProviderMode, 'value'>[] | null | undefined, current: PermissionMode): PermissionMode[] {
  return [...new Set([...(own ? own.map((m) => m.value) : MODE_CHOICES), current])];
}

/** ⇧Tab cycles like the Claude Code CLI. */
export function nextMode(mode: PermissionMode): PermissionMode {
  const cycle: PermissionMode[] = ['default', 'acceptEdits', 'plan'];
  const index = cycle.indexOf(mode);
  return cycle[(index + 1) % cycle.length]!;
}

/**
 * ⇧Tab with another provider: the next of its own modes, in its order; null when it has none. Never Bypass permissions,
 * which one press too many would turn on: that is picked in the menu.
 */
export function nextProviderMode(modes: readonly Pick<ProviderMode, 'value'>[], mode: PermissionMode): PermissionMode | null {
  const cycle: PermissionMode[] = modes.map((m) => m.value).filter((value) => value !== 'bypassPermissions');
  return cycle[(cycle.indexOf(mode) + 1) % cycle.length] ?? null;
}

/** A random three-word worktree name; shared with the engine, which names a queued item's worktree the same way. */
export { randomWorktreeName } from '@seshboard/protocol/client';
