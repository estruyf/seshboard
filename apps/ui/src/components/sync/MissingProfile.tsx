import { isProfileRef, missingProfileLine, parseProfileRef } from '@seshboard/protocol/client';
import { useProfiles } from '../../state/profilesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useSync } from '../../state/syncStore.ts';

/** Settings › Sync and backup, at Profiles. */
export function openSyncProfiles(): void {
  useSync.getState().setTab('profiles');
  useSessions.getState().openSettings('sync');
}

/** Why a schedule, trigger or queued prompt waits: the profile it was set up with isn't on this computer. Null: it is. */
export function useMissingProfile(profileId: string | null | undefined): string | null {
  const missing = useProfiles((s) => !!profileId && s.loaded && !s.profiles.some((p) => p.id === profileId));
  const names = useSync((s) => s.status?.profileNames);
  return missing ? missingProfileLine(profileId!, names) : null;
}

/** Whether matching a profile in Settings helps: it names a shared one (a removed profile, or one that doesn't sync, doesn't). */
export const canMatchProfile = (profileId: string | null | undefined): boolean => !!profileId && parseProfileRef(profileId)?.kind === 'shared';

/** "Uses the profile Work, which isn't matched on this computer · Match…", under a row. Nothing while the profile is here. */
export function MissingProfile({ profileId, className = '' }: { profileId: string | null | undefined; className?: string }) {
  const line = useMissingProfile(profileId);
  if (!line) return null;
  return (
    <span className={`block truncate text-meta text-caution ${className}`} data-tooltip={line} data-missing-profile={isProfileRef(profileId!) ? 'match' : 'gone'}>
      {line}
      {canMatchProfile(profileId) && (
        <>
          {' · '}
          <button type="button" className="text-link hover:underline" onClick={(e) => (e.stopPropagation(), openSyncProfiles())} data-missing-profile-match>
            Match…
          </button>
        </>
      )}
    </span>
  );
}
