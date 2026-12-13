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
