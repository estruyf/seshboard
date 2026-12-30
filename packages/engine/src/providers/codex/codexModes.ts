import type { PermissionMode, ProviderMode } from '@seshboard/protocol';
import type { AskForApproval, SandboxMode, SandboxPolicy, WorkspaceWriteConfig } from './protocol.ts';

/**
 * Seshboard's modes for a Codex session, named as Claude Code's. Codex splits each into a sandbox (what a command may
 * touch without asking) and an approval policy (when it asks), set on every turn (`codexTurnSettings`), so a change here
 * applies from the next message, to sessions already running too. Seshboard never offers `danger-full-access`.
 */
export const CODEX_MODES: ProviderMode[] = [
  { value: 'default', label: 'Ask before edits', description: 'Approve every edit, and commands that leave the sandbox' },
  { value: 'acceptEdits', label: 'Accept edits', description: 'Edits in the folder apply, commands outside it still ask' },
  { value: 'plan', label: 'Plan mode', description: 'Codex plans before it changes anything' },
  // With approval `never` Codex calls MCP tools without asking, and its sandbox does not reach those (`noMcpConfig`).
  { value: 'auto', label: 'Auto mode', description: "Codex keeps going in the folder's sandbox, without asking", neverAsks: true },
  { value: 'dontAsk', label: "Don't ask", description: 'Sandbox reads run, the rest is refused' },
];

/** What one of Seshboard's modes is in Codex. */
export interface CodexModeSettings {
  sandbox: SandboxMode;
  approvalPolicy: AskForApproval;
  /** Codex's own plan mode, through `turn/start`'s experimental `collaborationMode`. */
  plan: boolean;
}

const MODES: Record<'default' | 'acceptEdits' | 'plan' | 'auto', CodexModeSettings> = {
  default: { sandbox: 'read-only', approvalPolicy: 'on-request', plan: false },
  acceptEdits: { sandbox: 'workspace-write', approvalPolicy: 'on-request', plan: false },
  plan: { sandbox: 'read-only', approvalPolicy: 'on-request', plan: true },
  auto: { sandbox: 'workspace-write', approvalPolicy: 'never', plan: false },
};

/**
 * A mode's sandbox and approval policy. A read-only session (a pipeline's read-only step, Ask about this session) is
 * read-only whatever its mode, and never asks: Codex's sandbox refuses what would write. A mode Codex has no row for
 * is Ask before edits: Don't ask too, where the host refuses each request itself (`ProviderHosts`), and `bypassPermissions`.
 */
export function codexModeSettings(mode: PermissionMode, readOnly = false): CodexModeSettings {
  if (readOnly) return { sandbox: 'read-only', approvalPolicy: 'never', plan: false };
  return mode in MODES ? MODES[mode as keyof typeof MODES] : MODES.default;
}

/**
 * A sandbox as `turn/start` takes it. The workspace sandbox keeps what the user set in Codex's own config
 * (`[sandbox_workspace_write]`: the network, more writable roots, the temp folders), since a turn's policy replaces it.
 * Without it, Codex's defaults: the network off, as in its CLI.
 */
export function sandboxPolicy(sandbox: SandboxMode, writableRoots: readonly string[] = [], workspace: WorkspaceWriteConfig | null = null): SandboxPolicy {
  if (sandbox === 'read-only') return { type: 'readOnly', networkAccess: false };
  const roots = [...new Set([...(workspace?.writable_roots ?? []), ...writableRoots])];
  return { type: 'workspaceWrite', writableRoots: roots, networkAccess: workspace?.network_access === true, excludeTmpdirEnvVar: workspace?.exclude_tmpdir_env_var === true, excludeSlashTmp: workspace?.exclude_slash_tmp === true };
}

/** `[sandbox_workspace_write]` in Codex's config, as `config/read` gives it; anything else in it is dropped. */
export function workspaceWriteConfig(config: Record<string, unknown> | null | undefined): WorkspaceWriteConfig | null {
  const table = config?.sandbox_workspace_write;
  if (!table || typeof table !== 'object') return null;
  const t = table as Record<string, unknown>;
  const roots = Array.isArray(t.writable_roots) ? t.writable_roots.filter((root): root is string => typeof root === 'string') : [];
  return { writable_roots: roots, network_access: t.network_access === true, exclude_tmpdir_env_var: t.exclude_tmpdir_env_var === true, exclude_slash_tmp: t.exclude_slash_tmp === true };
}

/**
 * The reasoning summary a turn asks for. Without one, a model tells nothing of its thinking (a long gap in the session),
 * so `auto` goes unless the user set `model_reasoning_summary` in Codex's config, which then decides. Undefined: send none.
 */
export function reasoningSummary(config: Record<string, unknown> | null | undefined): 'auto' | undefined {
  return config && config.model_reasoning_summary == null ? 'auto' : undefined;
}

/**
 * The mode a thread's settings (`thread/settings/updated`) stand for, as Seshboard names them; null for settings that
 * match none of the four (a sandbox Seshboard never asks for), so the mode shown stays. Plan mode is the collaboration
 * mode; the rest is the sandbox and the approval policy, as `MODES` has them.
 */
export function modeOfSettings(settings: { collaborationMode?: { mode?: unknown } | null; sandboxPolicy?: { type?: unknown } | null; approvalPolicy?: unknown }): PermissionMode | null {
  if (settings.collaborationMode?.mode === 'plan') return 'plan';
  const sandbox = settings.sandboxPolicy?.type;
  if (sandbox === 'readOnly') return settings.approvalPolicy === 'on-request' ? 'default' : null;
  if (sandbox === 'workspaceWrite') return settings.approvalPolicy === 'never' ? 'auto' : settings.approvalPolicy === 'on-request' ? 'acceptEdits' : null;
  return null;
}

/** A mode as Codex has it: the four it offers, and Ask before edits for any other (`codexModeSettings`). */
export const codexModeOf = (mode: PermissionMode): PermissionMode => (mode === 'acceptEdits' || mode === 'plan' || mode === 'auto' ? mode : 'default');
