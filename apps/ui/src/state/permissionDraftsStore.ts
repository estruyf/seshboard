import { useState } from 'react';
import { create } from 'zustand';
import type { ChatRequest, RemotePrompt } from '@seshboard/protocol/client';
import { useComputers } from './computersStore.ts';
import { useHosts } from './hostsStore.ts';
import { remoteRowId } from './remoteSelection.ts';

/** What you picked and typed on a question card before sending it. */
export interface QuestionDraft {
  /** Picked options, per question text. */
  answers: Record<string, string[]>;
  /** Your own answer, per question text. */
  other: Record<string, string>;
  /** The question the number keys answer. */
  step: number;
}

export const EMPTY_QUESTION_DRAFT: QuestionDraft = { answers: {}, other: {}, step: 0 };

/** Words you typed for a request that went before they were sent. */
export interface KeptWords {
  /** The chat its card was in. */
  sessionId: string;
  text: string;
  /** What the request was about, for the thread it was in. */
  call: ChatRequest;
}

interface PermissionDraftsState {
  /**
   * Per request id, so a card you leave for another session shows what you entered when you come back.
   * A request has a question draft or feedback, never both.
   */
  questions: ReadonlyMap<string, QuestionDraft>;
  /** What you typed for Claude on a permission or plan card. */
  feedback: ReadonlyMap<string, string>;
  /**
   * What else you set on a card (ticks, picks, a form's values), per request id: a request can show in two places, a
   * companion's thread and its chat, and both show the same.
   */
  fields: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
  /** The requests an answer is on its way for, and whether it carries what you typed: a second one isn't sent, from any card. */
  answering: ReadonlyMap<string, { said: boolean }>;
  /** What you typed on a card that went without it: answered in another window or on your phone, or allowed. Oldest first. */
  kept: ReadonlyMap<string, KeptWords>;
  setField(requestId: string, name: string, value: unknown): void;
  /** Takes the answer to a request, once: false while one is on its way. */
  begin(requestId: string, said: boolean): boolean;
  /** The answer wasn't taken: the card can send again. */
  failed(requestId: string): void;
  /** A request with a card of its own kind (a companion's question, one on another computer) is over. `sessionId`: keeps what you typed for that chat. */
  settle(requestId: string, keep?: Omit<KeptWords, 'text'>): void;
  dropKept(requestId: string): void;
  updateQuestion(requestId: string, change: (draft: QuestionDraft) => Partial<QuestionDraft>): void;
  setFeedback(requestId: string, text: string): void;
}

export const usePermissionDrafts = create<PermissionDraftsState>()((set, get) => ({
  questions: new Map(),
  feedback: new Map(),
  fields: new Map(),
  answering: new Map(),
  kept: new Map(),
  setField: (requestId, name, value) => set((s) => ({ fields: new Map(s.fields).set(requestId, { ...s.fields.get(requestId), [name]: value }) })),
  begin: (requestId, said) => {
    if (get().answering.has(requestId)) return false;
    set((s) => ({ answering: new Map(s.answering).set(requestId, { said }) }));
    return true;
  },
  failed: (requestId) => set((s) => ({ answering: without(s.answering, requestId) })),
  settle: (requestId, keep) =>
    set((s) => {
      const text = s.feedback.get(requestId)?.trim();
      return {
        feedback: without(s.feedback, requestId),
        fields: without(s.fields, requestId),
        answering: without(s.answering, requestId),
        ...(keep && text && !s.answering.get(requestId)?.said ? { kept: keeping(s.kept, [[requestId, { ...keep, text }]]) } : {}),
      };
    }),
  dropKept: (requestId) => set((s) => ({ kept: without(s.kept, requestId) })),
  updateQuestion: (requestId, change) =>
    set((s) => {
      const draft = s.questions.get(requestId) ?? EMPTY_QUESTION_DRAFT;
      return { questions: new Map(s.questions).set(requestId, { ...draft, ...change(draft) }) };
    }),
  setFeedback: (requestId, text) => set((s) => ({ feedback: new Map(s.feedback).set(requestId, text) })),
}));

/** `map` without a request, or `map` itself when it isn't in it. */
function without<T>(map: ReadonlyMap<string, T>, id: string): ReadonlyMap<string, T> {
  return map.has(id) ? new Map([...map].filter(([key]) => key !== id)) : map;
}

const MAX_KEPT = 20;
const keeping = (kept: ReadonlyMap<string, KeptWords>, more: ReadonlyArray<readonly [string, KeptWords]>): ReadonlyMap<string, KeptWords> => new Map([...kept, ...more].slice(-MAX_KEPT));

/** What you set on a card, shared by every place the request shows: a value, and how to change it. */
export function useRequestField<T>(requestId: string, name: string, initial: () => T): [T, (next: T | ((now: T) => T)) => void] {
  const [first] = useState(initial);
  const value = usePermissionDrafts((s) => (s.fields.get(requestId)?.[name] ?? first) as T);
  const set = (next: T | ((now: T) => T)) => {
    const now = (usePermissionDrafts.getState().fields.get(requestId)?.[name] ?? first) as T;
    usePermissionDrafts.getState().setField(requestId, name, typeof next === 'function' ? (next as (now: T) => T)(now) : next);
  };
  return [value, set];
}

// A request that is answered (here, on a phone or in the terminal) or gone takes its draft with it. Words you typed and
// that no answer took are kept, for the chat to offer back.
useHosts.subscribe((state, prev) => {
  if (state.permissions === prev.permissions) return;
  const gone = [...prev.permissions.values()].filter((one) => !state.permissions.has(one.requestId));
  if (!gone.length) return;
  const { questions, feedback, fields, answering, kept } = usePermissionDrafts.getState();
  const words = gone.flatMap((one) => {
    const text = feedback.get(one.requestId)?.trim();
    return text && !answering.get(one.requestId)?.said ? [[one.requestId, { sessionId: one.sessionId, text, call: { toolUseId: one.toolUseId, subagent: one.agentId !== null, createdAt: one.createdAt } }] as const] : [];
  });
  const left = <T>(map: ReadonlyMap<string, T>) => gone.reduce((now, one) => without(now, one.requestId), map);
  usePermissionDrafts.setState({ questions: left(questions), feedback: left(feedback), fields: left(fields), answering: left(answering), ...(words.length ? { kept: keeping(kept, words) } : {}) });
});

/** What the drafts keep a request on another computer by: its own ids say nothing about this one's. */
export const remoteDraftId = (prompt: Pick<RemotePrompt, 'requestId'>): string => `remote:${prompt.requestId}`;

// The same for a request on a paired computer, once its list no longer has it. One that is away keeps its last list.
useComputers.subscribe((state, prev) => {
  if (state.lists === prev.lists) return;
  for (const [computerId, before] of prev.lists) {
    const list = state.lists.get(computerId);
    if (!list || list === before) continue;
    const open = new Set(list.prompts.map((one) => one.requestId));
    for (const one of before.prompts)
      if (!open.has(one.requestId)) usePermissionDrafts.getState().settle(remoteDraftId(one), { sessionId: remoteRowId({ computerId, sessionId: one.sessionId }), call: { toolUseId: one.toolUseId, subagent: one.subagent, createdAt: one.createdAt } });
  }
});
