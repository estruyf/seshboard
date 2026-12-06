import { useEffect, useRef, useState, type AnimationEvent, type CSSProperties } from 'react';
import type { AvatarSize, AvatarState } from '@seshboard/protocol/client';
import { useDarkMode, useReducedMotion } from '../../lib/useMedia.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { CompanionAvatarView, type AvatarCompanion } from './CompanionAvatarView.tsx';
import { afterAnimation, loopState, MomentScheduler, motionClasses, motionMode, nextBlinkMs, playedOnce, pupilShift, type Moment, type MomentKind } from './companionMotion.ts';

/** How long the state-change hop takes (`companion-hop` in styles.css). */
const HOP_MS = 260;

/**
 * A companion's avatar (#424), in this window's mode, moving as Settings › Companions › Animations says (Off with
 * Reduce motion). A change of state plays one hop, with the new eyes at its top. `alive` (the companion's own page)
 * adds a blink every 4 to 7 seconds, pupils that follow the cursor a little, and its moments; `moments` gives the
 * moments alone (the rail). `loop` lets Lively play the state's loop (the page, the corner peek, the one companion of
 * the sidebar and the rail that may).
 */
export function CompanionAvatar({ companion, state, size, labelled = true, alive = false, moments = alive, loop = false, moment = null, className = '' }: { companion: AvatarCompanion; state: AvatarState | 'default'; size: AvatarSize; labelled?: boolean; alive?: boolean; moments?: boolean; loop?: boolean; moment?: Moment | null; className?: string }) {
  const dark = useDarkMode();
  const reduced = useReducedMotion();
  const mode = motionMode(usePreferences((s) => s.prefs.companionAnimations), reduced);
  const still = mode === 'off';
  const [shown, setShown] = useState(state);
  const [hopping, setHopping] = useState(false);
  const [look, setLook] = useState<{ x: number; y: number } | undefined>(undefined);
  const ref = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState<MomentKind | null>(null);
  const [blinkEvery] = useState(() => nextBlinkMs());
  const key = companion.name;
  // Done's jumps and an error's shake play once per done or error, also across views (`playedOnce`).
  playedOnce.seen(key, state);
  const [, setPlayed] = useState(0);
  const settled = shown === 'done' && playedOnce.has(key, 'done');
  const shake = shown === 'error' && size >= 64 && !playedOnce.has(key, 'error');

  // Its moments (Lively): one every few minutes at most, never during a question or an error.
  const scheduler = useRef<MomentScheduler | null>(null);
  useEffect(() => {
    if (!moments || mode !== 'lively') return;
    const s = new MomentScheduler(setPlaying);
    scheduler.current = s;
    return () => (s.dispose(), (scheduler.current = null), setPlaying(null));
  }, [moments, mode]);
  useEffect(() => scheduler.current?.state(state), [state, moments, mode]);
  // A moment asked just now; one asked before this face was drawn is over.
  useEffect(() => {
    if (moment && Date.now() - moment.at < 5_000) scheduler.current?.request(moment.kind, state);
  }, [moment?.at]);

  // A new state: one hop, the eyes swapped at its top. Without motion, at once.
  useEffect(() => {
    if (state === shown) return;
    if (still) return setShown(state);
    setHopping(true);
    const swap = setTimeout(() => setShown(state), HOP_MS / 2);
    const land = setTimeout(() => setHopping(false), HOP_MS);
    return () => (clearTimeout(swap), clearTimeout(land));
  }, [state, shown, still]);

  // Its own page: the pupils toward the cursor.
  useEffect(() => {
    if (!alive || still) return;
    const move = (event: PointerEvent) => {
      const rect = ref.current?.getBoundingClientRect();
      if (rect) setLook(pupilShift({ x: event.clientX, y: event.clientY }, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }));
    };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, [alive, still]);

  const onAnimationEnd = (event: AnimationEvent) => {
    const after = afterAnimation(event.animationName);
    if (after === 'settle' && shown === 'done') playedOnce.mark(key, 'done');
    else if (after === 'shaken' && shown === 'error') playedOnce.mark(key, 'error');
    else return;
    setPlayed((n) => n + 1);
  };

  const loopOf = loopState({ mode, state: shown, size, loop, settled });
  const motion = motionClasses({ mode, hopping, blinks: alive, moment: playing, loop: loopOf, size, shake });
  const style = alive && !still ? ({ '--companion-blink-every': `${blinkEvery}ms` } as CSSProperties) : undefined;
  return (
    <span ref={ref} className="inline-flex shrink-0" style={style} onAnimationEnd={onAnimationEnd}>
      <CompanionAvatarView companion={companion} state={shown} size={size} dark={dark} labelled={labelled} motion={motion} {...(alive && !still && look ? { look } : {})} className={className} />
    </span>
  );
}
