import { createContext, useContext, type MouseEvent, type ReactNode } from 'react';
import type { AskedHere, CatchUp, ChatNews, CompanionSuggestion, HandledQuestion, QuestionAction, QuestionReply, ThreadJob, WaitingItem, WaitingList } from '@seshboard/protocol/client';
import type { FollowUpAction } from '../../state/jobReview.ts';
import type { AvatarCompanion } from '../companions/CompanionAvatarView.tsx';
import type { ChatJob } from '../companions/companionReplyState.ts';
import type { RenderItem } from '../transcript/displayItems.ts';
import type { DetailedModel } from './detailedModel.ts';

/** The companion as its views need it, here or on a paired computer. */
export type DetailedCompanion = AvatarCompanion & { id: string; /** The paired computer it is on; null for one here. */ computerId: string | null };

/** What you do with a session once its turn is over. */
export interface JobReviewActions {
  done(job: string): void;
  later(job: string): void;
  followUp(job: string, action: FollowUpAction): void;
}

/**
 * What a click and a right-click on a link do in the conversation, for a view beside it: the thread, Waiting on you and
 * Overview are outside the scroll area that has these handlers, so each puts them on its own root.
 */
export interface LinkHandlers {
  onClick(event: MouseEvent<HTMLElement>): void;
  onContextMenu(event: MouseEvent<HTMLElement>): void;
}

/**
 * A companion's chat in Detailed (boards 22 to 24), as its messages, its threads, Waiting on you and Overview need it.
 * One value for a chat here (`TranscriptView`) and one on a paired computer (`RemoteSessionView`): only what the
 * actions do differs.
 */
export interface DetailedChatValue {
  /** The chat's row id: what the stores keep its thread, its tab, its drafts and its browser by. */
  chat: string;
  companion: DetailedCompanion;
  links: LinkHandlers;
  model: DetailedModel;
  /** The sessions it started, by id. */
  jobs: ReadonlyMap<string, ChatJob>;
  /** The same, as the shared model names them in a text. */
  threadJobs: readonly ThreadJob[];
  /** The thread it still writes its first answer in, by its root; null: none. */
  replying: string | null;
  /** The open thread's root. */
  open: string | null;
  now: number;
  /** Opens a thread on a message, or starts one; `write`: with its box focused. */
  openThread(root: string, write?: boolean): void;
  /** Opens the thread that holds a session, at its latest message about it. */
  openJobThread(job: string): void;
  openSession(job: string): void;
  /** Shows a message where it is: in its thread, else in the chat. */
  jump(key: string): void;
  /** Waiting on you, at an item when given. */
  openWaiting(key?: string): void;
  follows(root: string): boolean;
  /** Null when its computer can't keep it yet. */
  setFollow: ((root: string, follow: boolean) => void) | null;
  /** Up to when you have seen a thread. */
  seenAt(root: string): number;
  /** How many replies you haven't seen in a thread you follow: its own "3 new", and what `news` counts. */
  freshOf(root: string): number;
  /** What Messages has for you, in the order `goToNews` goes through it. */
  news: readonly ChatNews[];
  /** Goes to the next of them: its message, with its thread open at the first new reply. `among`: only these. */
  goToNews(among?: readonly ChatNews[]): void;
  /** Goes to the message an item of Waiting on you came from, with its thread open; its session when this conversation has no message about it. */
  goTo(item: WaitingItem): void;
  /** Whether `goTo` has a message to go to, and whether that has a thread. */
  placeOf(item: WaitingItem): 'thread' | 'message' | null;
  /** The message `goTo` looks for is in the part that isn't loaded yet, which loads now. */
  finding: boolean;
  /** A session's note, or what it was asked: its line before it has a summary. */
  nowLine(job: string): string | null;
  cardOf(job: string): CatchUp | null;
  /** Where the companion says a session stands (`set_thread_summary`), at most three lines. */
  summaryOf(job: string): readonly string[] | null;
  review: JobReviewActions;
  waiting: WaitingList;
  /** The requests of its own chat that belong to a thread, by their id: the thread's root, and what each asks in a line. */
  ownPlaces: ReadonlyMap<string, { root: string; title: string }>;
  /** Its questions that wait in a thread. `key`: the row they were asked on. */
  threadQuestions: ReadonlyArray<{ asked: AskedHere; root: string; key: string }>;
  /** The threads where the companion itself waits for your answer. */
  asking: ReadonlySet<string>;
  /** The card of one of `ownPlaces`, for its thread. */
  threadCard(id: string): ReactNode;
  handled: readonly HandledQuestion[];
  suggestions: readonly Pick<CompanionSuggestion, 'id' | 'text'>[];
  question(id: string, action: QuestionAction, reply?: QuestionReply): Promise<void>;
  /** Puts an item off until a time, until you open it (null), or no longer (undefined). Null when its computer can't. */
  putOff: ((item: Pick<WaitingItem, 'key' | 'kind' | 'id'>, until: number | null | undefined) => Promise<void>) | null;
  /** Resolves an item without answering it: whoever asked hears that you dismissed it. */
  dismiss(item: WaitingItem): Promise<void>;
  /** A request of its own chat, with its answers, where the conversation has no row for it (a paired computer's). */
  ownRequest?: ((id: string) => ReactNode) | undefined;
  /** A row of the conversation, by its key or the key of a step inside it; null when it isn't here. */
  rowAt(key: string): RenderItem | null;
  /** A message as the chat draws it, without its frame. */
  message(row: RenderItem): ReactNode;
}

export const DetailedChatContext = createContext<DetailedChatValue | null>(null);

/** The chat in Detailed, inside its views. */
export function useDetailed(): DetailedChatValue {
  const value = useContext(DetailedChatContext);
  if (!value) throw new Error('Outside a companion’s chat');
  return value;
}
