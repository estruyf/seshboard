import { create } from 'zustand';

/**
 * Sessions marked read while you look at them. Their rows keep the section they had (Waiting for you, To review) until
 * you leave the session, so a row doesn't jump away while you read it (the session view releases it).
 */
export const useHeldRead = create<{ ids: ReadonlySet<string> }>()(() => ({ ids: new Set<string>() }));

export const holdRead = (sessionId: string) => useHeldRead.setState((s) => (s.ids.has(sessionId) ? s : { ids: new Set(s.ids).add(sessionId) }));

export const releaseRead = (sessionId: string) =>
  useHeldRead.setState((s) => {
    if (!s.ids.has(sessionId)) return s;
    const ids = new Set(s.ids);
    ids.delete(sessionId);
    return { ids };
  });

export const isHeldRead = (sessionId: string): boolean => useHeldRead.getState().ids.has(sessionId);

/**
 * Sessions whose hold goes on into their own session view: a job read in its companion's thread, then opened with ↗.
 * The thread lets go as it closes; the session view takes the hold up as it opens (`claimHeldRead`).
 */
const carried = new Set<string>();

export const carryHeldRead = (sessionId: string) => {
  if (isHeldRead(sessionId)) carried.add(sessionId);
};

/** The session view opens: a hold carried to it is held again, until you leave it. */
export const claimHeldRead = (sessionId: string) => {
  if (!carried.delete(sessionId)) return;
  holdRead(sessionId);
};
