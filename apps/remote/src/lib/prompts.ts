import type { PermissionDecision, RemoteApproval, RemotePrompt, RemoteSessions } from '@seshboard/protocol/remote-client';
import { toolSummary } from './transcript.ts';

/** What the computer's card says when you decline (apps/ui PermissionCard). */
export const DECLINED = 'The user declined this action.';

/** What a prompt asks for: a tool to allow, a question to answer, or a plan to start. */
export type PromptKind = 'tool' | 'question' | 'plan';

export function promptKind(prompt: Pick<RemotePrompt, 'toolName'>): PromptKind {
  if (prompt.toolName === 'AskUserQuestion') return 'question';
  if (prompt.toolName === 'ExitPlanMode') return 'plan';
  return 'tool';
}

/** What the short wordings read: an approval card is named by its title, which the computer wrote. */
type Asked = Pick<RemotePrompt, 'toolName'> & Partial<Pick<RemotePrompt, 'title' | 'approval'>>;

/** "save a schedule: “Upstream watch”" from "Claude Code wants to save a schedule: “Upstream watch”". */
const approvalWhat = (title: string | null | undefined): string => title?.replace(/^.*? wants to /, '') ?? 'a card to approve';

const EDITS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/** The tag on a prompt's card: "Allow a command", "Allow an edit", "Question". */
export function promptTag(prompt: Asked): string {
  if (prompt.approval) return 'Approve';
  const kind = promptKind(prompt);
  if (kind === 'question') return 'Question';
  if (kind === 'plan') return 'Plan';
  if (prompt.toolName === 'Bash' || prompt.toolName === 'PowerShell') return 'Allow a command';
  if (EDITS.has(prompt.toolName)) return 'Allow an edit';
  if (prompt.toolName === 'WebFetch') return 'Allow a fetch';
  if (prompt.toolName === 'WebSearch') return 'Allow a search';
  return `Allow ${toolLabel(prompt.toolName)}`;
}

/** An MCP tool by its own name (`mcp__github__create_issue` → `create_issue`). */
export function toolLabel(name: string): string {
  const parts = name.split('__');
  return name.startsWith('mcp__') && parts.length >= 3 ? parts.slice(2).join('__') : name;
}

/** The one line a card shows in its code box: the command, the file or the address. */
export function promptSubject(prompt: Pick<RemotePrompt, 'toolName' | 'input'> & Partial<Pick<RemotePrompt, 'title' | 'approval'>>): string {
  if (prompt.approval) return prompt.title ?? 'A card to approve';
  return toolSummary(prompt.toolName, prompt.input);
}

/**
 * All of what a tool prompt asks, every line of it: the command, the file or the address. Allow approves all of it,
 * so the card that offers Allow shows all of it.
 */
export function promptText(prompt: Pick<RemotePrompt, 'toolName' | 'input'>): string {
  const input = (prompt.input ?? {}) as Record<string, unknown>;
  const text = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt', 'task'].map((key) => input[key]).find((value): value is string => typeof value === 'string' && value.trim() !== '');
  return text?.trim() ?? prompt.toolName;
}

/** Whether the one line of a home card shows all of what a tool prompt asks, so Allow can sit under it. */
export function promptFitsLine(prompt: Pick<RemotePrompt, 'toolName' | 'input' | 'truncated' | 'choices' | 'approval'>): boolean {
  // Seshboard's approval card: never allowed from one line, whatever it asks.
  if (prompt.approval) return false;
  const text = promptText(prompt);
  // A card with a picker (the tool a pipeline's steps run with) is answered in its own panel, never with one tap on the home card.
  return !prompt.truncated && !prompt.choices?.length && !text.includes('\n') && text.length <= 120;
}

/** What each picker on a card shows to begin with: its own value, the default the computer's card starts on. */
export function initialPicks(choices: RemotePrompt['choices']): Record<string, string> {
  return Object.fromEntries((choices ?? []).map((choice) => [choice.key, choice.value]));
}

/**
 * Allow with what was picked. A card without pickers allows as before, so the computer takes its defaults; the
 * computer checks each pick against what the card offered and refuses one it didn't.
 */
export function allowWithPicks(picks: Record<string, string>, choices: RemotePrompt['choices']): PermissionDecision {
  return choices?.length ? { behavior: 'allow', updatedInput: { choices: picks } } : { behavior: 'allow' };
}

/** The first line of a question (the first of several), or the plan's first line, for the compact row. */
export function promptLine(prompt: Pick<RemotePrompt, 'toolName' | 'input'>): string {
  const input = (prompt.input ?? {}) as { questions?: Array<{ question?: unknown }>; plan?: unknown };
  const text = promptKind(prompt) === 'question' ? input.questions?.find((q) => typeof q?.question === 'string')?.question : input.plan;
  const line = typeof text === 'string' ? (text.split('\n').find((l) => l.trim()) ?? '').replace(/^#+\s*/, '').trim() : '';
  return line.length > 140 ? `${line.slice(0, 137)}...` : line;
}

/** What a prompt asks, for the one line the docked prompt folds to while you type: "Allow Bash?", "A question". */
export function promptAsk(prompt: Asked): string {
  if (prompt.approval) return prompt.title ?? 'A card to approve';
  const kind = promptKind(prompt);
  if (kind === 'question') return 'A question';
  if (kind === 'plan') return 'A plan to start';
  return `Allow ${toolLabel(prompt.toolName)}?`;
}

/** What a prompt asks, in a few words, for its row in the wide sidebar: "Allow Bash", "a question", "a plan". */
export function promptShort(prompt: Asked): string {
  if (prompt.approval) return approvalWhat(prompt.title);
  const kind = promptKind(prompt);
  if (kind === 'question') return 'a question';
  if (kind === 'plan') return 'a plan';
  return `Allow ${toolLabel(prompt.toolName)}`;
}

/** An approval card's texts with those that came after it; one that isn't as long as the card says is still missing (null). */
export function approvalBlocks(card: RemoteApproval, loaded: ReadonlyMap<number, string>): Array<{ label: string; text: string | null }> {
  return card.blocks.map((block, i) => {
    const text = block.text ?? loaded.get(i) ?? null;
    return { label: block.label, text: text?.length === block.length ? text : null };
  });
}

/** Allow on an approval card: what was ticked and picked, as the computer's own card sends it. `always`: its Always allow. */
export const allowApproval = (options: Record<string, boolean>, picks: Record<string, string>, always = false): PermissionDecision => ({ behavior: 'allow', ...(always ? { always } : {}), updatedInput: { options, ...(Object.keys(picks).length ? { choices: picks } : {}) } });

/**
 * What a session waits for that this phone has no card for, as lines for its view: a form or a page of an MCP server,
 * or, with a computer too old to say it, only that it needs you. Empty while a card shows, or nothing waits.
 */
export function waitingLines(sessionId: string, needsYou: boolean, shown: number, waiting: RemoteSessions['waiting'], computer: string | undefined): string[] {
  const where = computer ? `Waiting for you on ${computer}` : 'Waiting for you on your computer';
  const said = (waiting ?? []).filter((w) => w.sessionId === sessionId);
  if (said.length) return said.map((w) => `${where}: ${w.what}${/[.?!…]$/.test(w.what) ? '' : '.'} Answer it there.`);
  return needsYou && shown === 0 ? [`${where}. Answer it there.`] : [];
}
