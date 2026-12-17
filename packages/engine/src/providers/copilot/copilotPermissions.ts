import { claudeServerName, ELICITATION_TOOL, isSameOrInside, type ElicitationCard, type PermissionDecision, type PermissionRequest } from '@seshboard/protocol';
import { clipJson, LIMITS } from '../../claude/transcript.ts';
import { elicitationCard, elicitationReply, elicitationText, looksSecret, type ElicitationReply } from '../../host/elicitation.ts';

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/**
 * Copilot's permission request (the SDK's `PermissionRequest`, by `kind`) as the permission card shows Claude Code's:
 * a shell command as Bash, a file write as Edit with its diff, a read as Read, a URL as WebFetch, an MCP tool by its
 * `mcp__server__tool` name. Anything else keeps Copilot's kind and fields.
 */
export function toPermissionRequest(requestId: string, request: Record<string, unknown>, now = Date.now()): Omit<PermissionRequest, 'sessionId'> {
  const kind = str(request.kind) ?? 'unknown';
  const intention = str(request.intention);
  let toolName = kind;
  let input: Record<string, unknown> = { ...request };
  switch (kind) {
    case 'shell':
      toolName = 'Bash';
      input = { command: str(request.fullCommandText) ?? '', ...(intention ? { description: intention } : {}) };
      break;
    case 'write':
      toolName = 'Edit';
      input = { file_path: str(request.fileName) ?? '', diff: str(request.diff) ?? '' };
      break;
    case 'read':
      toolName = 'Read';
      input = { file_path: str(request.path) ?? '' };
      break;
    case 'url':
      toolName = 'WebFetch';
      input = { url: str(request.url) ?? '' };
      break;
    case 'mcp':
      toolName = `mcp__${claudeServerName(str(request.serverName) ?? 'server')}__${str(request.toolName) ?? 'tool'}`;
      input = (request.args && typeof request.args === 'object' ? request.args : {}) as Record<string, unknown>;
      break;
    default:
      break;
  }
  const { value, truncated } = clipJson(input, LIMITS.toolInputString);
  return {
    requestId,
    toolName,
    toolUseId: str(request.toolCallId),
    input: value,
    ...(truncated ? { truncated } : {}),
    title: intention,
    description: null,
    decisionReason: null,
    blockedPath: null,
    // Copilot can approve the same kind of request for the rest of the session.
    alwaysLabel: request.canOfferSessionApproval === true ? 'Allow for this session' : null,
    agentId: null,
    createdAt: now,
  };
}

/** Seshboard's answer as Copilot's permission decision. */
export function toCopilotDecision(decision: PermissionDecision): { kind: 'approve-once' } | { kind: 'approve-for-session' } | { kind: 'reject'; feedback?: string } {
  if (decision.behavior === 'allow') return decision.always ? { kind: 'approve-for-session' } : { kind: 'approve-once' };
  return decision.message ? { kind: 'reject', feedback: decision.message } : { kind: 'reject' };
}

/** Copilot's `ask_user` question, as the SDK's `onUserInputRequest` hands it. */
export interface CopilotQuestion {
  question: string;
  choices?: string[];
  allowFreeform?: boolean;
}

/** Copilot's plan at the end of Plan mode, as the SDK's `onExitPlanModeRequest` hands it. */
export interface CopilotPlan {
  summary: string;
  planContent?: string;
  actions: string[];
  recommendedAction: string;
}

const CARD_LIMIT = 20_000;

/** What Copilot reads when a question or plan was skipped, or the turn stopped before an answer. */
export const NO_ANSWER = 'The user did not answer.';

/** Answers that mean nobody answered: ours, and the card's Skip (the UI's declined text). Shown as skipped. */
export const SKIPPED_ANSWERS: ReadonlySet<string> = new Set([NO_ANSWER, 'The user declined this action.']);

/**
 * A card's common fields, for the question and plan cards. Clipped as Claude Code's cards are (20,000): a whole plan
 * fits, and a question keeps the text its answer is keyed by.
 */
function card(requestId: string, toolName: string, input: Record<string, unknown>, now: number): Omit<PermissionRequest, 'sessionId'> {
  const { value, truncated } = clipJson(input, CARD_LIMIT);
  return { requestId, toolName, toolUseId: null, input: value, ...(truncated ? { truncated } : {}), title: null, description: null, decisionReason: null, blockedPath: null, alwaysLabel: null, agentId: null, createdAt: now };
}

/**
 * Copilot's question as Claude Code's AskUserQuestion card: one question, its choices as the options. The card always
 * offers a typed answer too, so a question without free text can still get one (Copilot takes it as typed).
 */
export function questionRequest(requestId: string, question: CopilotQuestion, now = Date.now()): Omit<PermissionRequest, 'sessionId'> {
  const options = (question.choices ?? []).filter((c) => str(c)).map((label) => ({ label, description: '' }));
  return card(requestId, 'AskUserQuestion', { questions: [{ question: question.question, header: '', multiSelect: false, options }] }, now);
}

/**
 * The card's answer as Copilot's: the picked choice, or what was typed (`wasFreeform`). Skipped: its message (a
 * pipeline without you says to decide), else `NO_ANSWER`.
 */
export function questionAnswer(question: CopilotQuestion, decision: PermissionDecision): { answer: string; wasFreeform: boolean } {
  if (decision.behavior === 'deny') return { answer: decision.message || NO_ANSWER, wasFreeform: true };
  const answers = decision.updatedInput?.answers;
  const given = answers && typeof answers === 'object' ? str((answers as Record<string, unknown>)[question.question])?.trim() : null;
  if (!given) return { answer: NO_ANSWER, wasFreeform: true };
  return { answer: given, wasFreeform: !(question.choices ?? []).includes(given) };
}

/** An MCP server's form or page, as the SDK's `onElicitationRequest` hands it (`ElicitationContext`). */
export interface CopilotElicitation {
  requestId?: string;
  message: string;
  mode?: string;
  requestedSchema?: unknown;
  /** The MCP server's name; absent when Copilot itself asks. */
  elicitationSource?: string;
  url?: string;
}

const elicitationOf = (e: CopilotElicitation) => elicitationCard({ server: e.elicitationSource ?? 'GitHub Copilot', message: e.message, mode: e.mode ?? 'form', url: e.url ?? null, schema: e.requestedSchema });

/** The elicitation card for it (docs/providers.md#mcp-elicitations). */
export function elicitationRequest(requestId: string, e: CopilotElicitation, now = Date.now()): Omit<PermissionRequest, 'sessionId'> {
  const elicitation = elicitationOf(e);
  return { ...card(requestId, ELICITATION_TOOL, {}, now), ...elicitationText('GitHub Copilot', elicitation), elicitation };
}

/** The card's answer as the MCP answer: accept with the form's values, decline, or cancel. Never accepted unchecked. */
export const elicitationAnswer = (e: CopilotElicitation, decision: PermissionDecision): ElicitationReply => elicitationReply(elicitationOf(e), decision);

/** A shell command Copilot runs asks for an answer (`onShellAuthenticationRequest`): sudo, ssh or git. */
export interface CopilotShellAsk {
  requestId: string;
  program: string;
  prompt: string;
  inputKind: 'secret' | 'text' | 'confirm' | (string & {});
  command: string;
}

/** The note a session shows for a password a command asked for (`displayItems.ts` has its words). */
export const SHELL_PASSWORD_NOTE = 'shell_password';

/**
 * Whether it asks for a password or passphrase: never shown, cancelled at once. A visible answer that reads like one
 * counts too, and so does a kind this doesn't know.
 */
export const shellAsksSecret = (ask: CopilotShellAsk): boolean => (ask.inputKind !== 'text' && ask.inputKind !== 'confirm') || (ask.inputKind === 'text' && looksSecret(ask.prompt));

/** A confirm (an ssh host key) as a card with Accept, a text (a user name) with one field. The program's words as text. */
const shellCard = (ask: CopilotShellAsk): ElicitationCard => ({
  server: (ask.program || 'A command').slice(0, 200),
  message: ask.prompt.trim().slice(0, 4000),
  mode: 'form',
  fields: ask.inputKind === 'text' ? [{ key: 'answer', label: 'Answer', description: null, kind: 'text', required: true, default: null }] : [],
  url: null,
  host: null,
  refused: null,
  source: 'command',
});

/** The card for a confirm or a text a shell command asks for. */
export function shellRequest(requestId: string, ask: CopilotShellAsk, now = Date.now()): Omit<PermissionRequest, 'sessionId'> {
  const elicitation = shellCard(ask);
  const command = ask.command.trim().split('\n')[0]!.slice(0, 300);
  return { ...card(requestId, ELICITATION_TOOL, {}, now), title: ask.inputKind === 'confirm' ? `${elicitation.server} asks you to confirm` : `${elicitation.server} asks for an answer`, description: command ? `From a command GitHub Copilot runs: ${command}` : null, elicitation };
}

/** The card's answer for the program: Accept is "yes" for a confirm, or what you typed; anything else cancels. */
export function shellAnswer(ask: CopilotShellAsk, decision: PermissionDecision): { action: 'accept'; value: string } | { action: 'cancel' } {
  const reply = elicitationReply(shellCard(ask), decision);
  if (reply.action !== 'accept') return { action: 'cancel' };
  if (ask.inputKind === 'confirm') return { action: 'accept', value: 'yes' };
  const value = reply.content?.answer;
  return typeof value === 'string' && value.trim() ? { action: 'accept', value } : { action: 'cancel' };
}

/** Copilot's plan as Claude Code's ExitPlanMode card: the whole plan when Copilot has it, else its summary. */
export function planRequest(requestId: string, plan: CopilotPlan, now = Date.now()): Omit<PermissionRequest, 'sessionId'> {
  return card(requestId, 'ExitPlanMode', { plan: str(plan.planContent) ?? plan.summary }, now);
}

/**
 * The plan card's answer as Copilot's. Approving goes on in interactive mode (Copilot's own default): Approve and
 * accept edits then sets Accept edits itself, as it does for Claude Code. Keep planning sends the feedback.
 *
 * Never an approval without an action: Copilot would apply its recommended one, which can be autopilot, and the
 * session would land in Auto mode, which approves everything. Without interactive it leaves Plan mode only.
 */
export function planAnswer(plan: CopilotPlan, decision: PermissionDecision): { approved: boolean; selectedAction?: string; feedback?: string } {
  if (decision.behavior === 'deny') return { approved: false, ...(decision.message ? { feedback: decision.message } : {}) };
  const action = ['interactive', 'exit_only'].find((a) => plan.actions.includes(a));
  return action ? { approved: true, selectedAction: action } : { approved: false, feedback: NO_SAFE_ACTION };
}

/** What Copilot reads when its plan offered no way to go on that still asks before each tool. */
const NO_SAFE_ACTION = 'Seshboard only goes on from a plan in a mode that asks before each tool, and this plan offered none. Stay in Plan mode.';

/**
 * Seshboard's own answer for the personal memory folder (docs/device-sync.md): Copilot may read files in it, and write
 * them unless the session only reads. Only a read or a write, and only of a path inside that folder; nothing else.
 */
export function inPersonalMemory(request: Record<string, unknown>, dir: string | null, readOnly: boolean): boolean {
  if (!dir) return false;
  const path = request.kind === 'read' ? str(request.path) : request.kind === 'write' && !readOnly ? str(request.fileName) : null;
  return path !== null && !path.split(/[\\/]/).includes('..') && isSameOrInside(path, dir);
}
