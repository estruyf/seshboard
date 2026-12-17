import type { Choice } from './options.ts';

/**
 * New session's Options row on a phone: two lines that sum up the choices ("Personal · Default model · Auto", "This
 * folder on dev · one session"), each part marked when it differs from the project's defaults (the row shows those in
 * the accent colour), and whether Start can start yet. Pure, with tests.
 */

export interface SummaryPart {
  text: string;
  /** Not the project's default: picked for this session. */
  changed: boolean;
}

export interface OptionsSummary {
  first: SummaryPart[];
  second: SummaryPart[];
  /** Both lines in one, for the row's label. */
  label: string;
}

/** What the summary says, worded by the caller (the model's name, the mode's word) so it stays the lists' words. */
export interface SummaryInput {
  choice: Choice;
  defaults: Choice;
  /** The project's profile: another one is a change. */
  baseProfile: string;
  /** The profile's name; null with one profile, when there's nothing to pick. */
  profile: string | null;
  model: string;
  /** The effort's word; null while it is the model's own and unchanged. */
  effort: string | null;
  mode: string;
  /** The branch it starts on in the project's folder (null: not known), and whether you picked it. */
  branch: string | null;
  branchPicked: boolean;
  /** Where a new worktree starts, by name ("origin/dev"); null when the computer can't say. */
  base?: string | null;
  /** The pipeline Run as picked; null for one session. */
  pipeline: string | null;
  /** Run as › Orchestrator: the session hands the tasks to sessions it starts. */
  orchestrator?: boolean;
}

/** The last part of the second line: what Run as picked, when it isn't a pipeline. */
const runAsPart = (orchestrator: boolean | undefined): SummaryPart => (orchestrator ? { text: 'orchestrator', changed: true } : { text: 'one session', changed: false });

export function optionsSummary(input: SummaryInput): OptionsSummary {
  const { choice, defaults } = input;
  const first: SummaryPart[] = [
    ...(input.profile ? [{ text: input.profile, changed: choice.profileId !== input.baseProfile }] : []),
    { text: input.model, changed: choice.model !== defaults.model },
    ...(input.effort ? [{ text: input.effort, changed: choice.effort !== defaults.effort }] : []),
    { text: input.mode, changed: choice.permissionMode !== defaults.permissionMode },
  ];
  // A pipeline makes its own worktree for its steps.
  const second: SummaryPart[] = input.pipeline
    ? [{ text: `Runs as ${input.pipeline}`, changed: true }]
    : [
        choice.worktree ? { text: input.base ? `New worktree from ${input.base}` : 'New worktree', changed: choice.worktree !== defaults.worktree || choice.baseRef !== defaults.baseRef } : { text: input.branch ? `This folder on ${input.branch}` : 'This folder', changed: choice.worktree !== defaults.worktree || input.branchPicked },
        runAsPart(input.orchestrator),
      ];
  const line = (parts: SummaryPart[]) => parts.map((p) => p.text).join(' · ');
  return { first, second, label: `${line(first)}, ${line(second)}` };
}

/**
 * The Options row with another provider (GitHub Copilot): who runs it, its model and its mode. It works in the
 * project's folder as it is: worktrees, branches and pipelines are Claude Code's.
 */
export function providerSummary({ provider, model, effort, mode, orchestrator }: { provider: string; model: string; effort?: string | null; mode: string; orchestrator?: boolean }): OptionsSummary {
  const first: SummaryPart[] = [
    { text: provider, changed: true },
    { text: model, changed: false },
    ...(effort ? [{ text: effort, changed: false }] : []),
    { text: mode, changed: false },
  ];
  const second: SummaryPart[] = [
    { text: 'This folder', changed: false },
    runAsPart(orchestrator),
  ];
  const line = (parts: SummaryPart[]) => parts.map((p) => p.text).join(' · ');
  return { first, second, label: `${line(first)}, ${line(second)}` };
}

/**
 * Whether Start (or Send) can go now, and if not, why: the words its button says to a screen reader and a long press.
 * `blocked`: why the provider picked can't start a session (install it, or sign in with its CLI), or that it is asked.
 * `attached`: images or files that go as the message without text, where the computer takes them alone.
 */
export function startState({ connected, project, text, attached = false, busy, reading, blocked = null }: { connected: boolean; project: boolean; text: string; attached?: boolean; busy: boolean; reading: boolean; blocked?: string | null }): { ready: boolean; reason: string | null } {
  if (!connected) return { ready: false, reason: 'Waiting for the connection' };
  if (blocked) return { ready: false, reason: blocked };
  if (!project) return { ready: false, reason: 'Pick a project first' };
  if (!text.trim() && !attached) return { ready: false, reason: 'Type a message first' };
  if (reading) return { ready: false, reason: 'Reading the attachments…' };
  if (busy) return { ready: false, reason: 'Starting…' };
  return { ready: true, reason: null };
}
