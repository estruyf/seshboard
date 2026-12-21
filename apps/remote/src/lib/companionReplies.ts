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

/** How far right a finger goes before letting go starts a reply (and the most a message follows it). */
export const REPLY_SWIPE = 64;

/** A drag to the right, mostly sideways, far enough: letting go replies. */
export const swipeReplies = (dx: number, dy: number): boolean => dx >= REPLY_SWIPE && Math.abs(dy) < dx / 2;
