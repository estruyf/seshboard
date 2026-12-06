import { useEffect, useRef, useState } from 'react';
import type { AvatarSize, AvatarState } from '@seshboard/protocol/client';
import { useDarkMode, useReducedMotion } from '../../lib/useMedia.ts';
import { CompanionAvatarView, type AvatarCompanion } from './CompanionAvatarView.tsx';
import { mayHaveMoment, motionClasses, nextBlinkMs, pupilShift, type Moment } from './companionMotion.ts';

/** How long the state-change hop takes (`companion-hop` in styles.css). */
const HOP_MS = 260;

/**
 * A companion's avatar (#424), in this window's mode. A change of state plays one hop, with the new eyes at its top.
 * `alive` (the companion's own page only) adds a blink every 4 to 7 seconds and pupils that follow the cursor a little.
 * With reduced motion nothing moves; the eyes still change with the state.
 */
export function CompanionAvatar({ companion, state, size, labelled = true, alive = false, moment = null, className = '' }: { companion: AvatarCompanion; state: AvatarState | 'default'; size: AvatarSize; labelled?: boolean; alive?: boolean; moment?: Moment | null; className?: string }) {
  const dark = useDarkMode();
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(state);
  const [hopping, setHopping] = useState(false);
  const [blinking, setBlinking] = useState(false);
  const [look, setLook] = useState<{ x: number; y: number } | undefined>(undefined);
  const ref = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState<Moment['kind'] | null>(null);
  const lastMoment = useRef(0);

  // A little moment on its own page (a stretch, a hop, looking away): one every few minutes at most.
  useEffect(() => {
    if (!alive || reduced || !moment || state === 'default' || !mayHaveMoment(state, lastMoment.current, moment.at)) return;
    lastMoment.current = moment.at;
    setPlaying(moment.kind);
    const done = setTimeout(() => setPlaying(null), 700);
    return () => clearTimeout(done);
  }, [alive, reduced, moment?.at]);

  // A new state: one hop, the eyes swapped at its top. Without motion, at once.
  useEffect(() => {
    if (state === shown) return;
    if (reduced) return setShown(state);
    setHopping(true);
    const swap = setTimeout(() => setShown(state), HOP_MS / 2);
    const land = setTimeout(() => setHopping(false), HOP_MS);
    return () => (clearTimeout(swap), clearTimeout(land));
  }, [state, shown, reduced]);

  // Its own page: a blink now and then, and the pupils toward the cursor.
  useEffect(() => {
    if (!alive || reduced) return;
    let timer: ReturnType<typeof setTimeout>;
    const blink = () => {
      timer = setTimeout(() => {
        setBlinking(true);
        timer = setTimeout(() => (setBlinking(false), blink()), 180);
      }, nextBlinkMs());
    };
    blink();
    const move = (event: PointerEvent) => {
      const rect = ref.current?.getBoundingClientRect();
      if (rect) setLook(pupilShift({ x: event.clientX, y: event.clientY }, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }));
    };
    window.addEventListener('pointermove', move);
    return () => (clearTimeout(timer), window.removeEventListener('pointermove', move));
  }, [alive, reduced]);

  return (
    <span ref={ref} className="inline-flex shrink-0">
      <CompanionAvatarView companion={companion} state={shown} size={size} dark={dark} labelled={labelled} motion={motionClasses({ reduced, hopping, blinking, moment: playing })} {...(alive && !reduced && look ? { look } : {})} className={className} />
    </span>
  );
}
