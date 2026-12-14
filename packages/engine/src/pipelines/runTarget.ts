import type { OptionalProvider, SessionProvider } from '@seshboard/protocol';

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
