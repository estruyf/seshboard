import { describe, expect, it } from 'vitest';
import { CODEX_MODES, codexModeOf, codexModeSettings, modeOfSettings, reasoningSummary, sandboxPolicy, workspaceWriteConfig } from './codexModes.ts';

describe('codexModeSettings', () => {
  it('maps each of Seshboard\'s modes to a sandbox and an approval policy', () => {
    expect(codexModeSettings('default')).toEqual({ sandbox: 'read-only', approvalPolicy: 'on-request', plan: false });
    expect(codexModeSettings('acceptEdits')).toEqual({ sandbox: 'workspace-write', approvalPolicy: 'on-request', plan: false });
    expect(codexModeSettings('plan')).toEqual({ sandbox: 'read-only', approvalPolicy: 'on-request', plan: true });
    expect(codexModeSettings('auto')).toEqual({ sandbox: 'workspace-write', approvalPolicy: 'never', plan: false });
  });

  it('has a row for every mode it offers', () => {
    for (const mode of CODEX_MODES) expect(codexModeSettings(mode.value as never)).toBeDefined();
  });

  it("treats Claude Code's other modes as Ask before edits, never as full access", () => {
    expect(codexModeSettings('bypassPermissions')).toEqual(codexModeSettings('default'));
    expect(codexModeSettings('dontAsk')).toEqual(codexModeSettings('default'));
  });

  it('keeps a read-only session read-only whatever its mode, without asking', () => {
    expect(codexModeSettings('auto', true)).toEqual({ sandbox: 'read-only', approvalPolicy: 'never', plan: false });
  });

  it('never gives full access', () => {
    expect(sandboxPolicy('read-only')).toEqual({ type: 'readOnly', networkAccess: false });
    expect(sandboxPolicy('workspace-write').type).toBe('workspaceWrite');
  });

  it("takes the network and writable roots from Codex's config, and only for the workspace sandbox", () => {
    const workspace = workspaceWriteConfig({ sandbox_workspace_write: { writable_roots: ['/a', 3], network_access: true, other: 'x' } });
    expect(workspace).toEqual({ writable_roots: ['/a'], network_access: true, exclude_tmpdir_env_var: false, exclude_slash_tmp: false });
    expect(sandboxPolicy('workspace-write', ['/m', '/a'], workspace)).toEqual({ type: 'workspaceWrite', writableRoots: ['/a', '/m'], networkAccess: true, excludeTmpdirEnvVar: false, excludeSlashTmp: false });
    expect(sandboxPolicy('read-only', [], workspace)).toEqual({ type: 'readOnly', networkAccess: false });
    expect(workspaceWriteConfig({})).toBeNull();
    expect(sandboxPolicy('workspace-write', [], null)).toMatchObject({ networkAccess: false, writableRoots: [] });
  });
});

describe('reasoningSummary', () => {
  it('is auto unless the config sets one', () => {
    expect(reasoningSummary({})).toBe('auto');
    expect(reasoningSummary({ model_reasoning_summary: null })).toBe('auto');
    expect(reasoningSummary({ model_reasoning_summary: 'concise' })).toBeUndefined();
    expect(reasoningSummary(null)).toBeUndefined();
  });
});

describe('modeOfSettings', () => {
  const read = { type: 'readOnly' };
  const write = { type: 'workspaceWrite' };
  it('reads back the mode each of the four sends', () => {
    expect(modeOfSettings({ collaborationMode: { mode: 'default' }, sandboxPolicy: read, approvalPolicy: 'on-request' })).toBe('default');
    expect(modeOfSettings({ collaborationMode: { mode: 'default' }, sandboxPolicy: write, approvalPolicy: 'on-request' })).toBe('acceptEdits');
    expect(modeOfSettings({ collaborationMode: { mode: 'default' }, sandboxPolicy: write, approvalPolicy: 'never' })).toBe('auto');
    expect(modeOfSettings({ collaborationMode: { mode: 'plan' }, sandboxPolicy: read, approvalPolicy: 'on-request' })).toBe('plan');
  });

  it('says nothing for settings that are none of them', () => {
    expect(modeOfSettings({ sandboxPolicy: { type: 'dangerFullAccess' }, approvalPolicy: 'never' })).toBeNull();
    expect(modeOfSettings({ sandboxPolicy: read, approvalPolicy: 'never' })).toBeNull();
    expect(modeOfSettings({})).toBeNull();
  });

  it("names Claude Code's other modes as Ask before edits", () => {
    expect(codexModeOf('dontAsk')).toBe('default');
    expect(codexModeOf('auto')).toBe('auto');
  });
});
