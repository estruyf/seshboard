import { describe, expect, it } from 'vitest';
import { sdkSessionOptions, wrapSession } from './copilotSdk.ts';

describe('sdkSessionOptions', () => {
  it("puts Seshboard's options in the SDK's groups, a Fusion tier under github.capi", async () => {
    const asked: unknown[] = [];
    const onUserInputRequest = async () => ({ answer: 'Yes', wasFreeform: false });
    const onExitPlanModeRequest = async () => ({ approved: false });
    const options = sdkSessionOptions({
      workingDirectory: '/work/demo',
      clientName: 'seshboard',
      model: 'auto',
      autoTier: 'hydrafusion',
      reasoningEffort: 'high',
      streaming: true,
      enableFileChangeTracking: true,
      mcpServers: { visualize: { type: 'local', command: 'node', args: ['v.js'], env: {}, tools: ['*'] } },
      systemMessage: { mode: 'append', content: 'Marks' },
      excludedTools: ['builtin:*'],
      skipCustomInstructions: true,
      enableApps: true,
      permissionMode: 'manual',
      onPermissionRequest: async (request) => (asked.push(request), { kind: 'approve-once' }),
      onUserInputRequest,
      onExitPlanModeRequest,
    });
    expect(options).toMatchObject({
      workingDirectory: '/work/demo',
      clientName: 'seshboard',
      model: 'auto',
      github: { capi: { autoTier: 'hydrafusion' } },
      inference: { reasoningEffort: 'high' },
      events: { streaming: true },
      filesystem: { trackFileChanges: true },
      mcp: { servers: { visualize: { command: 'node' } }, enableApps: true },
      systemMessage: { mode: 'append', content: 'Marks' },
      tools: { excludedTools: ['builtin:*'] },
      instructions: { skipCustomInstructions: true },
    });
    // Nothing left at the top level that the SDK no longer reads there.
    expect(Object.keys(options).filter((k) => options[k as keyof typeof options] !== undefined).sort()).toEqual(['clientName', 'events', 'filesystem', 'github', 'inference', 'instructions', 'interaction', 'mcp', 'model', 'permissions', 'systemMessage', 'tools', 'workingDirectory']);
    expect(options.interaction).toEqual({ onUserInputRequest, onExitPlanModeRequest });
    expect(options.permissions!.mode).toBe('manual');
    await expect(options.permissions!.onRequest!({ kind: 'read', path: '/a' } as never, { sessionId: 's' } as never)).resolves.toEqual({ kind: 'approve-once' });
    expect(asked).toEqual([{ kind: 'read', path: '/a' }]);
  });

  it('puts the hooks under hooks.handlers', () => {
    const hooks = { onPostToolUse: () => undefined, onPostToolUseFailure: () => undefined };
    expect(sdkSessionOptions({ workingDirectory: '/w', clientName: 'seshboard', streaming: true, hooks, onPermissionRequest: async () => ({ kind: 'reject' }) }).hooks).toEqual({ handlers: hooks });
  });

  it("puts Fusion's tier under github.capi as Copilot CLI's --fusion-tier", () => {
    const options = sdkSessionOptions({ workingDirectory: '/w', clientName: 'seshboard', model: 'fusion', fusionTier: 'high', streaming: false, onPermissionRequest: async () => ({ kind: 'reject' }) });
    expect(options.model).toBe('fusion');
    expect(options.github).toEqual({ capi: { fusionTier: 'high' } });
  });

  it('leaves out the groups a session does not use', () => {
    const options = sdkSessionOptions({ workingDirectory: '/w', clientName: 'seshboard', streaming: false, onPermissionRequest: async () => ({ kind: 'reject' }) });
    expect(options.github).toBeUndefined();
    expect(options.tools).toBeUndefined();
    expect(options.mcp).toBeUndefined();
    expect(options.interaction).toEqual({ onUserInputRequest: undefined, onExitPlanModeRequest: undefined });
  });
});

describe('wrapSession', () => {
  it('passes a message to take back on to the SDK, and its answer back', async () => {
    const asked: unknown[] = [];
    const queue = { withdrawMessage: async (params: unknown) => (asked.push(params), { removed: true }) };
    const session = wrapSession({ rpc: { queue } } as unknown as Parameters<typeof wrapSession>[0]);
    await expect(session.rpc.queue.withdrawMessage({ messageId: 'm1', expectedPrompt: 'one' })).resolves.toEqual({ removed: true });
    expect(asked).toEqual([{ messageId: 'm1', expectedPrompt: 'one' }]);
  });
});
