import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import { ELICITATION_TOOL } from '@seshboard/protocol';

const DESTINATION: Record<string, string> = {
  session: 'for this session',
  localSettings: 'in this project (just you)',
  projectSettings: 'in this project (shared)',
  userSettings: 'everywhere',
  cliArg: 'for this session',
};

const MODE: Record<string, string> = {
  default: 'Ask before edits',
  acceptEdits: 'Accept edits',
  plan: 'Plan mode',
  auto: 'Auto mode',
  dontAsk: "Don't ask",
  bypassPermissions: 'Bypass permissions',
};

const rule = (r: { toolName: string; ruleContent?: string }) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName);

/** Where a rule is saved, in the button's few words; the full words (`DESTINATION`) are in its tooltip. */
const SHORT_DESTINATION: Record<string, string> = {
  session: 'for this session',
  localSettings: 'here',
  projectSettings: 'here for everyone',
  userSettings: 'everywhere',
  cliArg: 'for this session',
};

/** What the button says it will do, and everything it saves, one change a line, for its tooltip. */
export interface AlwaysAllowText {
  label: string;
  detail: string;
}

/**
 * Describes Claude Code's "always allow" suggestions in words. `label` is short, for the button: one rule by its
 * program or target, and where it is saved ("Allow npm test commands here"). `detail` says exactly what it will
 * change, every rule and where it goes, session-only extras included. Null when nothing is offered.
 */
export function describeSuggestions(suggestions: readonly PermissionUpdate[] | undefined): AlwaysAllowText | null {
  if (!suggestions?.length) return null;
  const lines = suggestions.flatMap((update): string[] => {
    const where = DESTINATION[update.destination] ?? '';
    switch (update.type) {
      case 'addRules':
      case 'replaceRules': {
        const verb = update.behavior === 'allow' ? 'Allow' : update.behavior === 'deny' ? 'Deny' : 'Ask for';
        return [`${verb} ${update.rules.map(rule).join(', ')} ${where}`.trim()];
      }
      case 'setMode':
        return [`Switch to ${MODE[update.mode] ?? update.mode} ${where}`.trim()];
      case 'addDirectories':
        return [`Allow access to ${update.directories.join(', ')} ${where}`.trim()];
      default:
        return [];
    }
  });
  const label = shortLabel(suggestions);
  return label && lines.length ? { label, detail: lines.join('\n') } : null;
}

const isSession = (update: PermissionUpdate) => update.destination === 'session' || update.destination === 'cliArg';

/** The button's words: the first change that lasts (a session-only extra only when nothing lasts), plus how many more rules it saves. */
function shortLabel(suggestions: readonly PermissionUpdate[]): string | null {
  const shown = suggestions.filter((u) => u.type !== 'removeRules' && u.type !== 'removeDirectories');
  const lasting = shown.filter((u) => !isSession(u));
  const counted = lasting.length ? lasting : shown;
  const first = counted[0];
  if (!first) return null;
  const where = SHORT_DESTINATION[first.destination] ?? '';
  if (first.type === 'setMode') return `Switch to ${MODE[first.mode] ?? first.mode} ${where}`.trim();
  // Each rule or folder of the changes counted is one thing saved; the label names the first and counts the rest.
  const things = counted.reduce((n, u) => n + (u.type === 'addRules' || u.type === 'replaceRules' ? u.rules.length : u.type === 'addDirectories' ? u.directories.length : 1), 0);
  const more = things > 1 ? ` and ${things - 1} more` : '';
  let subject: string;
  let verb = 'Allow';
  if (first.type === 'addRules' || first.type === 'replaceRules') {
    const r = first.rules[0];
    if (!r) return null;
    subject = ruleSubject(r);
    verb = first.behavior === 'allow' ? 'Allow' : first.behavior === 'deny' ? 'Deny' : 'Ask for';
  } else if (first.type === 'addDirectories') {
    subject = `access to ${folderName(first.directories[0] ?? '')}`;
  } else return null;
  return `${verb} ${subject}${more} ${where}`.trim();
}

const READS = new Set(['Read', 'Glob', 'Grep', 'LS']);
const EDITS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/** One rule in a few words: a command by its program names, a fetch by its domain, a file rule by its folder. */
export function ruleSubject(r: { toolName: string; ruleContent?: string }): string {
  const content = r.ruleContent?.trim();
  if (r.toolName === 'Bash' || r.toolName === 'PowerShell') {
    if (!content) return 'all commands';
    // `npm test:*` and `npm test *` allow every command that starts so; anything else is that exact command.
    const prefix = /(?::\*|\s\*)$/.test(content);
    const command = prefix ? content.replace(/(?::\*|\s\*)$/, '').trim() : content;
    const programs = commandPrograms(command);
    if (prefix) {
      // A plain prefix (`npm test`) reads best as it is; one with operators is named by its programs.
      const plain = programs.length <= 1 && !/[|&;<>()$`]/.test(command) && command.length <= 30;
      return `${plain ? command : listNames(programs) || 'these'} commands`;
    }
    return programs.length ? `this ${listNames(programs)} command` : 'this command';
  }
  if (!content) return r.toolName === 'WebSearch' ? 'web searches' : toolWords(r.toolName);
  if (r.toolName === 'WebFetch') return `fetches from ${content.replace(/^domain:/, '')}`;
  if (READS.has(r.toolName)) return `reads in ${folderName(content)}`;
  if (EDITS.has(r.toolName)) return `edits in ${folderName(content)}`;
  return `${toolWords(r.toolName)} (${content.length > 30 ? `${content.slice(0, 29)}…` : content})`;
}

/** `mcp__github__create_issue` reads as `github create_issue`; other tools keep their name. */
function toolWords(toolName: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(toolName);
  return mcp ? `${mcp[1]} ${mcp[2]}` : toolName;
}

/** The last real folder of a path or glob, with a slash: `//Users/me/app/**` is `app/`. */
function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter((p) => p && !p.includes('*'));
  const last = parts[parts.length - 1];
  return last ? `${last}/` : path;
}

/** "grep", "grep, head", "grep, head, sed", "grep, head and 3 more". */
function listNames(names: readonly string[]): string {
  if (names.length <= 3) return names.join(', ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

/** Commands that only set up the others: named only when nothing else runs. */
const SETUP = new Set(['cd', 'pushd', 'popd', 'export', 'set', 'source', '.', 'true']);
/** Words that run the next word: the program is the one after. */
const WRAPPERS = new Set(['sudo', 'env', 'time', 'nohup', 'exec', 'command', 'xargs']);

/**
 * The programs a shell command runs, in order and once each: the first word of every part between `&&`, `||`,
 * `;`, `|` and `&`, outside quotes, without variable assignments, wrappers (`sudo`, `env`) or its folder.
 */
export function commandPrograms(command: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"') i++;
      current += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      current += c;
    } else if (c === '\\') {
      current += c + (command[i + 1] ?? '');
      i++;
    } else if (c === ';' || c === '|' || c === '&' || c === '\n' || c === '(' || c === ')') {
      // `2>&1` and `>&2` are redirects, not a part of their own.
      if (c === '&' && (command[i - 1] === '>' || command[i + 1] === '>')) {
        current += c;
        continue;
      }
      parts.push(current);
      current = '';
    } else current += c;
  }
  parts.push(current);
  const programs: string[] = [];
  const setup: string[] = [];
  for (const part of parts) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    let k = 0;
    while (k < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[k]!) || WRAPPERS.has(words[k]!) || (k > 0 && WRAPPERS.has(words[k - 1]!) && words[k]!.startsWith('-')))) k++;
    const word = words[k];
    if (!word || /^[<>0-9]/.test(word)) continue;
    const name = word.replace(/^['"]|['"]$/g, '').split(/[\\/]/).pop() ?? word;
    if (!name) continue;
    const list = SETUP.has(name) ? setup : programs;
    if (!list.includes(name)) list.push(name);
  }
  return programs.length ? programs : setup;
}

/** Tools that ask the person something rather than for permission: no mode answers them. */
const QUESTION_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode', ELICITATION_TOOL]);
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/**
 * Whether a prompt that is already waiting should go back to Claude Code after the mode changed to `mode`.
 * Claude Code decides a tool call's permission once, when it asks, so a prompt asked before the change keeps
 * waiting even when the new mode would have let it run. Sent back, the call is checked again under the new mode.
 * Only for modes that ask less (Accept edits only for edits); a prompt a user's ask rule forced stays.
 */
export function recheckAfterModeChange(prompt: { toolName: string; matchedAskRule: boolean }, mode: string): boolean {
  if (QUESTION_TOOLS.has(prompt.toolName) || prompt.matchedAskRule) return false;
  if (mode === 'acceptEdits') return EDIT_TOOLS.has(prompt.toolName);
  return mode === 'auto' || mode === 'dontAsk' || mode === 'bypassPermissions';
}

/** What Claude reads for a prompt sent back after a mode change, so it makes the same call again. */
export const RECHECK_MESSAGE = 'The permission mode changed while this tool call waited for an answer, so it did not run. Make the same tool call again, unchanged.';
