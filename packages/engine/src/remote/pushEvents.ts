import { dutyResultText, elicitationWords, ELICITATION_TOOL, isDutyResult, type CardPart, type CatchUp, type CompanionCard, type HostState, type PermissionRequest } from '@seshboard/protocol';

/**
 * When a paired phone gets a push, and what it says. Pure, so it is tested without a push service: a session starts
 * needing you (a new prompt), or a turn ends (a session this app runs goes from working to idle), the same moments as
 * Settings › Attention on the computer.
 */

/** What a push carries: small, and encrypted for the phone's browser. */
export interface PushPayload {
  /** `reminder`: Remind me later came due (a phone from before shows it like a finished turn). */
  kind: 'needs-you' | 'finished' | 'reminder';
  sessionId: string;
  title: string;
  project: string;
  /** The Claude profile's name, only with more than one profile ("Work"): the notification starts with it. */
  profile?: string;
  /** "Allow Bash: npm publish --tag beta", or "14 tests passed · ~2 min to review". */
  line: string;
  /** A tool prompt: the notification offers Deny and Allow where the browser has buttons, and answers this request. */
  requestId?: string;
  answers?: boolean;
  /** The device it goes to, as this computer knows it: a phone paired with more than one computer finds which one sent it. */
  deviceId?: string;
  /** One of a companion's cards: the tap opens the chat at it, and it has a notification of its own. */
  card?: string;
  /** The label the device asked for (this computer's name), only from a device paired with more than one computer. */
  computer?: string;
}

/**
 * A tool prompt can be answered from the notification (Deny, Allow); a question or a plan needs its session, where
 * there is room to read it. So does a tool prompt whose line doesn't show all of what it asks (a command over more
 * than one line, or too long for it): Allow would approve what the notification left out.
 */
export function promptAnswers(request: Pick<PermissionRequest, 'requestId' | 'toolName' | 'input' | 'truncated' | 'approval' | 'elicitation'>): { requestId: string; answers: boolean } {
  // An approval card, and an MCP server's form or page, need all of them read first: never one tap on a notification.
  if (request.toolName === 'AskUserQuestion' || request.toolName === 'ExitPlanMode' || request.truncated || request.approval || request.elicitation) return { requestId: request.requestId, answers: false };
  const line = toolLine(request);
  return { requestId: request.requestId, answers: short(line) === line.trim() };
}

const short = (text: string, max = 120) => {
  const line = text.split('\n')[0]!.trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

/** "Allow Bash: npm test", in full. */
function toolLine(request: Pick<PermissionRequest, 'toolName' | 'input'>): string {
  const input = (request.input ?? {}) as Record<string, unknown>;
  const subject = ['command', 'file_path', 'notebook_path', 'url', 'pattern', 'query'].map((key) => input[key]).find((value): value is string => typeof value === 'string' && value.trim() !== '');
  return subject ? `Allow ${request.toolName}: ${subject}` : `Allow ${request.toolName}?`;
}

/** What a prompt asks, in one line. `agent`: who asks, by its short name (`agentName`: "Codex"); Claude by default. */
export function needsYouLine(request: Pick<PermissionRequest, 'toolName' | 'input'> & Partial<Pick<PermissionRequest, 'elicitation' | 'approval' | 'title'>>, agent = 'Claude'): string {
  const input = (request.input ?? {}) as Record<string, unknown>;
  if (request.toolName === 'AskUserQuestion') {
    const first = (input.questions as Array<{ question?: unknown }> | undefined)?.find((q) => typeof q?.question === 'string')?.question;
    return typeof first === 'string' ? short(`Question: ${first}`) : `${agent} has a question`;
  }
  if (request.toolName === 'ExitPlanMode') return `${agent} has a plan. Ready to start?`;
  if (request.elicitation || request.toolName === ELICITATION_TOOL) return elicitationWords(request.elicitation);
  // Seshboard's own words for its card, never the agent's arguments.
  if (request.approval) return short(request.title ?? `${agent} asks you to approve something`);
  return short(toolLine(request));
}

/** A finished turn in one line, from its catch-up when there is one: the tests, and how long it takes to review. */
export function finishedLine(card: CatchUp | null, agent = 'Claude'): string {
  if (!card) return `${agent} finished a turn.`;
  const { tests } = card.signals;
  const parts = [
    tests.state === 'passed' ? (tests.passed ? `${tests.passed} ${tests.passed === 1 ? 'test' : 'tests'} passed` : 'Tests passed') : tests.state === 'failed' ? (tests.failed ? `${tests.failed} ${tests.failed === 1 ? 'test fails' : 'tests fail'}` : 'Tests failed') : null,
    card.need.kind === 'none' ? 'Nothing to review' : `~${card.reviewMinutes} min to review`,
  ].filter((part): part is string => Boolean(part));
  return card.state === 'error' ? ['Finished with errors', ...parts].join(' · ') : parts.join(' · ');
}

/** A reply's first line as plain words, for a companion's app: it reads as a message from it. */
export function replyLine(reply: string | null | undefined): string {
  const line = (reply ?? '')
    .split('\n')
    // A heading, a list or a quote starts with its mark; a picture or a line of dashes says nothing here.
    .map((text) => text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*(?:#{1,6}|[-*+>]|\d+\.)\s+/, '').replace(/[*_`~]{1,3}(?=\S)|(?<=\S)[*_`~]{1,3}/g, '').trim())
    .find((text) => /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(text));
  return line ? short(line, 160) : 'Sent you a reply.';
}

/**
 * What a phone hears of a card a companion put in its chat: a duty's result by its first words, as a finished turn, and
 * a card with a choice (Try again, a duty it proposes or wants to change) as one that needs you. Null for the brief,
 * events, drafts, notices and what it did on its own: they wait in the chat.
 */
export function cardNotice(card: CompanionCard, parts: readonly CardPart[]): Pick<PushPayload, 'kind' | 'line'> | null {
  if (isDutyResult(card)) return { kind: 'finished', line: parts.some((p) => p.kind === 'text') ? resultLine(dutyResultText(card, parts)) : short([card.title, card.line].filter(Boolean).join(': '), 160) };
  const asks = card.state === 'open' && (card.kind === 'proposal' || card.kind === 'change' || card.actions.some((a) => a.kind === 'retry'));
  return asks ? { kind: 'needs-you', line: short([card.title, card.line].filter(Boolean).join(' '), 160) } : null;
}

/** An answer's first line that says something: after its headings, unless it has nothing else. */
const resultLine = (text: string): string => {
  const said = text.split('\n').filter((line) => !/^\s*#{1,6}\s/.test(line) && !/^\s*\|/.test(line)).join('\n');
  return replyLine(/[\p{L}\p{N}]/u.test(said) ? said : text);
};

/** Turns host states into "this turn just ended", as the computer's notifications do. */
export class TurnEnds {
  private readonly states = new Map<string, HostState>();

  /** True when this state ends a turn: from working or waiting to idle. */
  ended(sessionId: string, state: HostState): boolean {
    const before = this.states.get(sessionId);
    this.states.set(sessionId, state);
    if (state === 'closed') this.states.delete(sessionId);
    return (before === 'running' || before === 'needs-you') && state === 'idle';
  }
}

/** The moments a device can hold back while someone uses this computer (`push.subscribe`'s `onlyWhenAway`). */
export type OnlyWhenAway = {
  needsYou?: boolean;
  finished?: boolean;
  reminders?: boolean;
};

/**
 * Which devices get a push: subscribed to that kind, without the app open on screen right now, and, for a moment the
 * device holds back while you're here (`onlyWhenAway`), only while this computer is unused (`present` false).
 */
/**
 * The devices that still want a push about a companion's chat (#424), whose own Settings switch can turn that companion
 * off. Any other push goes to all of them.
 */
export function withoutMuted<T extends { mutedCompanions?: readonly string[] }>(targets: readonly T[], companionId: string | null): T[] {
  return companionId ? targets.filter((t) => !t.mutedCompanions?.includes(companionId)) : [...targets];
}

export function pushTargets<T extends { deviceId: string; needsYou: boolean; finished: boolean; reminders?: boolean; onlyWhenAway?: OnlyWhenAway }>(
  subscriptions: readonly T[],
  kind: PushPayload['kind'],
  visible: ReadonlySet<string>,
  known: ReadonlySet<string>,
  present = false,
): T[] {
  // A phone from before has no reminders setting: it gets them with finished turns.
  const wants = (s: T) => (kind === 'needs-you' ? s.needsYou : kind === 'reminder' ? (s.reminders ?? s.finished) : s.finished);
  // A reminder held back follows finished turns, as it does for the switch. A phone from before holds nothing back.
  const held = (s: T) => (kind === 'needs-you' ? s.onlyWhenAway?.needsYou : kind === 'reminder' ? (s.onlyWhenAway?.reminders ?? s.onlyWhenAway?.finished) : s.onlyWhenAway?.finished) === true;
  return subscriptions.filter((s) => known.has(s.deviceId) && !visible.has(s.deviceId) && wants(s) && !(present && held(s)));
}
