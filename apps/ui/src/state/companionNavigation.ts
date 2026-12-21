import { useCompanionThread } from './companionThreadStore.ts';
import { ensureCompanionSession } from './companionsStore.ts';
import { useSessions } from './sessionsStore.ts';

/** Select the chat and open the thread that holds this session, at its latest message about it. */
export function openJobThread(chatSessionId: string, job: string): void {
  useSessions.getState().select(chatSessionId);
  useCompanionThread.getState().want(chatSessionId, job);
}

/**
 * A session's thread at what it asks you (Needs you, Waiting for you): the chat comes back with the thread open, its
 * question card scrolled into view and focused, never the session itself.
 */
export function openJobAtQuestion(chatSessionId: string, job: string): void {
  useSessions.getState().select(chatSessionId);
  useCompanionThread.getState().want(chatSessionId, job, true);
}

/** Open a waiting job from its companion's sidebar row. */
export async function openCompanionQuestion(companionId: string, job: string): Promise<void> {
  const chat = await ensureCompanionSession(companionId);
  if (chat) openJobAtQuestion(chat, job);
  else useSessions.getState().select(job);
}

/** Esc closes a thread only outside fields or in an empty message box. */
export function escapeTarget(): { target: 'composer' | 'field' | 'other'; composerEmpty: boolean } {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return { target: 'other', composerEmpty: true };
  const composer = el.closest<HTMLElement>('[data-composer], [data-companion-thread-composer]');
  if (composer) return { target: 'composer', composerEmpty: !(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) || el.value.trim() === '' };
  const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el.isContentEditable;
  return { target: field ? 'field' : 'other', composerEmpty: true };
}
