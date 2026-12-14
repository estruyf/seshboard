import { PROVIDER_NAMES, type OptionalProvider, type ProviderFeature, type SessionProvider } from '@seshboard/protocol';

/**
 * The profile a trigger's pipeline run uses, and the provider it moves the steps to. The trigger's own profile, else
 * the project's (what its editor shows as the tool), so a Copilot project runs its pipeline on Copilot. Pure, with a test.
 */
export function triggerRunTarget(
  profileId: string | null,
  projectRoot: string,
  profiles: { forProject(root: string): string; providerOf(id: string): SessionProvider },
): { profileId: string; provider: OptionalProvider | null } {
  const id = profileId ?? profiles.forProject(projectRoot);
  const provider = profiles.providerOf(id);
  return { profileId: id, provider: provider === 'claude' ? null : provider };
}

/**
 * The profile a Claude Code step (or anything else a run asks Claude Code for: its commit message, its actions' environment)
 * uses: always a Claude Code profile, never a provider's. The run's own when it is Claude Code's, else the project's
 * when that is, else the built-in one.
 */
export function claudeProfileFor(runProfileId: string | null, projectProfileId: string, isClaudeProfile: (id: string) => boolean, builtIn: string): string {
  for (const id of [runProfileId, projectProfileId]) if (id && isClaudeProfile(id)) return id;
  return builtIn;
}

/**
 * The profile whose usage limit holds a run's next step: the Claude Code profile for a Claude Code step, the profile the
 * step will run on for a step on another provider (`providerProfile`, null when there is none: the step then fails to
 * start with its own message instead of waiting).
 */
export function limitProfileFor(step: { provider?: OptionalProvider } | undefined, claudeProfile: string, providerProfile: (provider: OptionalProvider) => string | null = () => null): string | null {
  return step?.provider ? providerProfile(step.provider) : claudeProfile;
}

/** A tool a run's steps can run with, as an approval card offers it: Claude Code, or one provider's profile. */
export interface RunTool {
  /** `claude`, or the provider profile's id. */
  value: string;
  provider: OptionalProvider | null;
  profileId: string | null;
  label: string;
}

export const CLAUDE_RUN_TOOL: RunTool = { value: 'claude', provider: null, profileId: null, label: PROVIDER_NAMES.claude };

/**
 * The tools a run can be put on: Claude Code first, then each profile of a provider that can start sessions and runs
 * pipelines (`pipeline` in its `supports`), named by its provider, with the profile's name when the provider has several.
 */
export function runTools(profiles: ReadonlyArray<{ id: string; name: string; provider: SessionProvider }>, providers: ReadonlyArray<{ id: OptionalProvider; canStart: boolean; supports: readonly ProviderFeature[] }>): RunTool[] {
  const tools: RunTool[] = [CLAUDE_RUN_TOOL];
  for (const info of providers) {
    if (!info.canStart || !info.supports.includes('pipeline')) continue;
    const own = profiles.filter((p) => p.provider === info.id);
    for (const profile of own) tools.push({ value: profile.id, provider: info.id, profileId: profile.id, label: own.length > 1 ? `${PROVIDER_NAMES[info.id]} (${profile.name})` : PROVIDER_NAMES[info.id] });
  }
  return tools;
}

/** The tool a card's answer picked, among those it offered: anything else (or nothing) is Claude Code, the default of an inferred start. */
export function pickedRunTool(tools: readonly RunTool[], value: string | undefined): RunTool {
  return tools.find((t) => t.value === value) ?? CLAUDE_RUN_TOOL;
}
