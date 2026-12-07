import { create } from 'zustand';
import type { AnsweredQuestion } from './companionQuestions.ts';

/**
 * The questions you answered in companions' chats (#424), for the line each inline card folds to. Kept while the app
 * runs, never saved: after a restart the conversation itself says what happened.
 */
export const useCompanionAnswers = create<{ answers: readonly AnsweredQuestion[]; add(answer: AnsweredQuestion): void }>()((set) => ({
  answers: [],
  add: (answer) => set((s) => ({ answers: [...s.answers.filter((a) => a.requestId !== answer.requestId), answer].slice(-200) })),
}));
