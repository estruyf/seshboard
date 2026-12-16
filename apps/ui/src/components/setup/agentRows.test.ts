import { describe, expect, it } from 'vitest';
import type { ProviderDetection } from '@seshboard/protocol/client';
import { agentRow, agentsBlocked, type ClaudeState } from './agentRows.ts';

const claude = (over: Partial<ClaudeState> = {}): { claude: ClaudeState } => ({ claude: { installed: true, version: '2.1.0', signedIn: true, sessions: 29, ...over } });
const detection = (over: Partial<ProviderDetection> = {}): { detection: ProviderDetection } => ({
  detection: { id: 'copilot', installed: true, version: '1.0.4', folder: '/Users/me/.copilot', folderExists: true, sessions: 6, signedIn: true, login: 'me', ...over },
});

describe('the agent rows', () => {
  it('Claude Code found and signed in: always on, never switchable', () => {
    expect(agentRow(claude(), 'this Mac')).toEqual({ state: 'ready', line: 'Version 2.1.0 · signed in · 29 sessions found', switchable: false });
    expect(agentRow(claude({ version: null, sessions: 1 }), 'this Mac').line).toBe('signed in · 1 session found');
  });

  it('Claude Code not signed in, missing, or not known yet', () => {
    expect(agentRow(claude({ signedIn: false }), 'this Mac')).toEqual({ state: 'signin', line: 'Installed, not signed in', switchable: false });
    expect(agentRow(claude({ installed: false }), 'this PC')).toEqual({ state: 'missing', line: 'Not found on this PC. Install it, then press Check again.', switchable: false });
    expect(agentRow(claude({ installed: null }), 'this Mac').state).toBe('checking');
  });

  it('another agent installed and signed in can be turned on', () => {
    expect(agentRow(detection(), 'this Mac')).toEqual({ state: 'ready', line: 'Version 1.0.4 · signed in · 6 sessions found', switchable: true });
  });

  it('another agent installed but signed out asks to sign in', () => {
    expect(agentRow(detection({ signedIn: false, login: null }), 'this Mac')).toEqual({ state: 'signin', line: 'Installed, not signed in', switchable: true });
  });

  it('another agent not installed has its switch off', () => {
    expect(agentRow(detection({ installed: false, version: null }), 'this Mac')).toEqual({ state: 'missing', line: 'Not found on this Mac. Install it, then press Check again.', switchable: false });
    expect(agentRow({ detection: null }, 'this Mac')).toEqual({ state: 'checking', line: 'Looking for it…', switchable: false });
  });

  it('Continue waits for Claude Code', () => {
    expect(agentsBlocked(claude().claude)).toBeNull();
    // Signed out still continues: the sign in can come later.
    expect(agentsBlocked(claude({ signedIn: false }).claude)).toBeNull();
    expect(agentsBlocked(claude({ installed: false }).claude)).toMatch(/Install Claude Code/);
    expect(agentsBlocked(claude({ installed: null }).claude)).toMatch(/Looking/);
  });
});
