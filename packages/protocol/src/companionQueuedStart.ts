/*
 * A companion's start_session that waited in the queue (#424): its result names no session, only its title ("… waits in
 * the queue: …"). Seshboard records the session under that title once it starts, so the chat ties the call to it by the
 * title and the order they started in. Shared by the computer and the phone. Pure, plain TypeScript, no zod.
 */

/** The title a start_session result says waits in the queue, or null for any other result. */
export function queuedStartTitle(text: string): string | null {
  const match = /^(?:The user allowed it\.\s+)?"([\s\S]*)" waits in the queue\b/.exec(text.trim());
  return match ? match[1]! : null;
}

/** A session a companion started, as the matching needs it. */
export interface QueuedCandidate {
  sessionId: string;
  title: string;
  startedAt: number;
}

/**
 * The sessions queued starts became, by call, in order: each call takes the earliest session with its title that no
 * other start has (`claimed`: the sessions direct starts named, and those earlier calls took), started no earlier than
 * the call when its time is known. Null for a call whose session hasn't started yet.
 */
export function matchQueuedStarts(calls: ReadonlyArray<{ title: string; at: number | null }>, started: readonly QueuedCandidate[], claimed: ReadonlySet<string>): Array<string | null> {
  const taken = new Set(claimed);
  const byTime = [...started].sort((a, b) => a.startedAt - b.startedAt);
  return calls.map((call) => {
    // A second of slack: the call's time is when its step was written, the session's when Seshboard recorded it.
    const found = byTime.find((s) => !taken.has(s.sessionId) && s.title === call.title && (call.at === null || s.startedAt >= call.at - 1_000));
    if (!found) return null;
    taken.add(found.sessionId);
    return found.sessionId;
  });
}
