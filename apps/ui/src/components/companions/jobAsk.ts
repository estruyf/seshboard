import type { PermissionRequest, RemotePrompt, RemoteWaiting } from '@seshboard/protocol/client';
import { parseRemoteRowId } from '../../state/remoteSelection.ts';
import { toolLabel } from '../computers/computerPrompts.ts';

/*
 * What a job a companion started asks you (a question, a permission or a plan), where the companion shows it: the job's
 * thread, its card in the overview and the clicks that open the thread at it. The card is the session's own
 * (`PermissionBody`, or `ComputerPrompt` for a session on another computer); only the place is new. Pure, so tests
 * import it.
 */

/** A job's open request: here, on a connected computer, or on one this window can't reach now. */
export type JobAsk =
  | { kind: 'local'; request: PermissionRequest }
  | { kind: 'remote'; computerId: string; computerName: string; prompt: RemotePrompt }
  | { kind: 'unreachable'; computerName: string; reason: string };

/** What the job asks, as the job card reads it. */
export type JobAskKind = 'question' | 'plan' | 'tool';

/** A computer, as far as answering on it goes. */
export interface AskComputer {
  id: string;
  name: string;
  connected: boolean;
}

/**
 * The oldest open request of a job (its session id; `remote:<computer>:<session>` for one on another computer), or
 * null when it asks nothing. A job on a computer that isn't connected, or doesn't list what it waits on, can't be
 * answered from here: `unreachable` says why, when its row still says it needs you (`needsYou`).
 */
export function jobAsk(
  job: string,
  local: Iterable<PermissionRequest>,
  lists: ReadonlyMap<string, { prompts: readonly RemotePrompt[]; waiting?: readonly RemoteWaiting[] | undefined }>,
  computers: readonly AskComputer[],
  needsYou = false,
): JobAsk | null {
  const remote = parseRemoteRowId(job);
  if (!remote) {
    const mine = [...local].filter((r) => r.sessionId === job).sort((a, b) => a.createdAt - b.createdAt);
    return mine[0] ? { kind: 'local', request: mine[0] } : null;
  }
  const computer = computers.find((c) => c.id === remote.computerId);
  const computerName = computer?.name ?? 'another computer';
  if (computer?.connected) {
    const prompt = [...(lists.get(remote.computerId)?.prompts ?? [])].filter((p) => p.sessionId === remote.sessionId).sort((a, b) => a.createdAt - b.createdAt)[0];
    if (prompt) return { kind: 'remote', computerId: remote.computerId, computerName, prompt };
    // It waits for something that computer can't send here, or (an older Seshboard there) doesn't say.
    const there = lists.get(remote.computerId)?.waiting?.find((w) => w.sessionId === remote.sessionId);
    if (!there && !needsYou) return null;
    return { kind: 'unreachable', computerName, reason: `Waiting for you on ${computerName}${there ? `: ${there.what}` : ''}. Answer it there.` };
  }
  if (!needsYou) return null;
  return { kind: 'unreachable', computerName, reason: `${computerName} isn't connected, so its question can't be answered from here. Open the session to answer it when it's back.` };
}

/** The request behind an ask, for what both kinds share. */
const askedOf = (ask: JobAsk): Pick<PermissionRequest, 'toolName' | 'input' | 'title'> & { approval?: unknown; elicitation?: unknown } | null =>
  ask.kind === 'local' ? ask.request : ask.kind === 'remote' ? ask.prompt : null;

/** A question, a plan to start, or a tool to allow. */
export function jobAskKind(ask: JobAsk): JobAskKind | null {
  const asked = askedOf(ask);
  if (!asked) return null;
  if (asked.toolName === 'AskUserQuestion') return 'question';
  if (asked.toolName === 'ExitPlanMode') return 'plan';
  return 'tool';
}

/**
 * Whether the job card can answer it itself, with Allow and Not now: a plain tool permission, not a question, a plan or
 * one of Seshboard's own approval cards (those have their own fields).
 */
export const answersOnCard = (ask: JobAsk): boolean => jobAskKind(ask) === 'tool' && !askedOf(ask)?.approval && !askedOf(ask)?.elicitation;

/** The first question's text of an AskUserQuestion input, if it has one. */
function firstQuestion(input: unknown): string | null {
  const questions = (input as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(questions)) return null;
  const q = questions.find((x): x is { question: string } => !!x && typeof (x as { question?: unknown }).question === 'string' && (x as { question: string }).question.trim() !== '');
  return q ? q.question.trim() : null;
}

/** "Asks: Should companion messages count toward the focus limit?": what it asks, on the job card's line. */
export function jobAskLine(ask: JobAsk): string {
  if (ask.kind === 'unreachable') return `Asks you on ${ask.computerName}`;
  const asked = askedOf(ask)!;
  const kind = jobAskKind(ask);
  if (kind === 'question') return `Asks: ${firstQuestion(asked.input) ?? 'a question for you'}`;
  if (kind === 'plan') return 'Asks: Ready to start its plan?';
  const command = (asked.input as { command?: unknown } | null)?.command;
  if (asked.title) return `Asks: ${asked.title}`;
  if (typeof command === 'string' && command.trim()) return `Asks to run: ${command.trim().split('\n')[0]}`;
  return `Asks to use ${toolLabel(asked.toolName)}`;
}

/** The request id an ask answers, for its answered line and for focus; null when it can't be answered here. */
export const jobAskId = (ask: JobAsk | null): string | null => (ask?.kind === 'local' ? ask.request.requestId : ask?.kind === 'remote' ? ask.prompt.requestId : null);
