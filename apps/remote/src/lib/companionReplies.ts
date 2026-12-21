export {
  type PhoneJob,
  phoneJobState,
  phoneJobs,
  companionPhoneJobs,
  type PhoneJobSteps,
  phoneJobSteps,
  phoneMoveOn,
  type PhoneThreadTarget,
  phoneThreadSend,
  phoneThreadMessage,
  phoneCardLine,
  phoneStartedLine,
  phoneKeyOf,
} from '@seshboard/protocol/remote-client';

/** How far right a finger goes before letting go starts a reply. */
export const REPLY_SWIPE = 64;

/** Whether letting go of a swipe here replies. How far it went up or down doesn't count: the list stays put meanwhile. */
export const swipeReplies = (dx: number): boolean => dx >= REPLY_SWIPE;

/** How long a finger rests on a message before it is a long press, which selects text: no tap and no swipe. */
export const LONG_PRESS = 450;

/** What a drag turns out to be once the finger moved enough: a swipe to reply, something else (a scroll, or a finger that rested first), or nothing yet. */
export function swipeAxis(dx: number, dy: number, heldFor = 0): 'x' | 'y' | null {
  if (Math.hypot(dx, dy) <= 8) return null;
  return dx > Math.abs(dy) && heldFor < LONG_PRESS ? 'x' : 'y';
}

/** A tap on a bubble, which opens its row of actions: short, in one place, and not the one that ends a selection. */
export const isTap = ({ dx, dy, heldFor, selected }: { dx: number; dy: number; heldFor: number; /** Text was selected when the finger came down, or is now. */ selected: boolean }): boolean => !selected && heldFor < LONG_PRESS && Math.hypot(dx, dy) <= 8;
