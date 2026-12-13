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
 * The provider an inferred run (no `runOn`: an agent's `run_pipeline`, the phone, another computer) moves its steps to.
 * Normally none: the run stays on Claude Code, wherever its parent session runs. When there is no Claude Code login on
 * this machine it would fail, so it uses the parent session's provider instead. `claudeSignedIn` reads the account
 * Claude Code keeps in its config (`readAccount`), never a credential.
 */
export function inferredRunProvider(runOn: OptionalProvider | null, parentProvider: SessionProvider | null, claudeSignedIn: boolean): OptionalProvider | null {
  if (runOn) return runOn;
  return !claudeSignedIn && parentProvider && parentProvider !== 'claude' ? parentProvider : null;
}

/**
 * The profile whose usage limit holds a run's next step: the Claude Code profile for a Claude Code step, none for a step
 * on another provider (only Claude Code's host records a limit, so a provider's step would wait on Claude's reset).
 */
export function limitProfileFor(step: { provider?: OptionalProvider } | undefined, claudeProfile: string): string | null {
  return step?.provider ? null : claudeProfile;
}
