export {
  type RemoteTranscriptItem,
  type PhoneStartedSession,
  phoneJobTags,
  phoneJobStarts,
  phoneReplyTarget,
  type PhoneReplyDraft,
  phoneJobReplyDraft,
  isPhoneJobReply,
  phoneReplySend,
  phoneAnswerQuotes,
  type PhoneJob,
  phoneJobState,
  type PhoneDoneJob,
  phoneJobs,
  companionPhoneJobs,
  type PhoneJobSteps,
  phoneJobSteps,
  phoneMoveOn,
  type QuestionJob,
  questionJob,
  type PhoneRowFacts,
  type PhoneOverviewRow,
  phoneOverview,
  phoneSeenUpTo,
  phoneSeenThrough,
  phoneSinceYouLooked,
  phoneJobsMentioned,
  type PhoneThreadTarget,
  phoneThreadSend,
  phoneItemFacts,
  phoneSeenAfter,
  phoneBaselineSeen,
  phoneThreadMessage,
  phoneCardLine,
  STARTED_EXCERPT_MAX,
  phoneStartedLine,
  phoneKeyOf,
  type PhoneMessageHeader,
  phoneMessageHeaders,
  phoneHeaderChips,
  phoneTrayNews,
  phoneTrayStates,
} from '@seshboard/protocol/remote-client';

/** A chip's state dot, in the state colours. */
export const PHONE_CHIP_DOT: Record<string, string> = { 'needs-you': 'bg-warn', working: 'bg-accent-ink', background: 'bg-ok', unread: 'bg-unread', error: 'bg-error' };

/** How far right a finger goes before letting go starts a reply (and the most a message follows it). */
export const REPLY_SWIPE = 64;

/** A drag to the right, mostly sideways, far enough: letting go replies. */
export const swipeReplies = (dx: number, dy: number): boolean => dx >= REPLY_SWIPE && Math.abs(dy) < dx / 2;
