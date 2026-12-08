import type { AvatarSize, AvatarState } from '@seshboard/protocol/client';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import type { AvatarCompanion } from './CompanionAvatarView.tsx';
import type { Moment } from './companionMotion.ts';

/**
 * A companion's face at a size between the five it draws (the panel header's 56px, the chat's 28px): the next size up,
 * scaled down, so its loop and moments still play.
 */
export function CompanionHead({ companion, state, px, from, loop = false, moments = false, moment = null }: { companion: AvatarCompanion; state: AvatarState | 'default'; px: number; from: AvatarSize; loop?: boolean; moments?: boolean; moment?: Moment | null }) {
  return (
    <span className="relative block shrink-0" style={{ width: px, height: px }} data-companion-head={px}>
      <span className="absolute top-0 left-0 origin-top-left" style={{ transform: `scale(${px / from})` }}>
        <CompanionAvatar companion={companion} state={state} size={from} labelled={false} loop={loop} moments={moments} moment={moment} />
      </span>
    </span>
  );
}
