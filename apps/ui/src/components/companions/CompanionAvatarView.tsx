import type { CSSProperties } from 'react';
import { AVATAR_STATE_WORDS, COMPANION_COLORS, faceSvgContent, facePaint, type AvatarSize, type AvatarState, type CompanionAppearance, type CompanionBody, type CompanionColor } from '@seshboard/protocol/client';

/** What an avatar needs of a companion. */
export interface AvatarCompanion {
  name: string;
  appearance: CompanionAppearance;
  body: CompanionBody;
  color: CompanionColor;
}

/** The status dot on the plain initial, in the state's colour (the app's status colours). */
const DOT: Record<AvatarState, string> = { question: 'bg-warn', working: 'bg-accent-ink', done: 'bg-unread', error: 'bg-error', looking: 'bg-link', idle: 'bg-faint', sleeping: 'bg-faint' };

export interface AvatarViewProps {
  companion: AvatarCompanion;
  /** Its state; `default` only in pickers and previews (upright eyes), never for a live companion. */
  state: AvatarState | 'default';
  size: AvatarSize;
  /** Dark mode: the companion colour's dark value. */
  dark: boolean;
  /**
   * Whether the avatar names itself (`role="img"` with "Nova, has a question"). Off where the name is in the text
   * beside it: it is then `aria-hidden`.
   */
  labelled?: boolean;
  /** Classes the motion adds (the hop, the blink); none with reduced motion. */
  motion?: string;
  /** The pupils' shift toward the cursor (its own page), at most 2px. */
  look?: { x: number; y: number };
  className?: string;
}

/**
 * A companion's avatar as drawn (#424): its body with the state's eyes (and the sign at 64px and up), the visor head at
 * 24px and less, or its initial on a round tile in its colour with a status dot. At 32px a question gets a "?" badge.
 * No stores, so it renders in tests; `CompanionAvatar` reads the mode and the motion.
 */
export function CompanionAvatarView({ companion, state, size, dark, labelled = true, motion = '', look, className = '' }: AvatarViewProps) {
  const words = state === 'default' ? companion.name : `${companion.name}, ${AVATAR_STATE_WORDS[state]}`;
  const a11y = labelled ? { role: 'img', 'aria-label': words } : { 'aria-hidden': true };
  const box = { width: size, height: size };
  if (companion.appearance === 'initial') {
    const color = COMPANION_COLORS[companion.color][dark ? 'dark' : 'light'];
    const dot = Math.max(6, Math.round(size * 0.3));
    return (
      <span {...a11y} style={box} className={`relative inline-flex shrink-0 ${className}`} data-companion-avatar="initial" data-avatar-state={state} data-avatar-size={size}>
        <span style={{ background: color, color: dark ? '#1d1b2a' : '#fff', fontSize: Math.round(size * 0.5) }} className="flex size-full items-center justify-center rounded-full leading-none font-semibold">
          {companion.name.slice(0, 1).toUpperCase()}
        </span>
        {state !== 'default' && <span style={{ width: dot, height: dot }} className={`absolute -right-px -bottom-px rounded-full ring-2 ring-sidebar ${DOT[state]}`} data-avatar-dot={state} />}
      </span>
    );
  }
  const paint = facePaint(companion.color, dark);
  const shift = look ? `translate(${Math.max(-2, Math.min(2, look.x))}px, ${Math.max(-2, Math.min(2, look.y))}px)` : undefined;
  return (
    <span {...a11y} style={box} className={`relative inline-flex shrink-0 ${motion} ${className}`} data-companion-avatar="face" data-avatar-state={state} data-avatar-size={size} data-avatar-body={companion.body}>
      {/* Built from constants and a palette colour only (companionFaces.ts): no text of anyone's goes into it. */}
      <svg viewBox="0 0 120 120" width={size} height={size} className="companion-face overflow-visible" style={shift ? ({ '--companion-look': shift } as CSSProperties) : undefined} dangerouslySetInnerHTML={{ __html: faceSvgContent(companion.body, state, size, paint) }} />
      {size === 32 && state === 'question' && (
        <span className="companion-question-badge absolute -top-1 -right-1 flex size-[15px] items-center justify-center rounded-full bg-[#005cc5] text-[10px] leading-none font-bold text-white ring-2 ring-sidebar" aria-hidden data-avatar-badge>
          ?
        </span>
      )}
    </span>
  );
}
