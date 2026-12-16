import type { ProviderDetection } from '@seshboard/protocol/client';

/** What the setup knows about Claude Code: from its update check (installed, version) and the default profile (signed in). */
export interface ClaudeState {
  /** Null while the engine has not answered yet. */
  installed: boolean | null;
  version: string | null;
  signedIn: boolean;
  /** Its sessions in the list. */
  sessions: number;
}

/** One row of step 1's agent list. */
export interface AgentRow {
  /** `checking` while the answer is not in yet. */
  state: 'ready' | 'signin' | 'missing' | 'checking';
  line: string;
  /** Its switch can be turned on or off (Claude Code's is always on). */
  switchable: boolean;
}

const found = (count: number) => `${count} ${count === 1 ? 'session' : 'sessions'} found`;

/** "Version 2.1.0 · signed in · 29 sessions found", without the version when it is not known. */
const readyLine = (version: string | null, sessions: number) => [version ? `Version ${version}` : null, 'signed in', found(sessions)].filter(Boolean).join(' · ');

/**
 * A row for Claude Code (`ClaudeState`) or another agent (its `providers.detect` answer, null while asked). `computer`
 * is "this Mac" or "this PC".
 */
export function agentRow(input: { claude: ClaudeState } | { detection: ProviderDetection | null }, computer: string): AgentRow {
  const missing = `Not found on ${computer}. Install it, then press Check again.`;
  if ('claude' in input) {
    const { claude } = input;
    if (claude.installed === null) return { state: 'checking', line: 'Looking for it…', switchable: false };
    if (!claude.installed) return { state: 'missing', line: missing, switchable: false };
    if (!claude.signedIn) return { state: 'signin', line: 'Installed, not signed in', switchable: false };
    return { state: 'ready', line: readyLine(claude.version, claude.sessions), switchable: false };
  }
  const { detection } = input;
  if (!detection) return { state: 'checking', line: 'Looking for it…', switchable: false };
  if (!detection.installed) return { state: 'missing', line: missing, switchable: false };
  if (!detection.signedIn) return { state: 'signin', line: 'Installed, not signed in', switchable: true };
  return { state: 'ready', line: readyLine(detection.version, detection.sessions), switchable: true };
}

/** Continue on step 1 needs Claude Code; the tooltip says why it is off. Null when it can go on. */
export function agentsBlocked(claude: ClaudeState): string | null {
  if (claude.installed === null) return 'Looking for Claude Code…';
  if (!claude.installed) return 'Install Claude Code first. Seshboard runs your sessions with it.';
  return null;
}
