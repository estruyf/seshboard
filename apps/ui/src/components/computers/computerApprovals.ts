import { REMOTE_FEATURE_APPROVAL_CARDS, type RemoteApproval, type RemoteSessions } from '@seshboard/protocol/client';
import type { RemoteItem } from './computerSessions.ts';

/** A card's texts with those that came after it. One that isn't as long as the card says is not all there, so it stays missing. */
export function withLoadedText(blocks: RemoteApproval['blocks'], loaded: ReadonlyMap<number, string>): Array<{ label: string; text: string | null }> {
  return blocks.map((block, i) => {
    const text = block.text ?? loaded.get(i) ?? null;
    return { label: block.label, text: text?.length === block.length ? text : null };
  });
}

/** Whether every text of the card is here: only then can it be allowed. */
export const allTextHere = (blocks: ReadonlyArray<{ text: string | null }>): boolean => blocks.every((b) => b.text !== null);

/** What Seshboard's own tools ask on their card, for a computer too old to say it. */
const ASKS: Record<string, string> = {
  save_pipeline: 'save a pipeline',
  save_trigger: 'save a trigger',
  save_schedule: 'save a schedule',
  save_action: 'save an action',
  save_canvas: 'save a canvas’s settings',
  set_paused: 'pause or resume automation',
  delete: 'delete automation',
  run_pipeline: 'run a pipeline',
  run_action: 'run an action',
  check_trigger_now: 'check a trigger now',
  run_schedule_now: 'run a schedule now',
  start_session: 'start a session',
  start_later: 'start a session later',
  clean_worktrees: 'remove worktrees',
  hand_off: 'go on in a new session',
  link_session: 'link a session',
  message_session: 'message a session',
  switch_folder: 'move to another folder',
};

/** What a session there waits for that this window has no card for: `what` when that is known. */
export interface WaitingThere {
  key: string;
  what: string | null;
}

/**
 * What a session waits for that can't be answered from here, so it never waits silently: what its computer says it
 * couldn't send (`RemoteSessions.waiting`), else, when it needs you and no card came, its last call still running (an
 * older Seshboard there only says that it needs you).
 */
export function waitingThere(sessionId: string, needsYou: boolean, prompts: number, waiting: RemoteSessions['waiting'], items: readonly RemoteItem[] = []): WaitingThere[] {
  const said = (waiting ?? []).filter((w) => w.sessionId === sessionId);
  if (said.length) return said.map((w) => ({ key: w.requestId, what: w.what }));
  if (!needsYou || prompts > 0) return [];
  const last = items.at(-1);
  const open = last?.kind === 'tools' ? last.tools.findLast((t) => t.result === null) : last?.kind === 'visual' && last.tool.result === null ? last.tool : undefined;
  const name = open?.name.startsWith('mcp__seshboard__') ? open.name.slice('mcp__seshboard__'.length) : '';
  return [{ key: 'open', what: ASKS[name] ?? null }];
}

/** "Waiting for you on mystic: save a schedule", and what to do about it. */
export function waitingThereLine(there: Pick<WaitingThere, 'what'>, computerName: string, features: readonly string[]): string {
  const line = `Waiting for you on ${computerName}${there.what ? `: ${there.what}` : ''}`;
  return `${line}${/[.?!…]$/.test(line) ? '' : '.'} ${features.includes(REMOTE_FEATURE_APPROVAL_CARDS) ? 'Answer it there.' : `Answer it there, or update Seshboard on ${computerName} to answer it from here.`}`;
}
