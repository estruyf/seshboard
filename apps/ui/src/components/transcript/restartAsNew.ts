import type { SessionHostInfo } from '@seshboard/protocol/client';
import { startedWith, type NewSessionStart } from '../newSession/startSession.ts';

/**
 * How to start again a session whose Claude Code stopped before it wrote a transcript (it failed at once: not
 * logged in, a folder it couldn't start in). There is nothing on disk to resume, and the engine only knows a
 * session's folder from its transcript or the live registry, so a message sent to it can't go anywhere. It
 * starts a new session instead: in the same folder, with the same profile, model, effort and mode. One started in this
 * window (`startedWith`) also gets the worktree, base branch and branch it asked for. A worktree made before it failed
 * is used again rather than made twice.
 *
 * Null when the message goes to the session as usual: it runs here, it has a transcript, or another
 * Claude Code window has it open (the registry knows its folder then).
 */
export function restartAsNew(
  host: SessionHostInfo | undefined,
  { hasTranscript, openElsewhere }: { hasTranscript: boolean; openElsewhere: boolean },
): Omit<NewSessionStart, 'prompt' | 'attachments'> | null {
  if (!host || (host.state !== 'error' && host.state !== 'closed') || hasTranscript || openElsewhere) return null;
  const settings: Pick<NewSessionStart['choices'], 'model' | 'permissionMode' | 'effort'> = { model: host.model ?? '', permissionMode: host.permissionMode, effort: host.effort ?? '' };
  const first = startedWith.get(host.sessionId);
  if (!first) {
    return { cwd: host.cwd, choices: { ...settings, workspace: 'current', baseRef: 'fresh', branch: '' }, worktree: false, currentBranch: null, profileId: host.profileId };
  }
  // The session moves to its worktree once that is made (`.claude/worktrees/<name>`).
  const made = first.worktree && host.cwd.replaceAll('\\', '/').concat('/').includes(`/.claude/worktrees/${first.worktreeName}/`);
  const { github, ...rest } = first;
  return {
    ...rest,
    cwd: host.cwd,
    choices: { ...first.choices, ...settings, ...(made ? { workspace: 'current' as const, branch: '' } : {}) },
    worktree: first.worktree && !made,
    profileId: host.profileId,
    ...(github ? { github: made ? { origin: github.origin } : github } : {}),
  };
}
