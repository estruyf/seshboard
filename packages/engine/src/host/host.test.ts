import type { Options, PermissionResult, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { NO_SCOPE } from '../companions/lookGuard.ts';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { SKIM_MARKS_PROMPT, RpcError, type ModelOption, type PermissionRequest, type QueuedMessage, type SessionHostInfo, type StreamDelta } from '@seshboard/protocol';
import type { RawSessionMessage } from '../claude/transcript.ts';
import { openCacheDatabase } from '../db/database.ts';
import { HostManager, settledForMove, type HostManagerDeps, type SdkRuntime } from './hostManager.ts';
import type { LimitStop } from '../usageLimit/usageLimit.ts';
import { commandPrograms, describeSuggestions, RECHECK_MESSAGE } from './permissions.ts';
import { plainRepo } from '../system/testing.ts';
import { buildOptions, CLAUDE_MISSING_MESSAGE, failureMessage, isFallbackModel, resultOutcome, toModelOption, type HostConfig } from './sessionHost.ts';
import { createMemorySessionSettings, createSessionSettingsStore, type SessionSettingsStore } from './sessionSettings.ts';
import { summarise, type StoredUpNext } from './upNextStore.ts';

/** Minimal async channel that can also fail, like a Claude Code process dying. */
class Channel<T> implements AsyncIterable<T> {
  private items: Array<{ value: T } | { error: Error }> = [];
  private wake: (() => void) | undefined;
  private done = false;
  push(value: T) {
    this.items.push({ value });
    this.wake?.();
  }
  fail(error: Error) {
    this.items.push({ error });
    this.wake?.();
  }
  end() {
    this.done = true;
    this.wake?.();
  }
  async *[Symbol.asyncIterator]() {
    while (true) {
      while (this.items.length) {
        const item = this.items.shift()!;
        if ('error' in item) throw item.error;
        yield item.value;
      }
      if (this.done) return;
      await new Promise<void>((r) => (this.wake = r));
    }
  }
}

const SUGGESTION = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' }] as const;

/** `bash:` with `cat ` in it: reading outside the folder, allowed for the session only. */
const READ_SUGGESTION = [{ type: 'addRules', rules: [{ toolName: 'Read', ruleContent: '//docs/**' }], behavior: 'allow', destination: 'session' }, { type: 'addDirectories', directories: ['/notes'], destination: 'session' }] as const;

const EDIT_SUGGESTION = [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] as const;

/**
 * Scripted stand-in for a Claude Code process. Prompts starting with `bash:` ask for permission, `tools:Write,Bash`
 * makes those tool calls and asks for each at once, `serial:Write,Write` one after the other; `crash` kills it.
 */
class FakeQuery {
  readonly out = new Channel<unknown>();
  interrupts = 0;
  /** What reached Claude Code, in order. */
  received: Array<{ text: string; priority?: string }> = [];
  stoppedTasks: string[] = [];
  closed = false;
  /** The host ended its input (it lets go of the process once it has stopped). */
  inputEnded = false;
  mode: string;
  model = 'fake-model';
  /** The model its plain replies come from (`message.model`); the fallback when the main one is overloaded. */
  replyModel = 'fake';
  /** The folder Claude's shell is in, which `cd` moves; each turn's init reports it. */
  shellCwd: string | undefined;
  /** The resumed session left a background task behind: Claude Code ends an empty turn for its notification first. */
  leftoverTask = false;
  constructor(
    readonly prompt: AsyncIterable<SDKUserMessage>,
    readonly options: Options,
  ) {
    this.mode = options.permissionMode ?? 'default';
    void this.run();
  }
  [Symbol.asyncIterator]() {
    return this.out[Symbol.asyncIterator]();
  }
  private async run() {
    // Claude Code takes the id we pass for new sessions and forks; a resume keeps the resumed id.
    const sessionId = (this.options.sessionId ?? this.options.resume)!;
    const state = (s: string) => this.out.push({ type: 'system', subtype: 'session_state_changed', state: s, session_id: sessionId });
    const assistant = (text: string) =>
      this.out.push({ type: 'assistant', uuid: `a-${text}`, parent_tool_use_id: null, session_id: sessionId, message: { model: this.replyModel, content: [{ type: 'text', text }] } });
    for await (const message of this.prompt) {
      const text = (message.message.content as Array<{ type: string; text?: string }>).find((c) => c.type === 'text')?.text ?? '';
      this.received.push({ text, ...(message.priority ? { priority: message.priority } : {}) });
      this.out.push({ type: 'system', subtype: 'init', session_id: sessionId, cwd: this.shellCwd ?? this.options.cwd, model: this.model, permissionMode: this.mode });
      state('running');
      if (this.options.maxTurns === 1 && Array.isArray(this.options.tools) && !this.options.tools.length) {
        await this.answerOnce(sessionId, text);
        state('idle');
        continue;
      }
      if (text.startsWith('work:')) {
        await this.workRun(sessionId, text);
        state('idle');
        continue;
      }
      if (text.startsWith('<side-question>')) {
        await this.answerSideQuestion(sessionId, text);
        state('idle');
        continue;
      }
      if (text.startsWith('limit')) {
        // A usage limit: Claude Code reports it rejected, says so as an error message, and the turn ends as an error.
        const said = "You've hit your limit · resets 3pm";
        this.out.push({ type: 'rate_limit_event', session_id: sessionId, rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1_760_000_000 } });
        this.out.push({ type: 'assistant', uuid: `a-${text}`, error: 'rate_limit', parent_tool_use_id: null, session_id: sessionId, message: { model: 'fake', content: [{ type: 'text', text: said }] } });
        this.out.push({ type: 'result', subtype: 'success', is_error: true, result: said, total_cost_usd: 0, session_id: sessionId });
        state('idle');
        continue;
      }
      if (text.startsWith('signed out')) {
        // The login expired: Claude Code says so as an error message, and the turn ends as an error.
        const said = 'OAuth token has expired · Please run /login';
        this.out.push({ type: 'assistant', uuid: `a-${text}`, error: 'authentication_failed', parent_tool_use_id: null, session_id: sessionId, message: { model: 'fake', content: [{ type: 'text', text: said }] } });
        this.out.push({ type: 'result', subtype: 'success', is_error: true, result: said, total_cost_usd: 0, session_id: sessionId });
        state('idle');
        continue;
      }
      if (text === 'rate updates') {
        // A busy turn: the same rate-limit update over and over, then a different one, then the reply.
        const info = (resetsAt: number, status = 'allowed') => ({ type: 'rate_limit_event', session_id: sessionId, rate_limit_info: { status, rateLimitType: 'five_hour', resetsAt } });
        for (const message of [info(10), info(10), info(10), info(10, 'allowed_warning'), info(10, 'allowed_warning'), info(20, 'allowed_warning')]) this.out.push(message);
      }
      if (text === 'crash') {
        this.out.fail(new Error('Claude Code process exited with code 1'));
        return;
      }
      if (text.startsWith('tools:') || text.startsWith('serial:')) {
        const [kind, list] = text.split(':') as [string, string];
        const tools = list.split(',');
        this.out.push({ type: 'assistant', uuid: 'a-calls', parent_tool_use_id: null, session_id: sessionId, message: { model: 'fake', content: tools.map((name, i) => ({ type: 'tool_use', id: `tool-${this.received.length}-${i + 1}`, name, input: {} })) } });
        state('requires_action');
        const ask = (tool: string, i: number) =>
          this.options.canUseTool!(tool, { tool }, {
            signal: new AbortController().signal,
            suggestions: (tool === 'Write' ? [...EDIT_SUGGESTION] : []) as never,
            toolUseID: `tool-${this.received.length}-${i + 1}`,
          } as never) as Promise<PermissionResult>;
        const results: PermissionResult[] = [];
        if (kind === 'tools') results.push(...(await Promise.all(tools.map(ask))));
        else for (const [i, tool] of tools.entries()) results.push(await ask(tool, i));
        state('running');
        assistant(results.map((r, i) => `${tools[i]}=${r.behavior === 'deny' && r.message === RECHECK_MESSAGE ? 'recheck' : r.behavior}`).join(' '));
      } else if (text.startsWith('bash:')) {
        state('requires_action');
        const result = (await this.options.canUseTool!('Bash', { command: text.slice(5) }, {
          signal: new AbortController().signal,
          suggestions: (text.startsWith('bash:cat ') ? [...READ_SUGGESTION] : [...SUGGESTION]) as never,
          toolUseID: 'tool-1',
        } as never)) as PermissionResult;
        state('running');
        assistant(`${result.behavior}${'updatedPermissions' in result && result.updatedPermissions ? '+always' : ''}`);
      } else {
        if (text === 'skill') {
          // Claude Code answers the Skill tool, then adds the skill's instructions as a synthetic message.
          this.out.push({ type: 'user', uuid: 'u-launch', parent_tool_use_id: null, session_id: sessionId, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'skill-1', content: 'Launching skill: deploy' }] } });
          // And a compaction's summary: the file has it on the compaction's own line.
          this.out.push({ type: 'user', uuid: 'u-summary', parent_tool_use_id: null, isCompactSummary: true, session_id: sessionId, message: { role: 'user', content: 'This session is being continued.' } });
          this.out.push({ type: 'user', uuid: 'u-skill-body', parent_tool_use_id: null, isSynthetic: true, session_id: sessionId, message: { role: 'user', content: [{ type: 'text', text: 'Base directory for this skill: /skills/deploy' }] } });
        }
        this.out.push({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', content_block: { type: 'text' } } });
        for (const chunk of ['Hel', 'lo']) {
          this.out.push({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: chunk } } });
        }
        if (text === 'cache') {
          // A reply that wrote to the hour-long prompt cache.
          const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 5, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 5 } };
          this.out.push({ type: 'assistant', uuid: 'a-cache', parent_tool_use_id: null, session_id: sessionId, message: { model: 'fake', content: [{ type: 'text', text: 'Hello' }], usage } });
        } else assistant('Hello');
      }
      this.out.push({ type: 'result', subtype: text === 'fail' ? 'error_during_execution' : 'success', is_error: text === 'fail', total_cost_usd: 0.01, session_id: sessionId });
      state('idle');
      // Claude Code's guess at the next message comes after the result, when it has one.
      if (text.startsWith('suggest:')) this.out.push({ type: 'prompt_suggestion', suggestion: text.slice(8), uuid: `s-${text}`, session_id: sessionId });
    }
    this.inputEnded = true;
  }
  async interrupt() {
    this.interrupts++;
  }
  async stopTask(taskId: string) {
    this.stoppedTasks.push(taskId);
  }
  /** The calls that run in the foreground, as the SDK knows them; Ctrl+B takes them out. */
  foreground = new Set<string>();
  backgrounded: Array<string | undefined> = [];
  /** As the SDK answers: true when something was backgrounded, false only for an id that matched no foreground task. */
  async backgroundTasks(toolUseId?: string) {
    this.backgrounded.push(toolUseId);
    if (toolUseId === undefined) return this.foreground.size > 0;
    return this.foreground.delete(toolUseId);
  }
  async setPermissionMode(mode: string) {
    this.mode = mode;
  }
  async setModel(model?: string) {
    this.model = model ?? 'default';
  }
  /** What the host sent through setMaxThinkingTokens. */
  thinkingCalls: Array<[number | null, string | null | undefined]> = [];
  async setMaxThinkingTokens(tokens: number | null, display?: string | null) {
    this.thinkingCalls.push([tokens, display]);
  }
  /** What the host sent through applyFlagSettings. */
  flagSettings: Array<Record<string, unknown>> = [];
  async applyFlagSettings(settings: Record<string, unknown>) {
    this.flagSettings.push(settings);
  }
  /** Skills written to disk after start, picked up by reloadSkills(). */
  newSkills: Array<{ name: string; description: string; argumentHint: string }> = [];
  private skills: Array<{ name: string; description: string; argumentHint: string }> = [];
  /** Claude Code answers the initialize request at start, before any turn. */
  async initializationResult() {
    return { capabilities: [] };
  }
  async supportedCommands() {
    return [
      { name: 'review', description: 'Review the diff', argumentHint: '' },
      { name: 'doctor', description: 'Terminal only', argumentHint: '' },
      { name: '__remote-workflow', description: 'Internal', argumentHint: '' },
      ...this.skills,
    ];
  }
  async reloadSkills() {
    this.skills = [...this.newSkills];
    return { skills: this.skills };
  }
  async mcpServerStatus() {
    return [];
  }
  async supportedAgents() {
    return [];
  }
  /** How often the host asked for /reload-plugins. */
  pluginReloads = 0;
  async reloadPlugins() {
    this.pluginReloads++;
    this.skills = [...this.newSkills];
    return { commands: await this.supportedCommands(), agents: [], plugins: [{ name: 'linear', path: '/plugins/linear' }], mcpServers: [], error_count: 0 };
  }
  async supportedModels() {
    return [{ value: 'fake', displayName: 'Fake', description: 'Test model', supportsEffort: false }];
  }
  async getContextUsage() {
    return { percentage: 12.4 };
  }
  /** What the PreToolUse hook decided for each tool a side question tried. */
  hookDecisions: Array<{ tool: string; decision: string }> = [];
  /**
   * A side question: Claude tries to read a file and to write one (through the PreToolUse hook), says what it reads
   * next (text the answer drops), then streams its answer. Each response repeats its usage on every block.
   */
  private async answerSideQuestion(sessionId: string, text: string) {
    if (this.leftoverTask) this.out.push({ type: 'result', subtype: 'success', is_error: false, result: '', num_turns: 0, total_cost_usd: 0, session_id: sessionId });
    const hook = this.options.hooks?.PreToolUse?.[0]?.hooks[0];
    for (const [tool, input] of [['Read', { file_path: '/work/app/README.md' }], ['Write', { file_path: '/work/app/x.txt', content: 'x' }]] as const) {
      const out = (await hook?.({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input } as never, undefined, { signal: new AbortController().signal })) as { hookSpecificOutput?: { permissionDecision?: string } } | undefined;
      this.hookDecisions.push({ tool, decision: out?.hookSpecificOutput?.permissionDecision ?? 'none' });
    }
    const usage = { input_tokens: 3, output_tokens: 20, cache_read_input_tokens: 5000, cache_creation_input_tokens: 100 };
    const delta = (chunk: string) => this.out.push({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: chunk } } });
    delta('Let me look.');
    for (const block of [{ type: 'text', text: 'Let me look.' }, { type: 'tool_use', name: 'Read' }]) {
      this.out.push({ type: 'assistant', parent_tool_use_id: null, session_id: sessionId, message: { id: 'msg-1', model: 'fake', usage, content: [block] } });
    }
    const question = text.split('\n').at(-1);
    for (const chunk of ['Answer to ', question]) delta(chunk!);
    this.out.push({ type: 'assistant', parent_tool_use_id: null, session_id: sessionId, message: { id: 'msg-2', model: 'fake', usage, content: [{ type: 'text', text: `Answer to ${question}` }] } });
    this.out.push({ type: 'result', subtype: 'success', is_error: false, result: `Answer to ${question}`, session_id: sessionId });
  }
  /**
   * A companion's run of its own (`lookAround`): `work:` then the tool calls as JSON. Each call is a response of its own
   * (with its usage) that goes through the PreToolUse hook; then the run ends with “Done.”.
   */
  private async workRun(sessionId: string, text: string) {
    const calls = JSON.parse(text.slice('work:'.length)) as Array<{ name: string; input: Record<string, unknown> }>;
    const hook = this.options.hooks?.PreToolUse?.[0]?.hooks[0];
    const usage = { input_tokens: 4_000, output_tokens: 100, cache_read_input_tokens: 12_000, cache_creation_input_tokens: 0 };
    for (const [i, call] of calls.entries()) {
      this.out.push({ type: 'assistant', parent_tool_use_id: null, session_id: sessionId, message: { id: `msg-work-${i}`, model: 'fake', usage, content: [{ type: 'tool_use', name: call.name, input: call.input }] } });
      const out = (await hook?.({ hook_event_name: 'PreToolUse', tool_name: call.name, tool_input: call.input } as never, undefined, { signal: new AbortController().signal })) as { hookSpecificOutput?: { permissionDecision?: string } } | undefined;
      this.hookDecisions.push({ tool: call.name, decision: out?.hookSpecificOutput?.permissionDecision ?? 'none' });
    }
    this.out.push({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', num_turns: calls.length + 1, session_id: sessionId });
  }
  /**
   * A question without a session (`answerOnce`): tries a tool (the hook refuses it), then answers with the prompt
   * echoed. `hang` never answers; `fail` ends as an error.
   */
  private async answerOnce(sessionId: string, text: string) {
    const hook = this.options.hooks?.PreToolUse?.[0]?.hooks[0];
    const out = (await hook?.({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/etc/hosts' } } as never, undefined, { signal: new AbortController().signal })) as { hookSpecificOutput?: { permissionDecision?: string } } | undefined;
    this.hookDecisions.push({ tool: 'Read', decision: out?.hookSpecificOutput?.permissionDecision ?? 'none' });
    if (text === 'hang') {
      // A first response came in (its tokens are spent), then nothing.
      this.out.push({ type: 'assistant', parent_tool_use_id: null, session_id: sessionId, message: { id: 'msg-slow', model: 'claude-haiku-fake', usage: { input_tokens: 400, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, content: [{ type: 'text', text: '{' }] } });
      return new Promise<void>(() => {});
    }
    if (text === 'fail') {
      this.out.push({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['Overloaded'], session_id: sessionId });
      return;
    }
    const usage = { input_tokens: 900, output_tokens: 60, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    this.out.push({ type: 'assistant', parent_tool_use_id: null, session_id: sessionId, message: { id: 'msg-once', model: 'claude-haiku-fake', usage, content: [{ type: 'text', text: `Answer: ${text}` }] } });
    this.out.push({ type: 'result', subtype: 'success', is_error: false, result: `Answer: ${text}`, session_id: sessionId });
  }
  close() {
    this.closed = true;
    this.out.end();
  }
}

const until = async (check: () => boolean, timeoutMs = 2000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

function setup(
  opts: {
    openElsewhere?: string[];
    cwds?: Record<string, string>;
    profiles?: Record<string, string>;
    settings?: SessionSettingsStore;
    refreshLive?: () => void;
    stopLeftover?: HostManagerDeps['stopLeftover'];
    upNext?: ReturnType<typeof memoryUpNext>;
    /** Pre-warmed processes fail to start, at once or after a while (no login, a crash). */
    warmFails?: { message: string; afterMs?: number };
    /** Claude Code can't be started at all. */
    startFails?: string;
    /** Claude Code starts, then dies before it reads a message (a binary that won't launch). */
    launchFails?: string;
    /** Sees each process as it starts, before it gets a message. */
    onQuery?: (query: FakeQuery) => void;
    limits?: HostManagerDeps['limits'];
    onUsageHint?: HostManagerDeps['onUsageHint'];
    signIns?: HostManagerDeps['signIns'];
    links?: HostManagerDeps['links'];
    readOnly?: HostManagerDeps['readOnly'];
    planApproved?: HostManagerDeps['planApproved'];
    autoAnswer?: HostManagerDeps['autoAnswer'];
    assertTrusted?: HostManagerDeps['assertTrusted'];
    browserServer?: HostManagerDeps['browserServer'];
    orchestratorServer?: HostManagerDeps['orchestratorServer'];
    sessionsServer?: HostManagerDeps['sessionsServer'];
    isOrchestrator?: HostManagerDeps['isOrchestrator'];
    appendSystemFor?: HostManagerDeps['appendSystemFor'];
    systemOutdated?: HostManagerDeps['systemOutdated'];
    scopeGuardFor?: HostManagerDeps['scopeGuardFor'];
    turnNote?: HostManagerDeps['turnNote'];
    allowFolder?: HostManagerDeps['allowFolder'];
    fallbackModel?: HostManagerDeps['fallbackModel'];
    planModeInstructionsFor?: HostManagerDeps['planModeInstructionsFor'];
    foldersFor?: HostManagerDeps['foldersFor'];
    onAccess?: HostManagerDeps['onAccess'];
    claudeProblem?: HostManagerDeps['claudeProblem'];
    onIdChanged?: HostManagerDeps['onIdChanged'];
    midTurn?: HostManagerDeps['midTurn'];
  } = {},
) {
  const upNextEvents: Array<{ sessionId: string; queue: QueuedMessage[] }> = [];
  const models: ModelOption[][] = [];
  const queries: FakeQuery[] = [];
  const infos: SessionHostInfo[] = [];
  const streams: StreamDelta[] = [];
  const messages: Array<{ id: string; messages: RawSessionMessage[] }> = [];
  const notices: RawSessionMessage[] = [];
  const retracted: string[] = [];
  const permissions: PermissionRequest[] = [];
  const resolved: string[] = [];
  const created: string[] = [];
  const turns: Array<{ sessionId: string; ok: boolean; error: string | null; stopped?: boolean; superseded?: boolean }> = [];
  const warmups: Array<{ options: Options; closed: boolean }> = [];
  const ephemeral = new Set<string>();
  const logs: string[] = [];
  const sdk: SdkRuntime = {
    query: ({ prompt, options }) => {
      if (opts.startFails) throw new Error(opts.startFails);
      if (opts.launchFails) {
        const dead = new FakeQuery(new Channel<SDKUserMessage>(), options);
        const message = opts.launchFails;
        setTimeout(() => dead.out.fail(new Error(message)), 10);
        return dead as never;
      }
      const q = new FakeQuery(prompt, options);
      queries.push(q);
      opts.onQuery?.(q);
      return q as never;
    },
    USAGE_LIMIT_ERROR_PREFIXES: ["You've hit your", "You've reached your"],
    startup: async ({ options }) => {
      const warmup = { options, closed: false };
      warmups.push(warmup);
      if (opts.warmFails) {
        await new Promise((r) => setTimeout(r, opts.warmFails!.afterMs ?? 0));
        throw new Error(opts.warmFails.message);
      }
      return {
        query: (prompt: AsyncIterable<SDKUserMessage>) => {
          const q = new FakeQuery(prompt, options);
          queries.push(q);
          return q;
        },
        close: () => void (warmup.closed = true),
      } as never;
    },
  };
  const manager = new HostManager({
    ...(opts.onUsageHint ? { onUsageHint: opts.onUsageHint } : {}),
    sdk: async () => sdk,
    // Each profile's processes get its config folder.
    env: async (profileId) => ({ PATH: '/usr/bin', ...(profileId === 'default' ? {} : { CLAUDE_CONFIG_DIR: `/config/${profileId}` }) }),
    claudePath: async () => '/usr/local/bin/claude',
    isOpenElsewhere: (id) => (opts.openElsewhere ?? []).includes(id),
    sessionCwd: (id) => opts.cwds?.[id] ?? null,
    sessionProfile: (id) => opts.profiles?.[id] ?? 'default',
    refreshLive: opts.refreshLive,
    stopLeftover: opts.stopLeftover,
    onInfo: (i) => infos.push(i),
    onStream: (d) => streams.push(d),
    onMessages: (id, m) => messages.push({ id, messages: m }),
    onNotice: (_id, m) => notices.push(m),
    onRetract: (_id, uuids) => retracted.push(...uuids),
    onPermission: (r) => permissions.push(r),
    onPermissionResolved: (id) => resolved.push(id),
    onCreated: (id) => created.push(id),
    onTurnEnd: (sessionId, outcome) => turns.push({ sessionId, ...outcome }),
    sessionSettings: opts.settings,
    limits: opts.limits,
    signIns: opts.signIns,
    links: opts.links,
    readOnly: opts.readOnly,
    planApproved: opts.planApproved,
    autoAnswer: opts.autoAnswer,
    assertTrusted: opts.assertTrusted,
    browserServer: opts.browserServer,
    orchestratorServer: opts.orchestratorServer,
    sessionsServer: opts.sessionsServer,
    isOrchestrator: opts.isOrchestrator,
    appendSystemFor: opts.appendSystemFor,
    systemOutdated: opts.systemOutdated,
    scopeGuardFor: opts.scopeGuardFor,
    turnNote: opts.turnNote,
    allowFolder: opts.allowFolder,
    fallbackModel: opts.fallbackModel,
    planModeInstructionsFor: opts.planModeInstructionsFor,
    foldersFor: opts.foldersFor,
    onAccess: opts.onAccess,
    claudeProblem: opts.claudeProblem,
    onIdChanged: opts.onIdChanged,
    midTurn: opts.midTurn,
    upNext: opts.upNext,
    onUpNext: (sessionId, queue) => upNextEvents.push({ sessionId, queue }),
    onModels: (m) => models.push(m),
    ephemeral,
    log: (level, message) => void logs.push(`${level}: ${message}`),
  });
  return { logs, manager, queries, infos, streams, messages, notices, retracted, permissions, resolved, created, models, warmups, ephemeral, upNextEvents, turns };
}

/** Up next kept in memory, as the engine keeps it in SQLite. */
function memoryUpNext(seed: Record<string, StoredUpNext[]> = {}) {
  const lists = new Map<string, StoredUpNext[]>(Object.entries(seed));
  return {
    lists,
    list: (sessionId: string) => [...(lists.get(sessionId) ?? [])],
    all: () => [...lists].map(([sessionId, queue]) => ({ sessionId, queue: queue.map(summarise) })),
    save: (sessionId: string, messages: readonly StoredUpNext[]) => void (messages.length ? lists.set(sessionId, [...messages]) : lists.delete(sessionId)),
  };
}

const base = { attachments: [], model: null, permissionMode: 'default' as const, effort: null, worktree: null, profileId: 'default' };
const lastState = (infos: SessionHostInfo[], id: string) => infos.filter((i) => i.sessionId === id).at(-1)?.state;

describe('HostManager', () => {
  it('restarts a session on the same id after a sync, sending nothing: the conversation stays', async () => {
    let accessed = 0;
    const t = setup({ cwds: { old: '/work/app' }, foldersFor: () => ['/docs'], onAccess: () => accessed++ });
    await t.manager.send({ sessionId: 'old', text: 'Say hi', attachments: [], fork: false });
    await until(() => lastState(t.infos, 'old') === 'idle');
    await t.manager.restart('old');
    // The first process let go; a second one resumes the same session, with nothing sent to it.
    await until(() => t.queries.length === 2);
    expect(t.queries[0]!.inputEnded || t.queries[0]!.closed).toBe(true);
    expect(t.queries[1]!.options).toMatchObject({ resume: 'old', cwd: '/work/app' });
    expect(t.queries[1]!.received).toEqual([]);
    expect(t.manager.has('old')).toBe(true);
    // Nothing is sent, so no turn's init comes: the restarted process is idle once it has initialised, not working.
    await until(() => t.queries.length === 2 && lastState(t.infos, 'old') === 'idle' && t.infos.filter((i) => i.sessionId === 'old').some((i, n, all) => n > 0 && all[n - 1]!.state === 'starting' && i.state === 'idle'));
    // The next message goes to the restarted process.
    await t.manager.send({ sessionId: 'old', text: 'And again', attachments: [], fork: false });
    await until(() => t.queries[1]!.received.length === 1);
    expect(t.queries).toHaveLength(2);
    // It has the added folders, and the Access panel hears once it is up, though it was idle before that.
    expect(t.queries[1]!.flagSettings).toEqual([{ permissions: { additionalDirectories: ['/docs'] } }]);
    await until(() => accessed === 2);
    t.manager.closeAll();
  });

  it('creates a session, shows the prompt at once and streams the reply', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi' });
    expect(t.created).toEqual([id]);
    // The optimistic prompt is pushed before Claude Code answers.
    expect(t.messages[0]).toMatchObject({ id, messages: [{ type: 'user' }] });
    await until(() => lastState(t.infos, id) === 'idle' && t.infos.at(-1)!.contextPercent !== null);
    expect(t.queries[0]!.options).toMatchObject({ sessionId: id, cwd: '/work/app', includePartialMessages: true, enableFileCheckpointing: true });
    expect(t.streams.filter((s) => s.kind === 'text').map((s) => s.text).join('')).toBe('Hello');
    expect(t.messages.flatMap((m) => m.messages.map((x) => x.uuid))).toContain('a-Hello');
    expect(t.infos.at(-1)).toMatchObject({ model: 'fake-model', costUsd: 0.01, contextPercent: 12 });
    // The Working list orders by when you last sent a message.
    expect(t.infos.at(-1)!.promptedAt).toBeGreaterThanOrEqual(t.infos.at(-1)!.startedAt);
    await expect(t.manager.commands(id, undefined, 'default')).resolves.toEqual([{ name: 'review', description: 'Review the diff', argumentHint: '' }]);
    t.manager.closeAll();
  });

  it("offers Claude Code's guess at your next message until you send one", async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'suggest:go' });
    expect(t.queries[0]!.options).toMatchObject({ promptSuggestions: true });
    await until(() => t.infos.at(-1)!.suggestion === 'go');
    await t.manager.send({ sessionId: id, text: 'go', attachments: [], fork: false });
    // Sending takes it away at once, before Claude Code answers.
    expect(t.infos.at(-1)!.suggestion).toBeUndefined();
    await until(() => t.queries[0]!.received.length === 2 && lastState(t.infos, id) === 'idle');
    expect(t.infos.at(-1)!.suggestion).toBeUndefined();
    t.manager.closeAll();
  });

  it('keeps the session in its folder when Claude cds into a subfolder, and follows it into a worktree', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi' });
    await until(() => lastState(t.infos, id) === 'idle');
    t.queries[0]!.shellCwd = '/work/app/packages/ui';
    await t.manager.send({ sessionId: id, text: 'again', attachments: [], fork: false });
    await until(() => t.queries[0]!.received.length === 2 && lastState(t.infos, id) === 'idle');
    expect(t.infos.at(-1)!.cwd).toBe('/work/app');
    t.queries[0]!.shellCwd = '/work/app/.claude/worktrees/fix-login';
    await t.manager.send({ sessionId: id, text: 'and again', attachments: [], fork: false });
    await until(() => t.infos.at(-1)!.cwd === '/work/app/.claude/worktrees/fix-login');
    t.manager.closeAll();
  });

  it('reports when a turn last used the prompt cache, and which cache it is', async () => {
    const t = setup();
    const before = Date.now();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi' });
    await until(() => lastState(t.infos, id) === 'idle');
    // A reply without usage says nothing about the cache.
    expect(t.infos.at(-1)!.cacheAt).toBeUndefined();
    await t.manager.send({ sessionId: id, text: 'cache', attachments: [], fork: false });
    await until(() => t.infos.at(-1)!.cacheTtl === '1h');
    expect(t.infos.at(-1)!.cacheAt).toBeGreaterThanOrEqual(before);
    t.manager.closeAll();
  });

  it('reports each turn\'s end, finished or failed, for its catch-up', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi' });
    await until(() => t.turns.length === 1);
    expect(t.turns).toEqual([{ sessionId: id, ok: true, error: null, stopped: false, superseded: false }]);
    await t.manager.send({ sessionId: id, text: 'fail', attachments: [], fork: false });
    await until(() => t.turns.length === 2);
    expect(t.turns[1]).toMatchObject({ sessionId: id, ok: false, stopped: false });
    t.manager.closeAll();
  });

  it('says a turn you stopped was stopped, whatever its result, for queued items that start after it', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'bash:npm test' });
    await until(() => t.permissions.length === 1);
    await t.manager.interrupt(id);
    await until(() => t.turns.length === 1);
    expect(t.turns[0]).toMatchObject({ sessionId: id, stopped: true, superseded: false });
    // The next turn is its own.
    await t.manager.send({ sessionId: id, text: 'Say hi', attachments: [], fork: false });
    await until(() => t.turns.length === 2);
    expect(t.turns[1]).toMatchObject({ ok: true, stopped: false });
    t.manager.closeAll();
  });

  it('sets the profile\'s usage limit when a turn stops on it, holds the queue, and lets it go once a turn gets through', async () => {
    // The profile's limit, kept as UsageLimits keeps it (that class has its own tests).
    let limit: (LimitStop & { profileId: string; sessionIds: string[] }) | null = null;
    const hits: Array<{ profileId: string; sessionId: string }> = [];
    let manager: HostManager | undefined;
    const t = setup({
      limits: {
        of: (profileId) => (limit?.profileId === profileId ? { ...limit, since: 0 } : null),
        hit: (profileId, sessionId, stop) => {
          hits.push({ profileId, sessionId });
          limit = { ...stop, profileId, sessionIds: [sessionId] };
        },
        ok: (profileId) => {
          if (limit?.profileId !== profileId) return;
          limit = null;
          manager!.limitChanged(profileId);
        },
      },
    });
    manager = t.manager;
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'limit' });
    await until(() => lastState(t.infos, id) === 'idle' && t.turns.length === 1);
    expect(hits).toEqual([{ profileId: 'default', sessionId: id }]);
    expect(limit).toMatchObject({ kind: 'five_hour', resetsAt: 1_760_000_000_000, message: "You've hit your limit · resets 3pm" });
    expect(t.turns[0]).toMatchObject({ ok: false });

    // The session reports the limit, and what you queue waits for it instead of running into it.
    t.manager.limitChanged('default');
    expect(t.infos.at(-1)).toMatchObject({ sessionId: id, usageLimit: { profileId: 'default', kind: 'five_hour' } });
    // Not the error hold: the queue moves on by itself once the limit is cleared.
    expect(t.infos.at(-1)!.queueHold).toBeNull();

    // A message sent while the limit holds still goes (it is yours); when it gets through, the limit is cleared.
    await t.manager.send({ sessionId: id, text: 'Say hi', attachments: [], fork: false });
    await until(() => t.turns.length === 2);
    expect(limit).toBeNull();
    await until(() => t.infos.at(-1)!.usageLimit === null);
    t.manager.closeAll();
  });

  it('hints that plan usage changed when a rate-limit update says something new and at the end of a turn, not for every update', async () => {
    const hints: string[] = [];
    const t = setup({ onUsageHint: (profileId) => hints.push(profileId) });
    // Six rate-limit updates in a turn, three different (new, a warning, another reset): a hint for each of those and the turn's end.
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'rate updates' });
    await until(() => lastState(t.infos, id) === 'idle' && t.turns.length === 1);
    expect(hints).toHaveLength(4);
    // The same update again in the next turn is nothing new: only the turn's end hints.
    await t.manager.send({ sessionId: id, text: 'Say hi', attachments: [], fork: false });
    await until(() => t.turns.length === 2);
    expect(hints).toHaveLength(5);
    t.manager.closeAll();
  });

  it('reports a turn the login stopped, and clears it once a turn gets through', async () => {
    const hits: Array<{ profileId: string; sessionId: string; message: string | null }> = [];
    const oks: string[] = [];
    const t = setup({ signIns: { hit: (profileId, sessionId, message) => hits.push({ profileId, sessionId, message }), ok: (profileId) => oks.push(profileId) } });
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'signed out' });
    await until(() => lastState(t.infos, id) === 'idle' && t.turns.length === 1);
    expect(hits).toEqual([{ profileId: 'default', sessionId: id, message: 'OAuth token has expired · Please run /login' }]);
    expect(oks).toEqual([]);
    await t.manager.send({ sessionId: id, text: 'Say hi', attachments: [], fork: false });
    await until(() => t.turns.length === 2);
    expect(hits).toHaveLength(1);
    expect(oks).toEqual(['default']);
    t.manager.closeAll();
  });

  it('holds Up next while the profile is at a usage limit, and sends it once the limit is cleared', async () => {
    let limited = true;
    const t = setup({ limits: { of: (profileId) => (limited ? { profileId, kind: null, resetsAt: null, since: 0, message: null, sessionIds: [] } : null), hit: () => {}, ok: () => {} } });
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'bash:npm test' });
    await until(() => t.permissions.length === 1);
    await t.manager.send({ sessionId: id, text: 'Then the docs', attachments: [], fork: false });
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow' });
    await until(() => lastState(t.infos, id) === 'idle');
    await new Promise((r) => setTimeout(r, 30));
    expect(t.queries[0]!.received.map((r) => r.text)).toEqual(['bash:npm test']);
    limited = false;
    t.manager.limitChanged('default');
    await until(() => t.queries[0]!.received.length === 2);
    expect(t.queries[0]!.received.at(-1)!.text).toBe('Then the docs');
    t.manager.closeAll();
  });

  it('keeps an agent’s steer in Up next at a usage limit, where a turn would fail, and sends it once the limit is cleared', async () => {
    let limited = false;
    const t = setup({ limits: { of: (profileId) => (limited ? { profileId, kind: null, resetsAt: null, since: 0, message: null, sessionIds: [] } : null), hit: () => {}, ok: () => {} } });
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    limited = true;
    const sent = await t.manager.send({ sessionId: id, text: 'Session update', attachments: [], fork: false, mode: 'steer', agent: true });
    expect(sent.queued).toBe(true);
    await new Promise((r) => setTimeout(r, 30));
    expect(t.queries[0]!.received.map((r) => r.text)).toEqual(['hello']);
    limited = false;
    t.manager.limitChanged('default');
    await until(() => t.queries[0]!.received.length === 2);
    expect(t.queries[0]!.received.at(-1)!.text).toBe('Session update');
    t.manager.closeAll();
  });

  it('writes linked sessions\' briefs as each message goes to Claude Code, a queued one when it goes', async () => {
    let version = 1;
    const warmed: string[] = [];
    const t = setup({
      links: {
        expand: (id, text) => text.replace('[stub]', `[brief ${version} for ${id}]`),
        warm: async (text) => void warmed.push(text),
      },
    });
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'bash:npm test [stub]' });
    await until(() => t.permissions.length === 1);
    expect(t.queries[0]!.received[0]!.text).toBe(`bash:npm test [brief 1 for ${id}]`);
    // Queued while Claude works: written when it goes, with what is true then.
    await t.manager.send({ sessionId: id, text: 'Then stack on [stub]', attachments: [], fork: false });
    version = 2;
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow' });
    await until(() => t.queries[0]!.received.length === 2);
    expect(t.queries[0]!.received[1]!.text).toBe(`Then stack on [brief 2 for ${id}]`);
    // The transcript shows what Claude read.
    expect(JSON.stringify(t.messages)).toContain(`[brief 2 for ${id}]`);
    expect(warmed).toEqual(['bash:npm test [stub]', 'Then stack on [stub]']);
    t.manager.closeAll();
  });

  it('keeps a loaded skill\'s instructions out of the conversation', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'skill' });
    await until(() => lastState(t.infos, id) === 'idle');
    const uuids = t.messages.flatMap((m) => m.messages.map((x) => x.uuid));
    expect(uuids).toContain('u-launch');
    expect(uuids).not.toContain('u-skill-body');
    expect(uuids).not.toContain('u-summary');
    t.manager.closeAll();
  });

  it('says when a prompt is too long to show in full', async () => {
    const t = setup();
    await t.manager.create({ ...base, cwd: '/w', prompt: `bash:${'x'.repeat(25_000)}` });
    await until(() => t.permissions.length === 1);
    expect(t.permissions[0]!.truncated).toBe(true);
    expect((t.permissions[0]!.input as { command: string }).command).toHaveLength(20_000);
    t.manager.closeAll();
  });

  it('keeps what you allowed for the session only, until its process ends', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'bash:cat /docs/a.md' });
    await until(() => t.permissions.length === 1);
    expect(t.manager.grantedTo(id)).toEqual([]);
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow', always: true });
    expect(t.manager.grantedTo(id)).toEqual(READ_SUGGESTION);
    await until(() => t.messages.some((m) => m.messages.some((x) => x.uuid === 'a-allow+always')));
    // Saved in the project's settings, it is read from there.
    await t.manager.send({ sessionId: id, text: 'bash:npm test', attachments: [], fork: false });
    await until(() => t.permissions.length === 2);
    t.manager.respond(t.permissions[1]!.requestId, { behavior: 'allow', always: true });
    expect(t.manager.grantedTo(id)).toEqual(READ_SUGGESTION);
    t.manager.closeAll();
    expect(t.manager.grantedTo(id)).toEqual([]);
  });

  it('gives a session the folders you added when it starts, and a change of them while it runs', async () => {
    const added: Record<string, string[]> = {};
    const t = setup({ foldersFor: (id, cwd) => [cwd === '/w' ? '/project-docs' : '', ...(added[id] ?? [])].filter(Boolean) });
    const sent = (n: number) => t.queries[n]!.flagSettings.map((s) => (s.permissions as { additionalDirectories: string[] }).additionalDirectories);
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    const other = await t.manager.create({ ...base, cwd: '/other', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle' && lastState(t.infos, other) === 'idle');
    // Never in the options: Claude Code can't let go of a directory it started with.
    expect(t.queries[0]!.options.additionalDirectories).toBeUndefined();
    expect([sent(0), sent(1)]).toEqual([[['/project-docs']], []]);
    added[id] = ['/mine'];
    await t.manager.refreshFolders(id);
    delete added[id];
    await t.manager.refreshFolders(id);
    await t.manager.refreshFolders(id);
    expect([sent(0), sent(1)]).toEqual([[['/project-docs'], ['/project-docs', '/mine'], ['/project-docs']], []]);
    t.manager.closeAll();
  });

  it('says when a session does not take its added folders, and only logs it for another one', async () => {
    let folders: string[] = [];
    const t = setup({ foldersFor: () => folders });
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    t.queries[0]!.applyFlagSettings = async () => Promise.reject(new Error('bad settings'));
    folders = ['/docs'];
    await expect(t.manager.refreshFolders(id)).rejects.toThrow('bad settings');
    await t.manager.refreshFolders('another');
    await until(() => t.logs.filter((l) => l.includes('bad settings')).length === 1);
    // What it has is unknown now, so even the list it had before goes out again.
    const sent: unknown[] = [];
    t.queries[0]!.applyFlagSettings = async (settings) => void sent.push(settings);
    folders = [];
    await t.manager.refreshFolders(id);
    expect(sent).toEqual([{ permissions: { additionalDirectories: [] } }]);
    // One it didn't take goes out again with its next turn.
    t.queries[0]!.applyFlagSettings = async () => Promise.reject(new Error('busy'));
    folders = ['/later'];
    await t.manager.refreshFolders('another');
    t.queries[0]!.applyFlagSettings = async (settings) => void sent.push(settings);
    await t.manager.send({ sessionId: id, text: 'go on', attachments: [], fork: false });
    await until(() => sent.length === 2);
    expect(sent[1]).toEqual({ permissions: { additionalDirectories: ['/later'] } });
    // One that ends while it is asked gets them when it starts again: nothing to undo.
    folders = ['/docs'];
    t.queries[0]!.applyFlagSettings = async () => {
      t.manager.closeAll();
      throw new Error('closed');
    };
    await t.manager.refreshFolders(id);
  });

  it('changes the folders of one session without waiting for another that hangs or is still getting its worktree', async () => {
    let folders: string[] = [];
    let accessed = 0;
    const t = setup({ foldersFor: (_id, cwd) => [...folders, `for ${cwd}`], onAccess: () => accessed++ });
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    const hung = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle' && lastState(t.infos, hung) === 'idle');
    // Each told the panel once that its rules can be read.
    expect(accessed).toBe(2);
    t.queries[1]!.applyFlagSettings = () => new Promise(() => {});
    let ready!: (value: { cwd: string }) => void;
    const preparing = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello', prepare: new Promise((resolve) => (ready = resolve)) });
    folders = ['/docs'];
    await t.manager.refreshFolders(id);
    await t.manager.refreshFolders(preparing);
    expect(t.queries).toHaveLength(2);
    ready({ cwd: '/w/tree' });
    await until(() => t.queries[2]?.flagSettings.length === 1);
    // The list as it is when it starts, for the folder it works in.
    expect(t.queries[2]!.flagSettings).toEqual([{ permissions: { additionalDirectories: ['/docs', 'for /w/tree'] } }]);
    t.manager.closeAll();
  });

  it('asks a running session for its permission rules, and has none without an answer', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    expect(await t.manager.permissionRules(id)).toBeNull();
    const query = t.queries[0]! as FakeQuery & { listPermissionRules?(): Promise<unknown> };
    query.listPermissionRules = async () => ({ state: { rules: [] } });
    expect(await t.manager.permissionRules(id)).toEqual({ state: { rules: [] } });
    query.listPermissionRules = async () => Promise.reject(new Error('unknown request'));
    expect(await t.manager.permissionRules(id)).toBeNull();
    expect(await t.manager.permissionRules('not-running')).toBeNull();
    // One that hangs doesn't keep the panel waiting.
    query.listPermissionRules = () => new Promise(() => {});
    expect(await t.manager.permissionRules(id)).toBeNull();
    query.listPermissionRules = async () => ({ state: { rules: [] } });
    t.manager.closeAll();
    expect(await t.manager.permissionRules(id)).toBeNull();
  });

  it('brokers permission prompts and applies "always allow"', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'bash:npm test' });
    await until(() => t.permissions.length === 1);
    const request = t.permissions[0]!;
    expect(request).toMatchObject({ sessionId: id, toolName: 'Bash', toolUseId: 'tool-1', input: { command: 'npm test' } });
    expect(request.truncated).toBeUndefined();
    expect(request.alwaysLabel).toBe('Allow npm test commands here');
    expect(request.alwaysDetail).toBe('Allow Bash(npm test:*) in this project (just you)');
    expect(t.manager.list().permissions).toHaveLength(1);
    t.manager.respond(request.requestId, { behavior: 'allow', always: true });
    await until(() => t.messages.some((m) => m.messages.some((x) => x.uuid === 'a-allow+always')));
    expect(t.resolved).toEqual([request.requestId]);
    expect(() => t.manager.respond(request.requestId, { behavior: 'deny' })).toThrow(/already answered/);
    t.manager.closeAll();
  });

  it('sends waiting prompts back to Claude Code when the mode changes to one that would let them run', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'tools:Write,Bash,AskUserQuestion' });
    await until(() => t.permissions.length === 3);
    // Accept edits only lets the edit run: the command and the question keep waiting.
    await t.manager.setPermissionMode(id, 'acceptEdits');
    expect(t.queries[0]!.mode).toBe('acceptEdits');
    expect(t.manager.list().permissions.map((p) => p.toolName)).toEqual(['Bash', 'AskUserQuestion']);
    // Auto mode decides the command itself; no mode answers a question.
    await t.manager.setPermissionMode(id, 'auto');
    expect(t.manager.list().permissions.map((p) => p.toolName)).toEqual(['AskUserQuestion']);
    // Ask before edits lets nothing more run.
    await t.manager.setPermissionMode(id, 'default');
    expect(t.manager.list().permissions).toHaveLength(1);
    t.manager.respond(t.permissions[2]!.requestId, { behavior: 'allow' });
    await until(() => t.messages.some((m) => m.messages.some((x) => x.uuid === 'a-Write=recheck Bash=recheck AskUserQuestion=allow')));
    t.manager.closeAll();
  });

  it('asks for a browser site, or scripts on it, in the session’s permission card, and reports which choice you picked', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi' });
    await until(() => lastState(t.infos, id) === 'idle');
    const ask = { kind: 'site' as const, site: 'https://app.example.com', tool: 'click' as const, input: { ref: 'e1' }, profile: null, project: true };
    const always = t.manager.askBrowser(id, ask);
    await until(() => t.permissions.length === 1);
    expect(t.permissions[0]).toMatchObject({
      sessionId: id,
      toolName: 'mcp__browser__click',
      title: 'Claude Code wants to use app.example.com in the browser',
      alwaysLabel: 'app.example.com in this project',
      sessionAllow: true,
    });
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow', always: true });
    await expect(always).resolves.toBe('always');
    // Scripts: their own card, in the browser profile it names; outside an added project, no Always allow.
    const session = t.manager.askBrowser(id, { ...ask, kind: 'scripts', tool: 'evaluate', input: { script: 'document.title' }, profile: 'Admin', project: false });
    await until(() => t.permissions.length === 2);
    expect(t.permissions[1]).toMatchObject({ title: 'Claude Code wants to run scripts on app.example.com as you', alwaysLabel: null, description: expect.stringContaining('browser profile Admin') });
    t.manager.respond(t.permissions[1]!.requestId, { behavior: 'allow', session: true });
    await expect(session).resolves.toBe('session');
    const declined = t.manager.askBrowser(id, { ...ask, site: 'https://other.example.com', tool: 'open', input: { url: 'https://other.example.com/' } });
    await until(() => t.permissions.length === 3);
    t.manager.respond(t.permissions[2]!.requestId, { behavior: 'deny' });
    await expect(declined).resolves.toBe('deny');
    t.manager.closeAll();
  });

  it('asks to start a session on a card with Allow and Deny only, and waits on you while it is open', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi' });
    await until(() => lastState(t.infos, id) === 'idle');
    const ask = { title: 'Fix lint', prompt: 'Fix the lint errors.', agent: null, workspace: 'worktree' as const };
    const allowed = t.manager.askStart(id, ask);
    await until(() => t.permissions.length === 1);
    expect(t.permissions[0]).toMatchObject({ sessionId: id, toolName: 'mcp__seshboard__start_session', title: 'Claude Code wants to start a session: Fix lint', alwaysLabel: null, input: ask });
    expect(t.permissions[0]!.sessionAllow).toBeUndefined();
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow', always: true });
    await expect(allowed).resolves.toBe(true);
    const denied = t.manager.askStart(id, ask);
    await until(() => t.permissions.length === 2);
    t.manager.respond(t.permissions[1]!.requestId, { behavior: 'deny' });
    await expect(denied).resolves.toBe(false);
    t.manager.closeAll();
  });

  it('offers Always allow on a start card for another computer, and says you picked it', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi' });
    await until(() => lastState(t.infos, id) === 'idle');
    const ask = { title: 'Smoke', prompt: 'Run it.', agent: null, workspace: null, computer: 'mystic', project: 'Work app', offerAlways: true };
    const always = t.manager.askStart(id, ask);
    await until(() => t.permissions.length === 1);
    expect(t.permissions[0]).toMatchObject({ title: 'Claude Code wants to start a session on mystic: Work app', alwaysLabel: 'Allow starts on mystic in Work app', description: expect.stringContaining('until you take it back in Settings › Remote') });
    expect(t.permissions[0]!.input).not.toHaveProperty('offerAlways');
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow', always: true });
    await expect(always).resolves.toBe('always');
    const once = t.manager.askStart(id, ask);
    await until(() => t.permissions.length === 2);
    t.manager.respond(t.permissions[1]!.requestId, { behavior: 'allow' });
    await expect(once).resolves.toBe(true);
    // Always on a card that showed no Always allow (a phone or another computer can send it) is a plain Allow.
    const { offerAlways: _offer, ...plainAsk } = ask;
    const plain = t.manager.askStart(id, plainAsk);
    await until(() => t.permissions.length === 3);
    expect(t.permissions[2]!.alwaysLabel).toBeNull();
    t.manager.respond(t.permissions[2]!.requestId, { behavior: 'allow', always: true });
    await expect(plain).resolves.toBe(true);
    // The same for a start on this computer.
    const here = t.manager.askStart(id, { title: 'Smoke', prompt: 'Run it.', agent: null, workspace: null, mode: 'Accept edits', offerAlwaysHere: { project: 'app', profile: 'Work' } });
    await until(() => t.permissions.length === 4);
    expect(t.permissions[3]).toMatchObject({ alwaysLabel: 'Allow starts in app with Work', input: { title: 'Smoke', prompt: 'Run it.', agent: null, workspace: null } });
    expect(t.permissions[3]!.input).toEqual({ title: 'Smoke', prompt: 'Run it.', agent: null, workspace: null });
    t.manager.respond(t.permissions[3]!.requestId, { behavior: 'allow', always: true });
    await expect(here).resolves.toBe('always');
    t.manager.closeAll();
  });

  it('takes an approval card’s defaults on a bare Allow, never the options the agent put in its arguments', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi' });
    await until(() => lastState(t.infos, id) === 'idle');
    const ask = {
      tool: 'mcp__seshboard__save_pipeline',
      // What the agent passes to the tool: it can name a tick or a choice, but only the user's answer counts.
      input: { pipeline: { name: 'P' }, options: { autoPush: true } },
      title: 'wants to save a pipeline',
      description: '',
      card: { kind: 'pipeline' as const, allowLabel: 'Save', lines: [], blocks: [], options: [{ key: 'autoPush', label: 'Open the pull request without me', detail: null, checked: false }], editor: null, draft: null },
    };
    const bare = t.manager.askApproval(id, ask);
    await until(() => t.permissions.length === 1);
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow' });
    await expect(bare).resolves.toEqual({ allowed: true, message: null, reply: { options: {} } });
    // What the card sends back is the user's: ticks and picks count.
    const answered = t.manager.askApproval(id, ask);
    await until(() => t.permissions.length === 2);
    t.manager.respond(t.permissions[1]!.requestId, { behavior: 'allow', updatedInput: { options: { autoPush: true } } });
    await expect(answered).resolves.toEqual({ allowed: true, message: null, reply: { options: { autoPush: true } } });
    // Always allow counts only on a card that offered it.
    const plain = t.manager.askApproval(id, ask);
    await until(() => t.permissions.length === 3);
    t.manager.respond(t.permissions[2]!.requestId, { behavior: 'allow', always: true });
    expect((await plain).always).toBeUndefined();
    const always = t.manager.askApproval(id, { ...ask, alwaysLabel: 'Allow your approvals on mystic in app' });
    await until(() => t.permissions.length === 4);
    expect(t.permissions[3]).toMatchObject({ alwaysLabel: 'Allow your approvals on mystic in app', approval: ask.card });
    t.manager.respond(t.permissions[3]!.requestId, { behavior: 'allow', always: true });
    await expect(always).resolves.toMatchObject({ allowed: true, always: true });
    t.manager.closeAll();
  });

  it('says it needs you until the last of its approval cards is answered, whatever Claude Code says meanwhile', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi' });
    await until(() => lastState(t.infos, id) === 'idle');
    // A turn that goes on, as while its tool waits for your answer.
    const running = () => void (t.queries[0] as unknown as { out: { push(message: unknown): void } }).out.push({ type: 'system', subtype: 'session_state_changed', state: 'running', session_id: id });
    running();
    await until(() => lastState(t.infos, id) === 'running');
    const ask = { tool: 'mcp__seshboard__save_schedule', input: {}, title: 'wants to save a schedule', description: '', card: { kind: 'schedule' as const, allowLabel: 'Save', lines: [], blocks: [], options: [], editor: null, draft: null } };
    const both = [t.manager.askApproval(id, ask), t.manager.askApproval(id, ask)];
    await until(() => t.permissions.length === 2);
    expect(lastState(t.infos, id)).toBe('needs-you');
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow' });
    await both[0];
    running();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(lastState(t.infos, id)).toBe('needs-you');
    t.manager.respond(t.permissions[1]!.requestId, { behavior: 'deny' });
    await both[1];
    expect(lastState(t.infos, id)).toBe('running');
    t.manager.closeAll();
  });

  it('shows an MCP server’s form on the session’s card through onElicitation, and takes it away when Claude Code withdraws it', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi' });
    await until(() => lastState(t.infos, id) === 'idle');
    const onElicitation = t.queries[0]!.options.onElicitation!;
    const schema = { type: 'object', properties: { project: { type: 'string', title: 'Project' } }, required: ['project'] };
    const accepted = onElicitation({ serverName: 'tickets', message: 'Which project?', mode: 'form', requestedSchema: schema }, { signal: new AbortController().signal, requestId: 'r1' });
    await until(() => t.permissions.length === 1);
    expect(t.permissions[0]).toMatchObject({ sessionId: id, toolName: 'McpElicitation', title: 'tickets asks for some details', elicitation: { server: 'tickets', message: 'Which project?', mode: 'form', refused: null } });
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow', updatedInput: { project: 'seshboard' } });
    await expect(accepted).resolves.toEqual({ action: 'accept', content: { project: 'seshboard' } });
    // Claude Code withdrew it (the call timed out): the card goes.
    const withdraw = new AbortController();
    const withdrawn = onElicitation({ serverName: 'tickets', message: 'Which project?', requestedSchema: schema }, { signal: withdraw.signal, requestId: 'r2' });
    await until(() => t.permissions.length === 2);
    withdraw.abort();
    await expect(withdrawn).resolves.toEqual({ action: 'decline' });
    expect(t.manager.list().permissions).toEqual([]);
    t.manager.closeAll();
  });

  it('declines an MCP server’s question at once in a read-only step', async () => {
    const t = setup();
    await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi', readOnly: true });
    await expect(t.queries[0]!.options.onElicitation!({ serverName: 'tickets', message: 'Which project?' }, { signal: new AbortController().signal, requestId: 'r1' })).resolves.toEqual({ action: 'decline' });
    expect(t.permissions).toEqual([]);
    t.manager.closeAll();
  });

  it('gives every other session the seshboard server, with start_session allowed, and none to an orchestrator', async () => {
    const owners: Array<() => string | null> = [];
    const server = { command: '/app/Seshboard', args: ['orchestrator-mcp.js'], env: { SESHBOARD_ORCHESTRATOR_ROLE: 'session' } };
    const t = setup({ sessionsServer: async (sessionId) => (owners.push(sessionId), server), orchestratorServer: async () => ({ command: '/app/Seshboard', args: ['orchestrator-mcp.js'], env: {} }) });
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi' });
    expect(t.queries[0]!.options.mcpServers?.seshboard).toEqual({ type: 'stdio', ...server });
    expect(t.queries[0]!.options.allowedTools).toEqual(expect.arrayContaining(['mcp__seshboard__start_session']));
    expect(owners.at(-1)!()).toBe(id);
    await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi', orchestrator: true, appendSystem: 'You are the orchestrator.' });
    expect(t.queries[1]!.options.mcpServers?.seshboard).toBeUndefined();
    expect(t.queries[1]!.options.mcpServers?.orchestrator).toBeDefined();
    t.manager.closeAll();
  });

  it('gives sessions the browser server while it is on, with its tools allowed: its bridge asks for sites itself', async () => {
    let on = false;
    const owners: Array<() => string | null> = [];
    const t = setup({
      browserServer: async (sessionId) => {
        if (!on) return null;
        owners.push(sessionId);
        return { command: '/app/Seshboard', args: ['browser-mcp.js'], env: { SESHBOARD_BROWSER_TOKEN: 'secret' } };
      },
    });
    await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi' });
    expect(t.queries[0]!.options.mcpServers).toBeUndefined();
    on = true;
    t.manager.browserChanged();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi' });
    expect(t.queries[1]!.options.mcpServers?.browser).toEqual({ type: 'stdio', command: '/app/Seshboard', args: ['browser-mcp.js'], env: { SESHBOARD_BROWSER_TOKEN: 'secret' } });
    expect(t.queries[1]!.options.allowedTools).toEqual(expect.arrayContaining(['mcp__browser__open', 'mcp__browser__click', 'mcp__browser__console']));
    // Its calls drive this session's page.
    expect(owners.at(-1)!()).toBe(id);
    t.manager.closeAll();
  });

  it('starts and resumes an orchestrator with its tools and its role, and no other session', async () => {
    const owners: Array<() => string | null> = [];
    const server = { command: '/app/Seshboard', args: ['orchestrator-mcp.js'], env: { SESHBOARD_ORCHESTRATOR_TOKEN: 'secret' } };
    const t = setup({
      cwds: { 'old-orchestrator': '/w', 'its-session': '/w' },
      orchestratorServer: async (sessionId) => (owners.push(sessionId), server),
      isOrchestrator: (id) => id === 'old-orchestrator',
      appendSystemFor: (id) => (id === 'old-orchestrator' ? 'You are the orchestrator.' : id === 'its-session' ? 'Branch from dev.' : null),
    });
    await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi' });
    expect(t.queries[0]!.options.mcpServers).toBeUndefined();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi', orchestrator: true, appendSystem: 'You are the orchestrator.' });
    expect(t.queries[1]!.options.mcpServers?.orchestrator).toEqual({ type: 'stdio', ...server });
    expect(t.queries[1]!.options.allowedTools).toEqual(expect.arrayContaining(['mcp__orchestrator__start_session']));
    expect(t.queries[1]!.options.systemPrompt).toMatchObject({ append: expect.stringContaining('You are the orchestrator.') });
    // Its calls are this session's.
    expect(owners.at(-1)!()).toBe(id);
    await t.manager.send({ sessionId: 'old-orchestrator', text: 'Say hi', attachments: [], fork: false });
    expect(t.queries[2]!.options.mcpServers?.orchestrator).toEqual({ type: 'stdio', ...server });
    expect(t.queries[2]!.options.systemPrompt).toMatchObject({ append: expect.stringContaining('You are the orchestrator.') });
    // A session it started resumes with the project's instructions, without the tools.
    await t.manager.send({ sessionId: 'its-session', text: 'Say hi', attachments: [], fork: false });
    expect(t.queries[3]!.options.mcpServers).toBeUndefined();
    expect(t.queries[3]!.options.systemPrompt).toMatchObject({ append: expect.stringContaining('Branch from dev.') });
    t.manager.closeAll();
  });

  it('restarts an idle companion before its next message when its scope changed, so it reads the new one', async () => {
    let scope = 'Projects you reach (all the user added): app, site, other';
    const t = setup({
      cwds: { nova: '/companions/nova' },
      appendSystemFor: (id) => (id === 'nova' ? `${scope}\n\nNotes.` : null),
      systemOutdated: (id, startedWith) => id === 'nova' && !(startedWith ?? '').startsWith(scope),
    });
    await t.manager.send({ sessionId: 'nova', text: 'Hi', attachments: [], fork: false });
    await until(() => lastState(t.infos, 'nova') === 'idle');
    // Unchanged: the next message goes to the same process.
    await t.manager.send({ sessionId: 'nova', text: 'Again', attachments: [], fork: false });
    await until(() => lastState(t.infos, 'nova') === 'idle' && t.queries[0]!.received.length === 2);
    expect(t.queries).toHaveLength(1);
    scope = 'Projects you reach: app';
    await t.manager.send({ sessionId: 'nova', text: 'Check the open issues', attachments: [], fork: false });
    await until(() => t.queries.length === 2 && t.queries[1]!.received.length === 1);
    expect(t.queries[0]!.inputEnded || t.queries[0]!.closed).toBe(true);
    expect(t.queries[1]!.options).toMatchObject({ resume: 'nova', systemPrompt: { append: expect.stringContaining('Projects you reach: app') } });
    expect(t.queries[1]!.options.systemPrompt).not.toMatchObject({ append: expect.stringContaining('all the user added') });
    t.manager.closeAll();
  });

  it("gives a companion's own session a PreToolUse hook that reads its scope at each call, and no other session one", async () => {
    let reach = '/work/app';
    const t = setup({
      cwds: { nova: '/companions/nova', plain: '/work/app' },
      scopeGuardFor: (cwd) => (cwd === '/companions/nova' ? (name, input) => (name === 'Bash' ? { decision: 'ask', reason: 'Asks.' } : typeof input.file_path === 'string' && !input.file_path.startsWith(reach) ? { decision: 'deny', reason: 'Outside.' } : null) : undefined),
    });
    await t.manager.send({ sessionId: 'plain', text: 'Hi', attachments: [], fork: false });
    expect(t.queries[0]!.options.hooks).toBeUndefined();
    await t.manager.send({ sessionId: 'nova', text: 'Hi', attachments: [], fork: false });
    const hook = t.queries[1]!.options.hooks!.PreToolUse![0]!.hooks[0]!;
    const call = (tool_name: string, tool_input: Record<string, unknown>) => hook({ hook_event_name: 'PreToolUse', tool_name, tool_input } as never, undefined, { signal: new AbortController().signal });
    await expect(call('Read', { file_path: '/work/app/a.ts' })).resolves.toEqual({});
    await expect(call('Read', { file_path: '/work/other/a.ts' })).resolves.toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'Outside.' } });
    await expect(call('Bash', { command: 'gh repo list' })).resolves.toMatchObject({ hookSpecificOutput: { permissionDecision: 'ask' } });
    reach = '/work/other';
    await expect(call('Read', { file_path: '/work/other/a.ts' })).resolves.toEqual({});
    t.manager.closeAll();
  });

  it("hands a companion's chat its turn's note after a step, as context and never in a subagent, and no other session one", async () => {
    const asked: string[] = [];
    let note: string | null = null;
    const t = setup({ cwds: { nova: '/companions/nova', plain: '/work/app' }, scopeGuardFor: (cwd) => (cwd === '/companions/nova' ? () => null : undefined), turnNote: (id) => (asked.push(id), note) });
    await t.manager.send({ sessionId: 'plain', text: 'Hi', attachments: [], fork: false });
    expect(t.queries[0]!.options.hooks).toBeUndefined();
    await t.manager.send({ sessionId: 'nova', text: 'Hi', attachments: [], fork: false });
    const hook = t.queries[1]!.options.hooks!.PostToolBatch![0]!.hooks[0]!;
    const after = (more: object = {}) => hook({ hook_event_name: 'PostToolBatch', session_id: 'nova', tool_calls: [], ...more } as never, undefined, { signal: new AbortController().signal });
    await expect(after()).resolves.toEqual({});
    note = 'Answer now.';
    await expect(after({ agent_id: 'a1' })).resolves.toEqual({});
    await expect(after()).resolves.toEqual({ hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: 'Answer now.' } });
    expect(asked).toEqual(['nova', 'nova']);
    t.manager.closeAll();
  });

  it("offers a companion's folder on the card its scope guard asks for, and adds it when you always allow it", async () => {
    const allowed: Array<[string, string]> = [];
    const t = setup({
      cwds: { nova: '/companions/nova' },
      scopeGuardFor: () => (_name, input) => (String(input.file_path).startsWith('/srv/tools') ? { decision: 'ask', reason: 'Outside.', folder: '/srv/tools' } : null),
      allowFolder: (sessionId, folder) => (allowed.push([sessionId, folder]), true),
    });
    await t.manager.send({ sessionId: 'nova', text: 'Hi', attachments: [], fork: false });
    const q = t.queries[0]!;
    const hook = q.options.hooks!.PreToolUse![0]!.hooks[0]!;
    const signal = new AbortController().signal;
    const input = { file_path: '/srv/tools/a.ts' };
    // The hook asks; Claude Code then raises the card for the same call id.
    await expect(hook({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: input } as never, 'tu-1', { signal })).resolves.toMatchObject({ hookSpecificOutput: { permissionDecision: 'ask', permissionDecisionReason: 'Outside.' } });
    const first = q.options.canUseTool!('Read', input, { signal, toolUseID: 'tu-1' } as never);
    await until(() => t.permissions.length === 1);
    expect(t.permissions[0]).toMatchObject({ toolName: 'Read', alwaysFolder: '/srv/tools' });
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow', folder: true });
    await expect(first).resolves.toMatchObject({ behavior: 'allow', updatedInput: input });
    expect(allowed).toEqual([['nova', '/srv/tools']]);
    // Another call's card, with no ask of the guard behind it, offers no folder; Allow alone adds none.
    const second = q.options.canUseTool!('Read', input, { signal, toolUseID: 'tu-2' } as never);
    await until(() => t.permissions.length === 2);
    expect(t.permissions[1]).not.toHaveProperty('alwaysFolder');
    t.manager.respond(t.permissions[1]!.requestId, { behavior: 'allow', folder: true });
    await second;
    expect(allowed).toHaveLength(1);
    t.manager.closeAll();
  });

  it("starts a project's sessions with its plan mode instructions, and passes nothing for a project without", async () => {
    const t = setup({
      cwds: { old: '/with' },
      planModeInstructionsFor: (cwd) => (cwd === '/with' ? 'Read first. List the files.' : null),
    });
    await t.manager.create({ ...base, cwd: '/with', prompt: 'Say hi' });
    expect(t.queries[0]!.options.planModeInstructions).toBe('Read first. List the files.');
    await t.manager.create({ ...base, cwd: '/without', prompt: 'Say hi' });
    expect(t.queries[1]!.options).not.toHaveProperty('planModeInstructions');
    // A resumed session reads them again.
    await t.manager.send({ sessionId: 'old', text: 'Say hi', attachments: [], fork: false });
    expect(t.queries[2]!.options.planModeInstructions).toBe('Read first. List the files.');
    t.manager.closeAll();
  });

  it("gives a fork the project's plan mode instructions too", async () => {
    const t = setup({ cwds: { old: '/with' }, planModeInstructionsFor: (cwd) => (cwd === '/with' ? 'Read first.' : null) });
    const forked = await t.manager.send({ sessionId: 'old', text: 'Say hi', attachments: [], fork: true });
    expect(forked.sessionId).not.toBe('old');
    expect(t.queries[0]!.options).toMatchObject({ forkSession: true, planModeInstructions: 'Read first.' });
    t.manager.closeAll();
  });

  it('sends back a prompt that a call made before the mode change asks for later', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'serial:Write,Write,Bash' });
    await until(() => t.permissions.length === 1);
    // Auto mode decides calls as they arrive: the later ones were decided under the old mode, so they go back too.
    await t.manager.setPermissionMode(id, 'auto');
    await until(() => t.messages.some((m) => m.messages.some((x) => x.uuid === 'a-Write=recheck Write=recheck Bash=recheck')));
    expect(t.permissions).toHaveLength(1);
    // Claude's new attempts are new calls: they ask as usual.
    await t.manager.send({ sessionId: id, text: 'serial:Write', attachments: [], fork: false });
    await until(() => t.permissions.length === 2);
    t.manager.closeAll();
  });

  it('sends the other waiting edits back when "always" switches to Accept edits', async () => {
    const t = setup();
    await t.manager.create({ ...base, cwd: '/w', prompt: 'tools:Write,Write,Bash' });
    await until(() => t.permissions.length === 3);
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow', always: true });
    expect(t.manager.list().permissions.map((p) => p.toolName)).toEqual(['Bash']);
    t.manager.respond(t.permissions[2]!.requestId, { behavior: 'deny' });
    await until(() => t.messages.some((m) => m.messages.some((x) => x.uuid === 'a-Write=allow Write=recheck Bash=deny')));
    t.manager.closeAll();
  });

  it('denies pending prompts when interrupted', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'bash:rm -rf build' });
    await until(() => t.permissions.length === 1);
    await t.manager.interrupt(id);
    await until(() => t.messages.some((m) => m.messages.some((x) => x.uuid === 'a-deny')));
    expect(t.queries[0]!.interrupts).toBe(1);
    t.manager.closeAll();
  });

  it('names an SDK message it ignores once per kind, in the debug log', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    const push = (m: object) => t.queries[0]!.out.push({ ...m, session_id: id });
    push({ type: 'system', subtype: 'brand_new' });
    push({ type: 'system', subtype: 'brand_new' });
    push({ type: 'tool_progress' });
    push({ type: 'tool_progress' });
    // A kind Seshboard handles is not named.
    push({ type: 'system', subtype: 'api_retry', attempt: 1 });
    await until(() => t.logs.some((l) => l.includes('tool_progress')));
    expect(t.logs.filter((l) => l.includes('ignored a'))).toEqual([
      `debug: Session ${id}: ignored a system/brand_new message from Claude Code`,
      `debug: Session ${id}: ignored a tool_progress message from Claude Code`,
    ]);
    t.manager.closeAll();
  });

  it('sends now by stopping the current turn: the message goes first and the waiting prompt is denied', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'bash:npm run build' });
    await until(() => t.permissions.length === 1);
    const sent = await t.manager.send({ sessionId: id, text: 'Look at the tests instead', attachments: [], fork: false, mode: 'now' });
    expect(sent.queued).toBe(false);
    expect(t.queries[0]!.interrupts).toBe(1);
    await until(() => t.messages.some((m) => m.messages.some((x) => x.uuid === 'a-Hello')));
    expect(t.queries[0]!.received).toEqual([{ text: 'bash:npm run build' }, { text: 'Look at the tests instead' }]);
    const uuids = t.messages.flatMap((m) => m.messages.map((x) => x.uuid));
    expect(uuids.indexOf('a-deny')).toBeLessThan(uuids.indexOf('a-Hello'));
    t.manager.closeAll();
  });

  it('only stops Claude for a message sent now while it works', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'bash:npm test' });
    await until(() => t.permissions.length === 1);
    // Queued: it waits for the turn instead of stopping it.
    await t.manager.send({ sessionId: id, text: 'Then the docs', attachments: [], fork: false });
    expect(t.queries[0]!.received).toEqual([{ text: 'bash:npm test' }]);
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow' });
    await until(() => t.messages.some((m) => m.messages.some((x) => x.uuid === 'a-Hello')) && lastState(t.infos, id) === 'idle');
    expect(t.queries[0]!.received.map((r) => r.text)).toEqual(['bash:npm test', 'Then the docs']);
    // Idle: there is nothing to stop, so now sends like any message.
    await t.manager.send({ sessionId: id, text: 'One more', attachments: [], fork: false, mode: 'now' });
    await until(() => t.queries[0]!.received.length === 3);
    expect(t.queries[0]!.received.at(-1)).toEqual({ text: 'One more' });
    t.manager.closeAll();
  });

  describe('the queue', () => {
    const busy = async (t: ReturnType<typeof setup>) => {
      const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'bash:npm test' });
      await until(() => t.permissions.length === 1);
      return id;
    };
    const queue = (t: ReturnType<typeof setup>, id: string) => t.infos.filter((i) => i.sessionId === id).at(-1)!.queue;
    const send = (t: ReturnType<typeof setup>, id: string, text: string, mode?: 'queue' | 'steer' | 'now') =>
      t.manager.send({ sessionId: id, text, attachments: [], fork: false, mode });
    const inTranscript = (t: ReturnType<typeof setup>, text: string) =>
      t.messages.some((m) => m.messages.some((x) => JSON.stringify(x.message).includes(text)));

    it('holds messages sent while Claude works, out of the transcript, and sends one per turn', async () => {
      const t = setup();
      const id = await busy(t);
      const first = await send(t, id, 'Then the docs');
      await send(t, id, 'And the changelog');
      expect(first.queued).toBe(true);
      expect(queue(t, id).map((m) => m.text)).toEqual(['Then the docs', 'And the changelog']);
      expect(inTranscript(t, 'Then the docs')).toBe(false);
      expect(t.queries[0]!.received).toEqual([{ text: 'bash:npm test' }]);

      t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow' });
      // The first one goes when the turn ends; the second waits for that turn to end too.
      await until(() => t.queries[0]!.received.length === 3);
      expect(t.queries[0]!.received.map((r) => r.text)).toEqual(['bash:npm test', 'Then the docs', 'And the changelog']);
      const lengths = t.infos.filter((i) => i.sessionId === id).map((i) => i.queue.length);
      // One message leaves the queue per turn: 2, then 1, then 0.
      expect(lengths.lastIndexOf(2)).toBeLessThan(lengths.lastIndexOf(1));
      expect(lengths.lastIndexOf(1)).toBeLessThan(lengths.lastIndexOf(0));
      await until(() => queue(t, id).length === 0 && lastState(t.infos, id) === 'idle');
      expect(inTranscript(t, 'Then the docs')).toBe(true);
      t.manager.closeAll();
    });

    it('answers a question about a running session from a fork, without touching the turn, the queue or the transcript', async () => {
      const cwds: Record<string, string> = {};
      const t = setup({ cwds });
      const id = await busy(t);
      cwds[id] = '/w';
      await send(t, id, 'Then the docs');
      await t.manager.setModel(id, 'opus');
      const infosBefore = t.infos.length;
      const messagesBefore = t.messages.length;

      await expect(t.manager.askAbout(id, '<side-question>\n</side-question>\n\nWhich flag?', () => {})).resolves.toMatchObject({ answer: 'Answer to Which flag?' });
      // A fork of its own, on the session's model; the session's process never got it as a message.
      expect(t.queries).toHaveLength(2);
      expect(t.queries[1]!.options).toMatchObject({ resume: id, forkSession: true, persistSession: false, cwd: '/w', model: 'opus' });
      expect(t.queries[0]!.received).toEqual([{ text: 'bash:npm test' }]);
      expect(t.queries[0]!.interrupts).toBe(0);
      // No status, queue or transcript change came from it.
      expect(t.infos.length).toBe(infosBefore);
      expect(t.messages.length).toBe(messagesBefore);
      expect(lastState(t.infos, id)).toBe('needs-you');
      expect(queue(t, id).map((m) => m.text)).toEqual(['Then the docs']);
      expect(inTranscript(t, 'Which flag?')).toBe(false);

      // The turn then goes on as before: its reply, then the queued message.
      t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow' });
      await until(() => t.queries[0]!.received.length === 2);
      expect(t.queries[0]!.received.map((r) => r.text)).toEqual(['bash:npm test', 'Then the docs']);
      t.manager.closeAll();
    });

    it('answers a question from a fork that writes nothing, with read-only tools, streaming, and its tokens', async () => {
      const repo = plainRepo();
      const t = setup({ cwds: { 'old-1': repo }, openElsewhere: ['old-1'] });
      const texts: unknown[] = [];
      const result = await t.manager.askAbout('old-1', '<side-question>\nframing\n</side-question>\n\nWhat changed?', (text) => texts.push(text));
      expect(result).toEqual({ answer: 'Answer to What changed?', usage: [{ model: 'fake', tokens: { input: 6, output: 40, cacheRead: 10_000, cacheWrite: 200 } }] });
      // What came before the tool call is dropped; the answer streams after it.
      expect(texts).toEqual([{ delta: 'Let me look.' }, { reset: true }, { delta: 'Answer to ' }, { delta: 'What changed?' }]);
      // Not resumed: a short-lived fork that persists nothing, even with the session open in another window.
      expect(t.manager.has('old-1')).toBe(false);
      expect(t.queries).toHaveLength(1);
      const q = t.queries[0]!;
      expect(q.options).toMatchObject({ resume: 'old-1', forkSession: true, persistSession: false, cwd: repo, includePartialMessages: true });
      expect(q.options.sessionId).not.toBe('old-1');
      expect(q.options.tools).toBeUndefined();
      // Reading goes through; anything else is denied by the hook.
      expect(q.hookDecisions).toEqual([
        { tool: 'Read', decision: 'allow' },
        { tool: 'Write', decision: 'deny' },
      ]);
      await expect(q.options.canUseTool!('Edit', { file_path: 'x' }, {} as never)).resolves.toMatchObject({ behavior: 'deny' });
      await expect(q.options.canUseTool!('Bash', { command: 'git diff HEAD~1' }, {} as never)).resolves.toMatchObject({ behavior: 'allow' });
      expect(q.closed).toBe(true);
      expect(t.ephemeral.has(q.options.sessionId!)).toBe(true);
      t.manager.closeAll();
    });

    it('runs a companion’s duty in a fresh session, not a fork of its chat, with its system text and only the tools it needs', async () => {
      const t = setup({ cwds: { 'companion-chat': '/home/.seshboard/companions/c1' }, appendSystemFor: (id) => (id === 'companion-chat' ? 'You are Pointy. Your notes index: github.md' : null) });
      const calls = [
        { name: 'ToolSearch', input: { query: 'select:mcp__seshboard__duty_result' } },
        { name: 'Bash', input: { command: 'gh pr list --repo estruyf/seshboard --json number,title' } },
        { name: 'Bash', input: { command: 'gh pr list | head -5' } },
        { name: 'mcp__seshboard__duty_result', input: { found: false, summary: 'nothing new' } },
      ];
      const server = { command: 'node', args: ['mcp.js'], env: {} };
      const result = await t.manager.lookAround('companion-chat', `work:${JSON.stringify(calls)}`, server, 2_000, ['Bash(gh:read)', 'duty_result'], { ...NO_SCOPE, github: { repos: ['estruyf/seshboard'], readAll: false } });
      const q = t.queries[0]!;
      // Not resumed and not forked: none of the companion's chat rides along, so each step costs its prompt, not the chat.
      expect(q.options.resume).toBeUndefined();
      expect(q.options.forkSession).toBeUndefined();
      expect(q.options.sessionId).not.toBe('companion-chat');
      expect(q.options).toMatchObject({ persistSession: false, cwd: '/home/.seshboard/companions/c1', tools: ['Read', 'Grep', 'Glob', 'Bash', 'ToolSearch'], mcpServers: { seshboard: { type: 'stdio', ...server } } });
      expect(JSON.stringify(q.options.systemPrompt)).toContain('You are Pointy.');
      // ToolSearch loads duty_result; gh reads go through; a pipe is refused, and kept for the failure message.
      expect(q.hookDecisions).toEqual([
        { tool: 'ToolSearch', decision: 'allow' },
        { tool: 'Bash', decision: 'allow' },
        { tool: 'Bash', decision: 'deny' },
        { tool: 'mcp__seshboard__duty_result', decision: 'allow' },
      ]);
      expect(result).toMatchObject({ answer: 'Done.', refused: [calls[2]], lastTool: calls[3] });
      expect(result.usage).toEqual([{ model: 'fake', tokens: { input: 16_000, output: 400, cacheRead: 48_000, cacheWrite: 0 } }]);
      expect(t.ephemeral.has(q.options.sessionId!)).toBe(true);
      t.manager.closeAll();
    });

    it('answers one question without a session: no tools, no settings, nothing kept, in the home folder', async () => {
      const t = setup();
      const result = await t.manager.answerOnce({ profileId: 'work', model: 'haiku', system: 'Be brief.', prompt: 'Fit this', timeoutMs: 2_000 });
      expect(result).toEqual({ answer: 'Answer: Fit this', usage: [{ model: 'claude-haiku-fake', tokens: { input: 900, output: 60, cacheRead: 0, cacheWrite: 0 } }] });
      const q = t.queries[0]!;
      expect(q.options).toMatchObject({ persistSession: false, tools: [], mcpServers: {}, strictMcpConfig: true, settingSources: [], maxTurns: 1, model: 'haiku', systemPrompt: 'Be brief.', cwd: homedir() });
      expect(q.options.resume).toBeUndefined();
      expect(q.options.env).toMatchObject({ CLAUDE_CONFIG_DIR: '/config/work' });
      expect(q.hookDecisions).toEqual([{ tool: 'Read', decision: 'deny' }]);
      await expect(q.options.canUseTool!('Read', {}, {} as never)).resolves.toMatchObject({ behavior: 'deny' });
      expect(q.closed).toBe(true);
      expect(t.ephemeral.has(q.options.sessionId!)).toBe(true);
      // An error, and one that takes too long: stopped, with a reason.
      await expect(t.manager.answerOnce({ profileId: 'default', model: null, system: '', prompt: 'fail', timeoutMs: 2_000 })).resolves.toEqual({ answer: null, error: 'Overloaded', usage: [] });
      // The tokens of what came in before the timeout are kept: they were spent.
      await expect(t.manager.answerOnce({ profileId: 'default', model: null, system: '', prompt: 'hang', timeoutMs: 50 })).resolves.toEqual({
        answer: null,
        error: 'Claude took too long to answer.',
        usage: [{ model: 'claude-haiku-fake', tokens: { input: 400, output: 5, cacheRead: 0, cacheWrite: 0 } }],
      });
      expect(t.queries[2]!.closed).toBe(true);
      expect(t.queries[2]!.options.model).toBeUndefined();
      t.manager.closeAll();
    });

    it('lets go of a one-question helper’s id after a timeout, an error, and a start that throws', async () => {
      vi.useFakeTimers();
      try {
        const t = setup();
        const hang = t.manager.answerOnce({ profileId: 'default', model: null, system: '', prompt: 'hang', timeoutMs: 1_000 });
        await vi.advanceTimersByTimeAsync(1_000);
        await expect(hang).resolves.toMatchObject({ error: 'Claude took too long to answer.' });
        const failed = await t.manager.answerOnce({ profileId: 'default', model: null, system: '', prompt: 'fail', timeoutMs: 1_000 });
        expect(failed.error).toBe('Overloaded');
        const ids = t.queries.map((q) => q.options.sessionId!);
        expect(ids.every((id) => t.ephemeral.has(id))).toBe(true);
        // Its registry entry goes once the process has had time to exit.
        await vi.advanceTimersByTimeAsync(30_000);
        expect(ids.some((id) => t.ephemeral.has(id))).toBe(false);
        // Claude Code can't start at all: the id is let go too, and the reason comes back.
        const broken = setup({ startFails: 'spawn claude ENOENT' });
        await expect(broken.manager.answerOnce({ profileId: 'default', model: null, system: '', prompt: 'x', timeoutMs: 1_000 })).resolves.toEqual({ answer: null, error: 'spawn claude ENOENT', usage: [] });
        await vi.advanceTimersByTimeAsync(30_000);
        expect(broken.ephemeral.size).toBe(0);
        t.manager.closeAll();
        broken.manager.closeAll();
      } finally {
        vi.useRealTimers();
      }
    });

    it('answers a session that left a background task behind, past the empty turn for its notification', async () => {
      const t = setup({ cwds: { 'old-1': '/work/app' }, openElsewhere: ['old-1'], onQuery: (q) => void (q.leftoverTask = true) });
      const result = await t.manager.askAbout('old-1', '<side-question>\n</side-question>\n\nWhat changed?', () => {});
      expect(result).toMatchObject({ answer: 'Answer to What changed?' });
      expect(result.error).toBeUndefined();
      t.manager.closeAll();
    });

    it('steers: Claude gets the message now, without a stop and without queueing it', async () => {
      const t = setup();
      const id = await busy(t);
      const sent = await send(t, id, 'Use tabs', 'steer');
      expect(sent.queued).toBe(false);
      expect(queue(t, id)).toEqual([]);
      expect(inTranscript(t, 'Use tabs')).toBe(true);
      expect(t.queries[0]!.interrupts).toBe(0);
      t.manager.closeAll();
    });

    // An agent's steer (a Session update) goes now, but never ahead of Send now, past a limit, or through a hold you set.
    const report = (t: ReturnType<typeof setup>, id: string, text: string) => t.manager.send({ sessionId: id, text, attachments: [], fork: false, mode: 'steer', agent: true });

    it('steers an agent’s message while Claude works, and leaves a held Up next held', async () => {
      const t = setup();
      const id = await busy(t);
      await send(t, id, 'later');
      await t.manager.interrupt(id);
      await until(() => lastState(t.infos, id) === 'idle');
      expect((await report(t, id, 'Session update')).queued).toBe(false);
      await until(() => t.queries[0]!.received.some((r) => r.text === 'Session update') && lastState(t.infos, id) === 'idle');
      await new Promise((r) => setTimeout(r, 30));
      expect(t.infos.filter((i) => i.sessionId === id).at(-1)!.queueHold).toBe('stopped');
      expect(t.queries[0]!.received.map((r) => r.text)).not.toContain('later');
      t.manager.closeAll();
    });

    it('puts an agent’s steer behind Send now, which gets the next turn', async () => {
      const t = setup();
      const id = await busy(t);
      const query = t.queries[0]!;
      let release!: () => void;
      query.interrupt = async () => {
        query.interrupts++;
        await new Promise<void>((resolve) => (release = resolve));
      };
      const now = send(t, id, 'Do this now', 'now');
      await until(() => query.interrupts === 1);
      expect((await report(t, id, 'Session update')).queued).toBe(true);
      release();
      await now;
      await until(() => query.received.some((r) => r.text === 'Session update'));
      const order = query.received.map((r) => r.text);
      expect(order.indexOf('Do this now')).toBeLessThan(order.indexOf('Session update'));
      t.manager.closeAll();
    });

    it('sends one queued message now and leaves the others waiting', async () => {
      const t = setup();
      const id = await busy(t);
      await send(t, id, 'one');
      const { queueId } = { queueId: queue(t, id)[0]!.id };
      await send(t, id, 'two');
      const two = queue(t, id)[1]!.id;
      void queueId;
      await t.manager.sendQueuedNow(id, two);
      expect(queue(t, id).map((m) => m.text)).toEqual(['one']);
      expect(t.queries[0]!.interrupts).toBe(1);
      // 'one' still waits for the turn after that one.
      await until(() => t.queries[0]!.received.some((r) => r.text === 'one'));
      const order = t.queries[0]!.received.map((r) => r.text);
      expect(order.indexOf('two')).toBeLessThan(order.indexOf('one'));
      t.manager.closeAll();
    });

    it('takes a queued message back, with its images, and reorders the rest', async () => {
      const t = setup();
      const id = await busy(t);
      const image = { type: 'image' as const, mediaType: 'image/png' as const, data: 'AAAA', name: 'shot.png' };
      await t.manager.send({ sessionId: id, text: 'one', attachments: [image], fork: false });
      await send(t, id, 'two');
      await send(t, id, 'three');
      expect(queue(t, id)[0]).toMatchObject({ text: 'one', attachments: ['shot.png'] });
      expect(JSON.stringify(queue(t, id))).not.toContain('AAAA');

      t.manager.moveQueued(id, queue(t, id)[2]!.id, 0);
      expect(queue(t, id).map((m) => m.text)).toEqual(['three', 'one', 'two']);
      expect(t.manager.dequeue(id, queue(t, id)[1]!.id)).toEqual({ text: 'one', attachments: [image] });
      expect(queue(t, id).map((m) => m.text)).toEqual(['three', 'two']);
      expect(t.manager.dequeue(id, 'gone')).toBeNull();
      t.manager.closeAll();
    });

    it('keeps the queue when you stop Claude, until you send it', async () => {
      const t = setup();
      const id = await busy(t);
      await send(t, id, 'later');
      await t.manager.interrupt(id);
      await until(() => lastState(t.infos, id) === 'idle');
      expect(t.infos.filter((i) => i.sessionId === id).at(-1)!.queueHold).toBe('stopped');
      expect(queue(t, id)).toHaveLength(1);
      expect(t.queries[0]!.received).toEqual([{ text: 'bash:npm test' }]);

      t.manager.resumeQueue(id);
      await until(() => t.queries[0]!.received.some((r) => r.text === 'later'));
      expect(t.infos.filter((i) => i.sessionId === id).at(-1)!.queueHold).toBeNull();
      t.manager.closeAll();
    });

    it('sends Up next once the turn has ended when Stop lets it continue (from a phone)', async () => {
      const t = setup();
      const id = await busy(t);
      await send(t, id, 'later');
      await t.manager.interrupt(id, 'continue');
      await until(() => t.queries[0]!.received.some((r) => r.text === 'later'));
      expect(t.infos.filter((i) => i.sessionId === id).every((i) => i.queueHold !== 'stopped' && i.queueHold !== 'error')).toBe(true);
      expect(queue(t, id)).toHaveLength(0);
      t.manager.closeAll();
    });

    it('keeps the queue when a turn fails, and a message you send yourself ends the hold', async () => {
      const t = setup();
      const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'bash:go' });
      await until(() => t.permissions.length === 1);
      // The fake fails the turn that gets 'fail', so queue it behind a turn that is still going.
      await send(t, id, 'fail');
      await send(t, id, 'after');
      t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow' });
      await until(() => t.queries[0]!.received.some((r) => r.text === 'fail') && lastState(t.infos, id) === 'idle' && t.infos.at(-1)!.queueHold === 'error');
      expect(queue(t, id).map((m) => m.text)).toEqual(['after']);
      expect(t.queries[0]!.received.some((r) => r.text === 'after')).toBe(false);

      await send(t, id, 'my own');
      await until(() => t.queries[0]!.received.some((r) => r.text === 'after'));
      expect(t.queries[0]!.received.map((r) => r.text).slice(-2)).toEqual(['my own', 'after']);
      t.manager.closeAll();
    });

    it('keeps Up next with its images on every change, so it outlives the process', async () => {
      const store = memoryUpNext();
      const t = setup({ upNext: store });
      const id = await busy(t);
      const image = { type: 'image' as const, mediaType: 'image/png' as const, data: 'AAAA', name: 'shot.png' };
      await t.manager.send({ sessionId: id, text: 'later', attachments: [image], fork: false });
      expect(store.list(id)).toMatchObject([{ text: 'later', attachments: [image] }]);
      expect(t.upNextEvents.at(-1)).toMatchObject({ sessionId: id, queue: [{ text: 'later', attachments: ['shot.png'] }] });
      expect(t.manager.upNextLists()).toMatchObject([{ sessionId: id, queue: [{ text: 'later' }] }]);
      t.manager.close(id);
      expect(store.list(id)).toHaveLength(1);
      t.manager.closeAll();
    });

    it('keeps who wrote a message in Up next: you, and not an agent or a trigger; windows don’t see it', async () => {
      const store = memoryUpNext();
      const t = setup({ upNext: store });
      const id = await busy(t);
      await t.manager.send({ sessionId: id, text: 'mine', attachments: [], fork: false, person: true });
      await t.manager.send({ sessionId: id, text: 'an agent’s', attachments: [], fork: false });
      expect(store.list(id).map((m) => [m.text, m.person ?? false])).toEqual([['mine', true], ['an agent’s', false]]);
      expect(t.upNextEvents.at(-1)!.queue.some((m) => 'person' in m)).toBe(false);
      t.manager.closeAll();
    });

    it('drops Claude’s answer with the message you take out of a stopped session’s Up next', () => {
      const changes: unknown[] = [];
      const t = setup({ cwds: { old: '/w' }, upNext: memoryUpNext({ old: [kept('a', 'a'), kept('b', 'b')] }), midTurn: { apply: (sessionId, change) => changes.push([sessionId, change]), move: () => {} } });
      t.manager.dequeue('old', 'a');
      t.manager.dequeue('old', 'gone');
      expect(changes).toEqual([['old', { kind: 'dropped', messageUuid: 'a' }]]);
    });

    const kept = (id: string, text: string): StoredUpNext => ({ id, text, attachments: [], createdAt: 1 });

    it('after a restart, a resumed session gets Up next back, waiting until you send', async () => {
      const store = memoryUpNext({ old: [kept('k1', 'kept')] });
      const t = setup({ cwds: { old: '/w' }, upNext: store });
      await send(t, 'old', 'my own');
      // Back, and on hold: it doesn't go before your own message.
      expect(t.infos.find((i) => i.sessionId === 'old')).toMatchObject({ queue: [{ text: 'kept' }], queueHold: 'saved' });
      // Your message ends the hold: the kept one goes when its turn is done.
      await until(() => t.queries[0]!.received.length === 2);
      expect(t.queries[0]!.received.map((r) => r.text)).toEqual(['my own', 'kept']);
      await until(() => store.list('old').length === 0);
      t.manager.closeAll();
    });

    it('Send next resumes a stopped session and sends Up next, one message per turn', async () => {
      const store = memoryUpNext({ old: [kept('k1', 'first'), kept('k2', 'second')] });
      const t = setup({ cwds: { old: '/w' }, upNext: store });
      await t.manager.resumeQueue('old');
      await until(() => t.queries[0]?.received.length === 2);
      expect(t.queries[0]!.received.map((r) => r.text)).toEqual(['first', 'second']);
      t.manager.closeAll();
    });

    it('edits a stopped session’s Up next without starting it, and Send now on one resumes it', async () => {
      const image = { type: 'image' as const, mediaType: 'image/png' as const, data: 'AAAA', name: 'shot.png' };
      const store = memoryUpNext({ old: [kept('a', 'a'), kept('b', 'b'), { ...kept('c', 'c'), attachments: [image] }] });
      const t = setup({ cwds: { old: '/w' }, upNext: store });
      t.manager.moveQueued('old', 'b', 0);
      expect(store.list('old').map((m) => m.id)).toEqual(['b', 'a', 'c']);
      expect(t.manager.dequeue('old', 'c')).toEqual({ text: 'c', attachments: [image] });
      expect(store.list('old').map((m) => m.id)).toEqual(['b', 'a']);
      expect(t.upNextEvents.at(-1)).toMatchObject({ sessionId: 'old', queue: [{ id: 'b' }, { id: 'a' }] });
      expect(t.queries).toHaveLength(0);

      await t.manager.sendQueuedNow('old', 'a');
      await until(() => t.queries[0]?.received.length === 2);
      expect(t.queries[0]!.received.map((r) => r.text)).toEqual(['a', 'b']);
      t.manager.closeAll();
    });

    it('sends at once when Claude is idle', async () => {
      const t = setup();
      const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hi' });
      await until(() => lastState(t.infos, id) === 'idle');
      const sent = await send(t, id, 'next');
      expect(sent.queued).toBe(false);
      expect(queue(t, id)).toEqual([]);
      t.manager.closeAll();
    });
  });

  it('refuses to resume a session open elsewhere, but can fork it', async () => {
    const t = setup({ openElsewhere: ['busy'], cwds: { busy: '/repo' } });
    await expect(t.manager.send({ sessionId: 'busy', text: 'hi', attachments: [], fork: false })).rejects.toMatchObject({ code: 'SESSION_BUSY_ELSEWHERE' });
    const forked = await t.manager.send({ sessionId: 'busy', text: 'hi', attachments: [], fork: true });
    expect(forked.sessionId).not.toBe('busy');
    // The fork gets its own id up front (Claude Code takes --session-id together with --fork-session).
    expect(t.queries[0]!.options).toMatchObject({ resume: 'busy', forkSession: true, sessionId: forked.sessionId, cwd: '/repo' });
    expect(t.created).toEqual([forked.sessionId]);
    expect(t.manager.has(forked.sessionId)).toBe(true);
    // Nothing about the fork is ever reported under the original's id.
    expect(t.infos.filter((i) => i.sessionId === 'busy')).toEqual([]);
    expect(t.messages.every((m) => m.id === forked.sessionId)).toBe(true);
    expect(t.manager.list().hosts.map((h) => h.sessionId)).toEqual([forked.sessionId]);
    t.manager.closeAll();
  });

  it('stops a process an earlier run left holding the session, and resumes it here instead', async () => {
    const elsewhere = ['left', 'busy'];
    const stopped: string[] = [];
    const t = setup({
      openElsewhere: elsewhere,
      cwds: { left: '/repo', busy: '/repo' },
      // Only 'left' is a leftover; it leaves the registry once stopped.
      stopLeftover: (id) => {
        if (id !== 'left') return false;
        stopped.push(id);
        elsewhere.splice(elsewhere.indexOf(id), 1);
        return true;
      },
    });
    const sent = await t.manager.send({ sessionId: 'left', text: 'hi', attachments: [], fork: false });
    expect(stopped).toEqual(['left']);
    expect(sent.sessionId).toBe('left');
    expect(t.queries[0]!.options).toMatchObject({ resume: 'left' });
    expect(t.queries[0]!.options.forkSession).toBeUndefined();
    // A process that isn't a leftover is still someone else's.
    await expect(t.manager.send({ sessionId: 'busy', text: 'hi', attachments: [], fork: false })).rejects.toMatchObject({ code: 'SESSION_BUSY_ELSEWHERE' });
    t.manager.closeAll();
  });

  it('shows a sent slash command the way the transcript stores it', async () => {
    const t = setup({ cwds: { old: '/repo' } });
    await t.manager.send({ sessionId: 'old', text: 'hello', attachments: [], fork: false });
    await until(() => lastState(t.infos, 'old') === 'idle');
    expect((await t.manager.commands('old', undefined, 'default')).map((c) => c.name)).toEqual(['review']);
    const echoed = async (text: string) => {
      const { messageUuid } = await t.manager.send({ sessionId: 'old', text, attachments: [], fork: false });
      const message = t.messages.flatMap((m) => m.messages).find((m) => m.uuid === messageUuid)!;
      return (message.message as { content: { text: string }[] }).content[0]!.text;
    };
    expect(await echoed('/review the diff\nslowly')).toBe('<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>the diff\nslowly</command-args>');
    expect(await echoed('/tmp is full')).toBe('/tmp is full');
    t.manager.closeAll();
  });

  it('forks a session running here without touching the running one', async () => {
    const t = setup({ cwds: { old: '/repo' } });
    await t.manager.send({ sessionId: 'old', text: 'hello', attachments: [], fork: false });
    await until(() => lastState(t.infos, 'old') === 'idle');
    const before = t.infos.filter((i) => i.sessionId === 'old').length;
    const forked = await t.manager.send({ sessionId: 'old', text: 'try another way', attachments: [], fork: true });
    await until(() => lastState(t.infos, forked.sessionId) === 'idle');
    expect(t.infos.filter((i) => i.sessionId === 'old')).toHaveLength(before);
    // The fork's prompt goes into the fork's transcript, not the original's.
    expect(t.messages.filter((m) => m.messages[0]!.uuid === forked.messageUuid).map((m) => m.id)).toEqual([forked.sessionId]);
    // Both stay in the map, so the original can still be stopped.
    expect(t.manager.has('old')).toBe(true);
    expect(t.manager.has(forked.sessionId)).toBe(true);
    t.manager.close('old');
    await until(() => t.queries[0]!.closed);
    expect(t.queries[1]!.closed).toBe(false);
    t.manager.closeAll();
  });

  it('starts one process when two messages arrive for a stopped session at once', async () => {
    const t = setup({ cwds: { old: '/repo' } });
    const [a, b] = await Promise.all([
      t.manager.send({ sessionId: 'old', text: 'first', attachments: [], fork: false }),
      t.manager.send({ sessionId: 'old', text: 'second', attachments: [], fork: false }),
    ]);
    expect(t.queries).toHaveLength(1);
    expect([a.sessionId, b.sessionId]).toEqual(['old', 'old']);
    await until(() => t.messages.filter((m) => m.messages[0]!.uuid === 'a-Hello').length === 2);
    t.manager.closeAll();
  });

  it('resumes in the folder the session ran in', async () => {
    const t = setup({ cwds: { old: '/projects/site' } });
    await t.manager.send({ sessionId: 'old', text: 'continue', attachments: [], fork: false });
    expect(t.queries[0]!.options).toMatchObject({ resume: 'old', cwd: '/projects/site' });
    await expect(t.manager.send({ sessionId: 'unknown', text: 'x', attachments: [], fork: false })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    t.manager.closeAll();
  });

  it('answers "not running" for the context of a session whose process is exiting', async () => {
    let exiting = false;
    const t = setup({
      onQuery: (q) => {
        q.getContextUsage = async () => {
          if (!exiting) return { totalTokens: 124, maxTokens: 1000, percentage: 12.4, model: 'fake', categories: [] } as never;
          // The process goes away while the SDK asks it.
          q.out.fail(new Error('Claude Code process exited with code 1'));
          await new Promise((r) => setTimeout(r, 10));
          throw new Error('ProcessTransport is not ready for writing');
        };
      },
    });
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    await expect(t.manager.context(id)).resolves.toMatchObject({ percentage: 12.4 });
    exiting = true;
    await expect(t.manager.context(id)).rejects.toMatchObject({ code: 'NOT_RUNNING' });
    expect(lastState(t.infos, id)).toBe('error');
    await expect(t.manager.context(id)).rejects.toMatchObject({ code: 'NOT_RUNNING' });
    t.manager.closeAll();
  });

  it("shows why an unchecked turn ended when the process then exits, but not after a new message", async () => {
    const unchecked = (id: string) => ({ type: 'result', subtype: 'success', is_error: true, result: 'x', permission_denials: [{ tool_name: 'Bash', tool_use_id: 'a', tool_input: {}, auto_mode_unchecked: 'no_verdict' }], session_id: id, num_turns: 1, total_cost_usd: 0, usage: {} });
    const first = setup();
    const a = await first.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(first.infos, a) === 'idle');
    first.queries[0]!.out.push(unchecked(a));
    first.queries[0]!.out.fail(new Error('Claude Code process exited with code 1'));
    await until(() => lastState(first.infos, a) === 'error');
    expect(first.infos.at(-1)!.error).toBe('Auto mode could not check Bash, so Claude Code did not run it.');
    // A message sent after it: a crash in that turn says its own reason.
    const second = setup();
    const b = await second.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(second.infos, b) === 'idle');
    second.queries[0]!.out.push(unchecked(b));
    await until(() => second.turns.some((turn) => !turn.ok));
    await second.manager.send({ sessionId: b, text: 'again', attachments: [], fork: false });
    second.queries[0]!.out.fail(new Error('Claude Code process exited with code 1'));
    await until(() => lastState(second.infos, b) === 'error');
    expect(second.infos.at(-1)!.error).toBe('Claude Code process exited with code 1');
    first.manager.closeAll();
    second.manager.closeAll();
  });

  it('ignores a startup message without a session id, so the session list keeps working', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-host-'));
    const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
    try {
      const t = setup({ settings: createSessionSettingsStore(cache.db), onQuery: (q) => q.out.push({ type: 'system', subtype: 'init' }) });
      const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
      await until(() => lastState(t.infos, id) === 'idle');
      expect(t.infos.every((i) => i.sessionId === id && i.cwd === '/w')).toBe(true);
      expect(t.manager.list().hosts).toMatchObject([{ sessionId: id, cwd: '/w', state: 'idle' }]);
      // A host that got no proper id can't break the list either.
      expect(t.manager.autoPick(undefined as never)).toBeNull();
      t.manager.closeAll();
    } finally {
      cache.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('isolates a crashing Claude Code process to its own session', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'crash' });
    await until(() => lastState(t.infos, id) === 'error');
    expect(t.infos.at(-1)!.error).toMatch(/exited with code 1/);
    await expect(t.manager.interrupt(id)).rejects.toMatchObject({ code: 'NOT_RUNNING' });
    // A second session still works.
    const other = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, other) === 'idle');
    t.manager.closeAll();
  });

  it('starts nothing in a cloned repository whose trust question is not answered: no session, helper or pre-warm', async () => {
    const t = setup({
      cwds: { old: '/clone/app' },
      assertTrusted: (cwd) => {
        if (cwd.startsWith('/clone')) throw new RpcError('TRUST_NEEDED', 'Answer whether to trust it first.');
      },
    });
    await expect(t.manager.create({ ...base, cwd: '/clone/app', prompt: 'hello' })).rejects.toMatchObject({ code: 'TRUST_NEEDED' });
    await expect(t.manager.send({ sessionId: 'old', text: 'hello', attachments: [], fork: false })).rejects.toMatchObject({ code: 'TRUST_NEEDED' });
    await expect(t.manager.capabilities(undefined, '/clone/app', true, 'default')).rejects.toMatchObject({ code: 'TRUST_NEEDED' });
    expect(await t.manager.commands(undefined, '/clone/app', 'default')).toEqual([]);
    await t.manager.prewarm('/clone/app', 'default');
    expect(t.queries).toHaveLength(0);
    expect(t.warmups).toHaveLength(0);
    // Elsewhere everything starts as before.
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    t.manager.closeAll();
  });

  it('adopts a pre-warmed process for a new session in the same folder', async () => {
    const t = setup();
    await t.manager.prewarm('/work/app', 'default');
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi', permissionMode: 'plan' });
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.queries).toHaveLength(1);
    expect(t.queries[0]!.mode).toBe('plan');
    t.manager.closeAll();
  });

  it('adopts a pre-warmed process only for a new session with the effort it started with', async () => {
    const t = setup();
    await t.manager.prewarm('/work/app', 'default', 'high');
    expect(t.warmups[0]!.options).toMatchObject({ effort: 'high' });
    // Asking again with the same effort keeps it; a session with another effort starts cold.
    await t.manager.prewarm('/work/app', 'default', 'high');
    expect(t.warmups).toHaveLength(1);
    const cold = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi', permissionMode: 'plan', effort: 'low' });
    expect(cold).not.toBe(t.warmups[0]!.options.sessionId);
    const warm = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi', permissionMode: 'plan', effort: 'high' });
    expect(warm).toBe(t.warmups[0]!.options.sessionId);
    await until(() => lastState(t.infos, warm) === 'idle');
    t.manager.closeAll();
  });

  it('passes the fallback model its resolver gives, for a new session, a resume and a pre-warmed process, and only when it is not the model itself', async () => {
    const asked: Array<[string, string]> = [];
    const t = setup({
      cwds: { old: '/work/app' },
      fallbackModel: (cwd, profileId) => {
        asked.push([cwd, profileId]);
        return cwd === '/work/none' ? null : 'sonnet';
      },
    });
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi', model: 'opus' });
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.queries[0]!.options.fallbackModel).toBe('sonnet');
    expect(asked).toContainEqual(['/work/app', 'default']);
    // Nothing set: the option is not there at all.
    const none = await t.manager.create({ ...base, cwd: '/work/none', prompt: 'Say hi', model: 'opus' });
    await until(() => lastState(t.infos, none) === 'idle');
    expect('fallbackModel' in t.queries[1]!.options).toBe(false);
    // The fallback is the model itself: Claude Code would refuse it, so it is left out.
    const same = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi', model: 'sonnet' });
    await until(() => lastState(t.infos, same) === 'idle');
    expect('fallbackModel' in t.queries[2]!.options).toBe(false);
    // A resume starts a new process, so it asks again.
    await t.manager.send({ sessionId: 'old', text: 'hello', attachments: [], fork: false });
    await until(() => t.queries.length === 4);
    expect(t.queries[3]!.options.fallbackModel).toBe('sonnet');
    // A pre-warmed process starts with it too, and is adopted by a session that can use it.
    await t.manager.prewarm('/work/app', 'default');
    expect(t.warmups[0]!.options.fallbackModel).toBe('sonnet');
    const warm = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi', model: 'opus' });
    expect(warm).toBe(t.warmups[0]!.options.sessionId);
    t.manager.closeAll();
  });

  it('starts a session cold when its model is the fallback of the pre-warmed process', async () => {
    const t = setup({ fallbackModel: () => 'sonnet' });
    await t.manager.prewarm('/work/app', 'default');
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi', model: 'sonnet' });
    expect(id).not.toBe(t.warmups[0]!.options.sessionId);
    await until(() => lastState(t.infos, id) === 'idle');
    expect('fallbackModel' in t.queries[0]!.options).toBe(false);
    t.manager.closeAll();
  });

  it('shows a turn that ran on the fallback model, until a turn runs on the main one again', async () => {
    const t = setup({ fallbackModel: () => 'sonnet', onQuery: (q) => void (q.replyModel = 'claude-sonnet-5-5-20260101') });
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi', model: 'opus' });
    await until(() => lastState(t.infos, id) === 'idle' && t.infos.at(-1)!.fallbackRan === 'claude-sonnet-5-5-20260101');
    // Claude Code tries the main model again at the next turn: its reply clears it.
    t.queries[0]!.replyModel = 'fake-model';
    await t.manager.send({ sessionId: id, text: 'again', attachments: [], fork: false });
    await until(() => t.infos.at(-1)!.fallbackRan === null);
    t.manager.closeAll();
  });

  it('does not call a reply the fallback after you switch to the fallback model yourself', async () => {
    const t = setup({ fallbackModel: () => 'sonnet', onQuery: (q) => void (q.replyModel = 'claude-sonnet-5-5-20260101') });
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'Say hi', model: 'opus' });
    await until(() => t.infos.at(-1)!.fallbackRan === 'claude-sonnet-5-5-20260101');
    // /model sonnet: the next turn's init names Sonnet, which is the main model now.
    t.queries[0]!.model = 'claude-sonnet-5-5-20260101';
    await t.manager.send({ sessionId: id, text: 'again', attachments: [], fork: false });
    await until(() => t.infos.at(-1)!.fallbackRan === null);
    await t.manager.send({ sessionId: id, text: 'and again', attachments: [], fork: false });
    await until(() => t.queries[0]!.received.length === 3 && lastState(t.infos, id) === 'idle');
    expect(t.infos.at(-1)!.fallbackRan).toBeNull();
    t.manager.closeAll();
  });

  it('gives a fork, a start on another profile and a question the fallback model of their own folder and profile', async () => {
    const asked: Array<[string, string]> = [];
    const t = setup({
      cwds: { plan: '/work/app', old: '/work/app' },
      profiles: { old: 'work' },
      openElsewhere: ['old'],
      fallbackModel: (cwd, profileId) => {
        asked.push([cwd, profileId]);
        return profileId === 'work' ? 'haiku' : 'sonnet';
      },
    });
    const fork = await t.manager.fork({ from: 'plan', text: 'Build it', model: 'opus', effort: null, permissionMode: 'default' });
    await until(() => lastState(t.infos, fork) === 'idle');
    expect(t.queries[0]!.options).toMatchObject({ forkSession: true, fallbackModel: 'sonnet' });
    const work = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi', model: 'opus', profileId: 'work' });
    await until(() => lastState(t.infos, work) === 'idle');
    expect(t.queries[1]!.options.fallbackModel).toBe('haiku');
    expect(asked).toContainEqual(['/work/app', 'work']);
    // Ask about this session: the helper fork of a session on the work profile, and not on its own model.
    await t.manager.askAbout('old', '<side-question>\n</side-question>\n\nWhat changed?', () => {});
    expect(t.queries[2]!.options).toMatchObject({ forkSession: true, persistSession: false, fallbackModel: 'haiku' });
    t.manager.closeAll();
  });

  it('says nothing about the fallback when none is set, or when a reply is from some other model', async () => {
    const without = setup({ onQuery: (q) => void (q.replyModel = 'claude-sonnet-5-5') });
    const a = await without.manager.create({ ...base, cwd: '/w', prompt: 'Say hi', model: 'opus' });
    await until(() => lastState(without.infos, a) === 'idle');
    expect(without.infos.some((i) => i.fallbackRan)).toBe(false);
    // A fallback is set, but the reply is from neither: not something to report.
    const other = setup({ fallbackModel: () => 'sonnet', onQuery: (q) => void (q.replyModel = 'claude-haiku-5') });
    const b = await other.manager.create({ ...base, cwd: '/w', prompt: 'Say hi', model: 'opus' });
    await until(() => lastState(other.infos, b) === 'idle');
    expect(other.infos.some((i) => i.fallbackRan)).toBe(false);
    without.manager.closeAll();
    other.manager.closeAll();
  });

  it("pre-warms with the project's plan mode instructions and adopts the process only while they are the same", async () => {
    let text: string | null = 'Read first.';
    const t = setup({ planModeInstructionsFor: () => text });
    await t.manager.prewarm('/work/app', 'default');
    expect(t.warmups[0]!.options.planModeInstructions).toBe('Read first.');
    // Asking again with the same text keeps the process.
    await t.manager.prewarm('/work/app', 'default');
    expect(t.warmups).toHaveLength(1);
    const warm = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi' });
    expect(warm).toBe(t.warmups[0]!.options.sessionId);
    await until(() => lastState(t.infos, warm) === 'idle');
    // The text changed while one waited: a new pre-warm replaces it, and a session that comes first starts cold.
    await t.manager.prewarm('/work/app', 'default');
    expect(t.warmups).toHaveLength(2);
    text = 'Ask first.';
    const cold = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi' });
    expect(cold).not.toBe(t.warmups[1]!.options.sessionId);
    await until(() => lastState(t.infos, cold) === 'idle');
    expect(t.queries.at(-1)!.options.planModeInstructions).toBe('Ask first.');
    await t.manager.prewarm('/work/app', 'default');
    expect(t.warmups).toHaveLength(3);
    expect(t.warmups[2]!.options.planModeInstructions).toBe('Ask first.');
    t.manager.closeAll();
  });

  it('drops a process pre-warmed before the login shell was read', async () => {
    const t = setup();
    await t.manager.prewarm('/work/app', 'default');
    t.manager.environmentChanged();
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi' });
    expect(id).not.toBe(t.warmups[0]!.options.sessionId);
    await until(() => lastState(t.infos, id) === 'idle');
    t.manager.closeAll();
  });

  it('drops a pre-warmed process that failed, so the next pre-warm tries again and a session starts fresh', async () => {
    const t = setup({ warmFails: { message: 'Claude Code process exited with code 1' } });
    await t.manager.prewarm('/work/app', 'default');
    await new Promise((r) => setTimeout(r, 20));
    expect(t.ephemeral.size).toBe(1);
    await t.manager.prewarm('/work/app', 'default');
    expect(t.warmups).toHaveLength(2);
    await new Promise((r) => setTimeout(r, 20));
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi', permissionMode: 'plan' });
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.queries).toHaveLength(1);
    expect(t.queries[0]!.options).toMatchObject({ sessionId: id, permissionMode: 'plan' });
    t.manager.closeAll();
  });

  it('starts a fresh process when the pre-warmed one fails after a new session took it', async () => {
    const t = setup({ warmFails: { message: 'Claude Code process exited with code 1', afterMs: 30 } });
    await t.manager.prewarm('/work/app', 'default');
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi', permissionMode: 'plan', model: 'opus' });
    expect(id).toBe(t.warmups[0]!.options.sessionId);
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.queries).toHaveLength(1);
    expect(t.queries[0]!.options).toMatchObject({ sessionId: id, permissionMode: 'plan', model: 'opus' });
    expect(t.queries[0]!.received).toEqual([{ text: 'Say hi' }]);
    t.manager.closeAll();
  });

  it('sends a message again after Claude Code failed before it got it', async () => {
    const opts: Parameters<typeof setup>[0] = { cwds: { old: '/w' }, launchFails: 'Claude Code native binary at /opt/homebrew/bin/claude exists but failed to launch.' };
    const t = setup(opts);
    const { messageUuid } = await t.manager.send({ sessionId: 'old', text: 'Say hi', attachments: [], fork: false });
    await until(() => lastState(t.infos, 'old') === 'error');
    expect(t.infos.filter((i) => i.sessionId === 'old').at(-1)).toMatchObject({ unsent: 1 });
    // It fails again: the message is still there to send.
    await expect(t.manager.retry('old')).resolves.toBeUndefined();
    await until(() => lastState(t.infos, 'old') === 'error' && t.infos.filter((i) => i.sessionId === 'old').length > 2);
    expect(t.infos.filter((i) => i.sessionId === 'old').at(-1)).toMatchObject({ unsent: 1 });
    delete opts.launchFails;
    await t.manager.retry('old');
    await until(() => lastState(t.infos, 'old') === 'idle');
    expect(t.queries[0]!.received).toEqual([{ text: 'Say hi' }]);
    // The same uuid each time, so the transcript shows the message once.
    expect(new Set(t.messages.filter((m) => m.messages[0]?.type === 'user').map((m) => m.messages[0]!.uuid))).toEqual(new Set([messageUuid]));
    // Once Claude Code has it, there is nothing left to send again.
    await expect(t.manager.retry('old')).rejects.toMatchObject({ code: 'NOT_RUNNING' });
    t.manager.closeAll();
  });

  it('says why a new session could not start instead of "not running"', async () => {
    const t = setup({ warmFails: { message: 'Claude Code process exited with code 1', afterMs: 30 }, startFails: 'Not logged in · Please run /login' });
    await t.manager.prewarm('/work/app', 'default');
    await expect(t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi', permissionMode: 'plan' })).rejects.toMatchObject({
      code: 'START_FAILED',
      message: 'Not logged in · Please run /login',
    });
    t.manager.closeAll();
  });

  it('keeps a pre-warmed process out of the session list until a session adopts it', async () => {
    const t = setup();
    await t.manager.prewarm('/work/app', 'default');
    const warmId = t.warmups[0]!.options.sessionId!;
    expect(t.ephemeral.has(warmId)).toBe(true);
    await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi' });
    expect(t.ephemeral.has(warmId)).toBe(false);
    // A discarded one stays hidden while its process exits.
    await t.manager.prewarm('/work/other', 'default');
    t.manager.closeAll();
    expect(t.ephemeral.has(t.warmups[1]!.options.sessionId!)).toBe(true);
  });

  it('starts sessions and the pre-warmed process with --chrome while Use Claude in Chrome is on', async () => {
    const t = setup();
    t.manager.setChrome(true);
    await t.manager.prewarm('/work/app', 'default');
    expect(t.warmups[0]!.options.extraArgs).toEqual({ chrome: null });
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.queries[0]!.options.extraArgs).toEqual({ chrome: null });
    t.manager.setChrome(false);
    const other = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, other) === 'idle');
    expect(t.queries[1]!.options.extraArgs).toBeUndefined();
    t.manager.closeAll();
  });

  it('drops the pre-warmed process when Use Claude in Chrome changes, and keeps it when it does not', async () => {
    const t = setup();
    await t.manager.prewarm('/work/app', 'default');
    // Main sends every setting again after any preference change: the same value keeps the process.
    t.manager.setChrome(false);
    expect(t.warmups[0]!.closed).toBe(false);
    t.manager.setChrome(true);
    await until(() => t.warmups[0]!.closed);
    // The next new session starts its own process, with the new value, instead of taking the old one.
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi' });
    expect(id).not.toBe(t.warmups[0]!.options.sessionId);
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.queries[0]!.options.extraArgs).toEqual({ chrome: null });
    // A pre-warm after the change starts with it.
    await t.manager.prewarm('/work/app', 'default');
    expect(t.warmups[1]!.options.extraArgs).toEqual({ chrome: null });
    t.manager.closeAll();
  });

  it('starts sessions with the visualize server while Visuals in replies is on, and drops a warm process when it changes', async () => {
    const t = setup();
    const visualize = { command: '/Apps/Seshboard', args: ['/Apps/visualize.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };
    await t.manager.prewarm('/work/app', 'default');
    t.manager.setVisuals(null);
    expect(t.warmups[0]!.closed).toBe(false);
    t.manager.setVisuals(visualize);
    await until(() => t.warmups[0]!.closed);
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.queries[0]!.options.mcpServers).toEqual({ visualize: { type: 'stdio', ...visualize } });
    t.manager.setVisuals(null);
    const other = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, other) === 'idle');
    expect(t.queries[1]!.options.mcpServers).toBeUndefined();
    t.manager.closeAll();
  });

  it('drops a pre-warm still starting when Use Claude in Chrome changes', async () => {
    const t = setup();
    const starting = t.manager.prewarm('/work/app', 'default');
    t.manager.setChrome(true);
    await starting;
    expect(t.warmups).toHaveLength(0);
    t.manager.closeAll();
  });

  it('keeps one pre-warmed process when pre-warms overlap, and none after a shutdown', async () => {
    const t = setup();
    await Promise.all([t.manager.prewarm('/a', 'default'), t.manager.prewarm('/b', 'default'), t.manager.prewarm('/b', 'default')]);
    expect(t.warmups.map((w) => w.options.cwd)).toEqual(['/b']);
    const late = t.manager.prewarm('/c', 'default');
    t.manager.closeAll();
    await late;
    await until(() => t.warmups[0]!.closed);
    expect(t.warmups).toHaveLength(1);
  });

  it('waits for its own exiting process after a natural exit, even when an older stop is on record', async () => {
    const open: string[] = [];
    const t = setup({ cwds: { old: '/w' }, openElsewhere: open, refreshLive: () => void open.splice(0) });
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await t.manager.send({ sessionId: 'old', text: 'hello', attachments: [], fork: false });
      await until(() => lastState(t.infos, 'old') === 'idle');
      t.manager.close('old');
      // Twenty seconds later it is resumed, and then its process exits on its own.
      clock.mockReturnValue(now + 20_000);
      await t.manager.send({ sessionId: 'old', text: 'again', attachments: [], fork: false });
      await until(() => lastState(t.infos, 'old') === 'idle');
      t.queries[1]!.out.end();
      await until(() => lastState(t.infos, 'old') === 'closed');
      // Its registry entry lingers for a moment: that's our own process leaving, not another window.
      open.push('old');
      await t.manager.send({ sessionId: 'old', text: 'once more', attachments: [], fork: false });
      expect(t.queries).toHaveLength(3);
    } finally {
      clock.mockRestore();
      t.manager.closeAll();
    }
  });

  it('ends a closed session\'s input so the SDK can let go of it', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    t.manager.close(id);
    await until(() => t.queries[0]!.inputEnded);
    // A process that exits on its own is let go of too.
    const other = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, other) === 'idle');
    t.queries[1]!.out.end();
    await until(() => t.queries[1]!.inputEnded && t.queries[1]!.closed);
    t.manager.closeAll();
  });

  it('shows the first message at once, and holds it from Claude Code until setup has finished', async () => {
    const t = setup();
    let finishSetup!: () => void;
    const setupDone = new Promise<void>((resolve) => (finishSetup = resolve));
    const seen: string[] = [];
    const id = await t.manager.create({
      ...base,
      cwd: '/w',
      prompt: 'hello',
      beforeFirstMessage: async (sessionId) => {
        seen.push(sessionId);
        await setupDone;
      },
    });
    expect(seen).toEqual([id]);
    expect(t.messages[0]).toMatchObject({ id, messages: [{ type: 'user' }] });
    await new Promise((r) => setTimeout(r, 50));
    expect(lastState(t.infos, id)).toBe('starting');
    finishSetup();
    await until(() => lastState(t.infos, id) === 'idle');
    t.manager.closeAll();
  });

  it('opens a session while its worktree is made, and starts Claude Code in it once it is there', async () => {
    const t = setup();
    let made!: (done: { cwd: string }) => void;
    const prepare = new Promise<{ cwd: string }>((resolve) => (made = resolve));
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello', prepare });
    // The session and your message show; Claude Code hasn't started.
    expect(t.created).toEqual([id]);
    expect(t.messages[0]).toMatchObject({ id, messages: [{ type: 'user' }] });
    expect(t.infos.at(-1)).toMatchObject({ sessionId: id, cwd: '/w', state: 'starting', preparing: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(t.queries).toHaveLength(0);
    made({ cwd: '/w/.claude/worktrees/calm-fox' });
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.queries[0]!.options.cwd).toBe('/w/.claude/worktrees/calm-fox');
    expect(t.infos.at(-1)).toMatchObject({ cwd: '/w/.claude/worktrees/calm-fox' });
    expect(t.infos.at(-1)!.preparing).toBeUndefined();
    expect(t.manager.failedBeforeStart(id)).toBeNull();
    t.manager.closeAll();
  });

  it('turns fast mode on once the worktree is there, without holding up the start', async () => {
    const t = setup();
    let made!: (done: { cwd: string }) => void;
    const prepare = new Promise<{ cwd: string }>((resolve) => (made = resolve));
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello', prepare, fastMode: true });
    expect(t.queries).toHaveLength(0);
    made({ cwd: '/w/.claude/worktrees/calm-fox' });
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.infos.at(-1)).toMatchObject({ fastMode: 'on' });
    t.manager.closeAll();
  });

  it('fails with git\'s reason when the worktree can\'t be made, and offers nothing to send again', async () => {
    const t = setup();
    // git fails after the session has opened (the fetch found no such branch).
    const prepare = new Promise<{ cwd: string }>((_, reject) => setTimeout(() => reject(new Error('There is no branch dev on origin.')), 20));
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello', prepare });
    await until(() => lastState(t.infos, id) === 'error');
    expect(t.infos.at(-1)).toMatchObject({ error: 'Could not make the worktree: There is no branch dev on origin.' });
    expect(t.infos.at(-1)!.unsent).toBeUndefined();
    expect(t.infos.at(-1)!.preparing).toBeUndefined();
    expect(t.queries).toHaveLength(0);
    // A trigger reads this to skip its event: Claude Code never started.
    expect(t.manager.failedBeforeStart(id)).toBe('Could not make the worktree: There is no branch dev on origin.');
    t.manager.closeAll();
  });

  it('never starts Claude Code for a session closed while its worktree is made', async () => {
    const t = setup();
    let made!: (done: { cwd: string }) => void;
    const prepare = new Promise<{ cwd: string }>((resolve) => (made = resolve));
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello', prepare });
    t.manager.close(id);
    made({ cwd: '/w/.claude/worktrees/calm-fox' });
    await new Promise((r) => setTimeout(r, 50));
    expect(t.queries).toHaveLength(0);
    expect(lastState(t.infos, id)).toBe('closed');
    t.manager.closeAll();
  });

  it('opens a session on Auto at once, shows your message, and sends it on the model Auto picks', async () => {
    const t = setup();
    let answer!: (pick: { model: string | null; autoPick: { model: 'sonnet'; reason: string; at: number; tokens: number; allowed: Array<'sonnet'> } }) => void;
    const picked = new Promise<Parameters<typeof answer>[0]>((resolve) => (answer = resolve));
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello', pickModel: () => picked });
    // Your message shows, and the session says Auto is choosing; Claude Code hasn't got it yet.
    expect(t.messages[0]).toMatchObject({ id, messages: [{ type: 'user' }] });
    expect(t.infos.at(-1)).toMatchObject({ sessionId: id, autoChoosing: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(lastState(t.infos, id)).toBe('starting');
    const autoPick = { model: 'sonnet' as const, reason: 'A small change.', at: 1, tokens: 900, allowed: ['sonnet' as const] };
    answer({ model: 'sonnet', autoPick });
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.queries[0]!.options.model).toBeUndefined();
    expect(t.infos.at(-1)).toMatchObject({ model: 'sonnet', autoPick });
    expect(t.infos.at(-1)!.autoChoosing).toBeUndefined();
    t.manager.closeAll();
  });

  it('starts on the effort Auto picked with the model', async () => {
    const t = setup();
    const autoPick = { model: 'opus' as const, effort: 'high' as const, reason: 'A hard bug.', at: 1, tokens: 900, allowed: ['sonnet' as const, 'opus' as const] };
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello', pickModel: async () => ({ model: 'opus', effort: 'high', autoPick }) });
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.infos.at(-1)).toMatchObject({ model: 'opus', effort: 'high', autoPick });
    expect(t.manager.savedSettings(id)).toMatchObject({ model: 'opus', effort: 'high' });
    t.manager.closeAll();
  });

  it('keeps the model you pick while Auto is still choosing', async () => {
    const t = setup();
    let answer!: () => void;
    const id = await t.manager.create({
      ...base,
      cwd: '/w',
      prompt: 'hello',
      pickModel: () => new Promise((resolve) => (answer = () => resolve({ model: 'haiku', autoPick: { model: 'haiku', reason: 'Tiny.', at: 1, tokens: 1, allowed: ['haiku'] } }))),
    });
    await t.manager.setModel(id, 'opus');
    answer();
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.infos.at(-1)).toMatchObject({ model: 'opus', autoPick: null });
    t.manager.closeAll();
  });

  it('reports that the session left Auto when you change the model after the pick', async () => {
    const t = setup();
    const autoPick = { model: 'sonnet' as const, reason: 'A small change.', at: 1, tokens: 900, allowed: ['sonnet' as const] };
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello', pickModel: async () => ({ model: 'sonnet', autoPick }) });
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.infos.at(-1)).toMatchObject({ model: 'sonnet', autoPick });
    await t.manager.setModel(id, 'opus');
    expect(t.infos.at(-1)).toMatchObject({ model: 'opus', autoPick: { ...autoPick, left: true } });
    t.manager.closeAll();
  });

  it('lists commands for a folder without starting a session, once', async () => {
    const t = setup();
    const first = await t.manager.commands(undefined, '/projects/web', 'default');
    expect(first.map((c) => c.name)).toEqual(['review']);
    expect(t.queries).toHaveLength(1);
    expect(t.queries[0]!.closed).toBe(true);
    await t.manager.commands(undefined, '/projects/web', 'default');
    expect(t.queries).toHaveLength(1);
    // Another profile has its own user commands, skills and plugins.
    await t.manager.commands(undefined, '/projects/web', 'work');
    expect(t.queries).toHaveLength(2);
    expect(t.queries[1]!.options.env).toMatchObject({ CLAUDE_CONFIG_DIR: '/config/work' });
    t.manager.closeAll();
  });

  it('picks up a skill written during a session, in that session and in other folders', async () => {
    const t = setup();
    // A folder listed earlier, before the skill existed.
    await t.manager.commands(undefined, '/projects/web', 'default');
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Make a skill' });
    await until(() => lastState(t.infos, id) === 'idle');
    await t.manager.commands(id, undefined, 'default');
    t.queries.at(-1)!.newSkills = [{ name: 'timesheet', description: 'Log a day', argumentHint: '' }];
    expect((await t.manager.commands(id, undefined, 'default')).map((c) => c.name)).toEqual(['review', 'timesheet']);
    // The other folder's list is stale now, so it is asked for again.
    const helpers = t.queries.length;
    await t.manager.commands(undefined, '/projects/web', 'default');
    expect(t.queries).toHaveLength(helpers + 1);
    t.manager.closeAll();
  });

  it('asks for every folder\'s commands again after skills are reloaded', async () => {
    const t = setup();
    await t.manager.commands(undefined, '/projects/web', 'default');
    await t.manager.commands(undefined, '/projects/web', 'work');
    expect(t.queries).toHaveLength(2);
    t.manager.reloadSkills(['default', 'work']);
    await t.manager.commands(undefined, '/projects/web', 'default');
    await t.manager.commands(undefined, '/projects/web', 'work');
    expect(t.queries).toHaveLength(4);
    t.manager.closeAll();
  });

  it('has running sessions read their plugins and MCP servers again, a busy one once its turn ends', async () => {
    const t = setup();
    const idle = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Hi' });
    await until(() => lastState(t.infos, idle) === 'idle');
    const busy = await t.manager.create({ ...base, cwd: '/work/api', prompt: 'bash:npm test' });
    await until(() => t.permissions.length === 1);
    const [first, second] = [t.queries.find((q) => q.options.sessionId === idle)!, t.queries.find((q) => q.options.sessionId === busy)!];
    first.newSkills = [{ name: 'linear', description: 'From the plugin', argumentHint: '' }];
    await t.manager.commands(undefined, '/projects/web', 'default');
    const helpers = t.queries.length;
    await t.manager.reloadPlugins(['default']);
    expect(first.pluginReloads).toBe(1);
    expect(second.pluginReloads).toBe(0);
    expect((await t.manager.commands(idle, undefined, 'default')).map((c) => c.name)).toContain('linear');
    // The folder lists are asked for again, as after Reload skills.
    await t.manager.commands(undefined, '/projects/web', 'default');
    expect(t.queries).toHaveLength(helpers + 1);
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow' });
    await until(() => second.pluginReloads === 1);
    t.manager.closeAll();
  });

  it('reloads a running session\'s plugins when the Tools list asks to', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Hi' });
    await until(() => lastState(t.infos, id) === 'idle');
    const query = t.queries.at(-1)!;
    await t.manager.capabilities(id, '/work/app', true, 'default');
    expect(query.pluginReloads).toBe(0);
    const caps = await t.manager.capabilities(id, '/work/app', true, 'default', true);
    expect(query.pluginReloads).toBe(1);
    expect(caps.plugins.map((p) => p.name)).toEqual(['linear']);
    t.manager.closeAll();
  });

  it('replaces the command list when Claude Code reports a change', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'Hi' });
    await until(() => lastState(t.infos, id) === 'idle');
    await t.manager.commands(id, undefined, 'default');
    t.queries.at(-1)!.out.push({ type: 'system', subtype: 'commands_changed', session_id: id, commands: [{ name: 'timesheet', description: 'Log a day', argumentHint: '' }] });
    // The folder's list (used by New session) follows the running session's.
    await vi.waitFor(async () => expect((await t.manager.commands(undefined, '/work/app', 'default')).map((c) => c.name)).toEqual(['timesheet']));
    t.manager.closeAll();
  });

  it('runs each session with its profile, and resumes with the profile it was created with', async () => {
    const t = setup({ cwds: { old: '/work/app' }, profiles: { old: 'work' } });
    await t.manager.prewarm('/work/app', 'default');
    const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'hi', profileId: 'work' });
    await until(() => lastState(t.infos, id) === 'idle');
    // The process pre-warmed for the default profile is not adopted by a session of another one.
    expect(t.queries).toHaveLength(1);
    expect(t.queries[0]!.options.env).toMatchObject({ CLAUDE_CONFIG_DIR: '/config/work' });
    expect(t.infos.at(-1)).toMatchObject({ sessionId: id, profileId: 'work' });

    await t.manager.send({ sessionId: 'old', text: 'continue', attachments: [], fork: false });
    await until(() => t.queries.length === 2);
    expect(t.queries[1]!.options).toMatchObject({ resume: 'old', env: { CLAUDE_CONFIG_DIR: '/config/work' } });
    t.manager.closeAll();
  });

  it('closes a session on request', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    t.manager.close(id);
    expect(lastState(t.infos, id)).toBe('closed');
    await until(() => t.queries[0]!.closed);
  });

  it('resumes a stopped session in the permission mode it last had', async () => {
    const t = setup({ cwds: { old: '/w' } });
    await t.manager.send({ sessionId: 'old', text: 'hello', attachments: [], fork: false });
    await until(() => lastState(t.infos, 'old') === 'idle');
    expect(t.queries[0]!.options.permissionMode).toBe('default');
    await t.manager.setPermissionMode('old', 'auto');
    t.manager.close('old');

    await t.manager.send({ sessionId: 'old', text: 'again', attachments: [], fork: false });
    await until(() => t.queries.length === 2);
    expect(t.queries[1]!.options.permissionMode).toBe('auto');
    t.manager.closeAll();
  });

  it('resumes with the mode and model a session had, after the app restarts too', async () => {
    const settings = createMemorySessionSettings();
    const first = setup({ cwds: { old: '/w' }, settings });
    await first.manager.send({ sessionId: 'old', text: 'hello', attachments: [], fork: false });
    await until(() => lastState(first.infos, 'old') === 'idle');
    await first.manager.setPermissionMode('old', 'auto');
    await first.manager.setModel('old', 'sonnet');
    first.manager.closeAll();

    // A new manager is a restarted engine: only the store remembers.
    const second = setup({ cwds: { old: '/w' }, settings });
    await second.manager.send({ sessionId: 'old', text: 'again', attachments: [], fork: false });
    await until(() => second.queries.length === 1);
    expect(second.queries[0]!.options).toMatchObject({ permissionMode: 'auto', model: 'sonnet' });
    second.manager.closeAll();
  });

  it('saves the model, effort and mode of a session that is not running, and resumes with them', async () => {
    const t = setup({ cwds: { old: '/w' } });
    await t.manager.setModel('old', 'sonnet');
    await t.manager.setEffort('old', 'high');
    await t.manager.setPermissionMode('old', 'acceptEdits');
    await expect(t.manager.setPermissionMode('old', 'bypassPermissions')).rejects.toMatchObject({ code: 'INVALID' });
    expect(t.manager.savedSettings('old')).toEqual({ model: 'sonnet', effort: 'high', permissionMode: 'acceptEdits' });
    expect(t.queries).toHaveLength(0);

    await t.manager.send({ sessionId: 'old', text: 'hello', attachments: [], fork: false });
    await until(() => t.queries.length === 1);
    expect(t.queries[0]!.options).toMatchObject({ model: 'sonnet', effort: 'high', permissionMode: 'acceptEdits' });
    t.manager.closeAll();
  });

  it('passes on the model list Claude Code reports', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => t.models.length > 0);
    expect(t.models.at(-1)).toEqual([{ value: 'fake', displayName: 'Fake', description: 'Test model', supportsEffort: false }]);
    expect(t.manager.listModels()).toEqual(t.models.at(-1));
    t.manager.close(id);
  });

  it('turns fast mode on for this run only and follows what Claude Code reports, also when out of credits', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => t.queries.length === 1 && t.manager.list().hosts[0]?.state === 'idle');
    const out = t.queries[0]!.out;
    const host = () => t.manager.list().hosts.find((h) => h.sessionId === id)!;
    const result = (fields: Record<string, unknown>) => out.push({ type: 'result', subtype: 'success', is_error: false, result: '', total_cost_usd: 0, session_id: id, ...fields });

    // Off from the start, and not reported as blocked for not having asked.
    expect(t.queries[0]!.options.settings).toBeUndefined();
    out.push({ type: 'system', subtype: 'init', session_id: id, fast_mode_state: 'off', fast_mode_disabled_reason: 'sdk_opt_in_required' });
    await until(() => host().fastMode === 'off');
    expect(host().fastModeBlocked).toBeNull();

    await t.manager.setFastMode(id, true);
    expect(t.queries[0]!.flagSettings).toEqual([{ fastMode: true }]);
    expect(host().fastMode).toBe('on');

    // Out of credits: Claude Code still says on, but the turn ran at standard speed.
    out.push({ type: 'system', subtype: 'init', session_id: id, fast_mode_state: 'on' });
    out.push({ type: 'system', subtype: 'notification', key: 'fast-mode-overage-rejected', text: 'Fast mode disabled · usage credits exhausted', session_id: id });
    result({ fast_mode_state: 'on', usage: { speed: 'standard' } });
    await until(() => host().fastModeBlocked === 'credits_exhausted');
    // The next turn's result, without a notification of its own, doesn't clear it.
    result({ fast_mode_state: 'on', usage: { speed: 'standard' }, total_cost_usd: 5 });
    await until(() => host().costUsd === 5);
    expect(host().fastModeBlocked).toBe('credits_exhausted');

    // A request that ran fast says the credits are back.
    result({ fast_mode_state: 'on', usage: { speed: 'fast' } });
    await until(() => host().fastModeBlocked === null);
    expect(host().fastMode).toBe('on');

    await t.manager.setFastMode(id, false);
    expect(t.queries[0]!.flagSettings.at(-1)).toEqual({ fastMode: false });
    expect(host().fastMode).toBe('off');

    t.manager.close(id);
    await until(() => !t.manager.list().hosts.some((h) => h.sessionId === id && h.state !== 'closed'));
    await expect(t.manager.setFastMode(id, true)).rejects.toMatchObject({ code: 'NOT_RUNNING' });
  });

  it('turns on fast mode before the first message when asked, and a resume starts without it', async () => {
    const cwds: Record<string, string> = {};
    const t = setup({ cwds });
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello', fastMode: true });
    await until(() => t.queries.length === 1);
    const query = t.queries[0]!;
    expect(query.flagSettings).toEqual([{ fastMode: true }]);
    expect(t.manager.list().hosts.find((h) => h.sessionId === id)!.fastMode).toBe('on');
    t.manager.close(id);
    await until(() => !t.manager.has(id));
    cwds[id] = '/w';

    await t.manager.send({ sessionId: id, text: 'again', attachments: [], fork: false });
    await until(() => t.queries.length === 2);
    expect(t.queries[1]!.flagSettings).toEqual([]);
    expect(t.manager.list().hosts.find((h) => h.sessionId === id)!.fastMode ?? 'off').toBe('off');
    t.manager.close(id);
  });

  it('asks for nothing when a new session does not want fast mode', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => t.queries.length === 1);
    expect(t.queries[0]!.flagSettings).toEqual([]);
    t.manager.close(id);
  });

  it('marks the models that can run in fast mode', () => {
    expect(toModelOption({ value: 'opus', displayName: 'Opus', description: '', supportsFastMode: true })).toMatchObject({ supportsFastMode: true });
    expect(toModelOption({ value: 'sonnet', displayName: 'Sonnet', description: '', supportsFastMode: false })).not.toHaveProperty('supportsFastMode');
  });

  it('follows mode changes Claude Code reports on its own', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    t.queries[0]!.out.push({ type: 'system', subtype: 'status', status: null, permissionMode: 'acceptEdits', session_id: id });
    await until(() => t.infos.at(-1)?.permissionMode === 'acceptEdits');
    t.manager.closeAll();
  });

  it('keeps the call of its own it is in on its info, for the live line, until its result comes', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    const out = t.queries[0]!.out;
    out.push({ type: 'assistant', uuid: 'a-edit', parent_tool_use_id: null, session_id: id, message: { model: 'fake', content: [{ type: 'tool_use', id: 'tu-1', name: 'Edit', input: { file_path: '/w/sso/redirect.ts', old_string: 'a', new_string: 'b' } }] } });
    await until(() => t.infos.at(-1)?.step?.tool === 'Edit');
    expect(t.infos.at(-1)!.step).toEqual({ tool: 'Edit', file: '/w/sso/redirect.ts' });
    // A subagent's call is not its own.
    out.push({ type: 'assistant', uuid: 'a-sub', parent_tool_use_id: 'tu-x', session_id: id, message: { model: 'fake', content: [{ type: 'tool_use', id: 'tu-2', name: 'Read', input: { file_path: '/w/a.ts' } }] } });
    out.push({ type: 'user', uuid: 'u-1', parent_tool_use_id: null, session_id: id, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-1', content: 'ok' }] } });
    await until(() => !t.infos.at(-1)?.step);
    expect(t.infos.some((info) => info.step?.tool === 'Read')).toBe(false);
    t.manager.closeAll();
  });

  it('shows a session as compacting from Claude Code\'s status until the compact ends', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    const out = t.queries[0]!.out;
    const status = (value: string | null) => out.push({ type: 'system', subtype: 'status', status: value, session_id: id });
    expect(t.infos.at(-1)!.compacting).not.toBe(true);

    status('compacting');
    await until(() => t.infos.at(-1)?.compacting === true);
    status(null);
    await until(() => t.infos.at(-1)?.compacting === false);

    // The boundary, a result and going idle each end it when no status did.
    status('compacting');
    await until(() => t.infos.at(-1)?.compacting === true);
    out.push({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 1 }, session_id: id });
    await until(() => t.infos.at(-1)?.compacting === false);

    status('compacting');
    await until(() => t.infos.at(-1)?.compacting === true);
    out.push({ type: 'result', subtype: 'success', is_error: false, result: '', total_cost_usd: 0, session_id: id });
    await until(() => t.infos.at(-1)?.compacting === false);

    status('compacting');
    await until(() => t.infos.at(-1)?.compacting === true);
    out.push({ type: 'system', subtype: 'session_state_changed', state: 'idle', session_id: id });
    await until(() => t.infos.at(-1)?.compacting === false);
    t.manager.closeAll();
  });

  it('shows an API retry on the host until a reply, the end of the turn or going idle clears it', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    const out = t.queries[0]!.out;
    const retry = (attempt: number, status: number | null = 529) => out.push({ type: 'system', subtype: 'api_retry', attempt, max_retries: 10, retry_delay_ms: 8000, error_status: status, error: 'server_error', uuid: randomUUID(), session_id: id });
    expect(t.infos.at(-1)!.apiRetry).toBeUndefined();

    retry(3);
    await until(() => t.infos.at(-1)?.apiRetry?.attempt === 3);
    expect(t.infos.at(-1)!.apiRetry).toMatchObject({ attempt: 3, maxRetries: 10, delayMs: 8000, status: 529 });
    // The next try replaces it.
    retry(4, null);
    await until(() => t.infos.at(-1)?.apiRetry?.attempt === 4);
    expect(t.infos.at(-1)!.apiRetry!.status).toBeNull();

    // A reply, a result and going idle each clear it.
    out.push({ type: 'assistant', uuid: randomUUID(), parent_tool_use_id: null, message: { role: 'assistant', content: [{ type: 'text', text: 'Hi' }] }, session_id: id });
    await until(() => t.infos.at(-1)?.apiRetry === undefined);
    retry(1);
    await until(() => t.infos.at(-1)?.apiRetry?.attempt === 1);
    out.push({ type: 'result', subtype: 'success', is_error: false, result: '', total_cost_usd: 0, session_id: id });
    await until(() => t.infos.at(-1)?.apiRetry === undefined);
    retry(2);
    await until(() => t.infos.at(-1)?.apiRetry?.attempt === 2);
    out.push({ type: 'system', subtype: 'session_state_changed', state: 'idle', session_id: id });
    await until(() => t.infos.at(-1)?.apiRetry === undefined);
    t.manager.closeAll();
  });

  it('keeps a line in the conversation when a refusal moves the session to another model, and takes the refused messages back', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    const out = t.queries[0]!.out;
    const lines = () => t.notices.map((m) => (m.message as { content?: string }).content);
    const before = t.infos.at(-1)!.model;
    expect(before).not.toBe('claude-sonnet-5-5');
    out.push({ type: 'system', subtype: 'model_refusal_fallback', trigger: 'refusal', direction: 'retry', scope: 'session', original_model: 'claude-opus-5-5', fallback_model: 'claude-sonnet-5-5', request_id: null, retracted_message_uuids: ['r1', 'r2'], content: 'x', uuid: randomUUID(), session_id: id });
    await until(() => lines().length === 1);
    expect(lines()[0]).toBe('Claude switched this session to Sonnet after a refusal');
    expect(t.retracted).toEqual(['r1', 'r2']);
    // The model chip shows what runs now.
    await until(() => t.infos.at(-1)?.model === 'claude-sonnet-5-5');
    // A fallback only a subagent used leaves nothing.
    out.push({ type: 'system', subtype: 'model_refusal_fallback', trigger: 'refusal', direction: 'retry', scope: 'local', original_model: 'a', fallback_model: 'claude-haiku-5', request_id: null, content: 'x', uuid: randomUUID(), session_id: id });
    out.push({ type: 'system', subtype: 'model_refusal_no_fallback', original_model: 'claude-opus-5-5', request_id: null, content: 'x', uuid: randomUUID(), session_id: id });
    await until(() => lines().length === 2);
    expect(lines()[1]).toBe('Claude refused and no fallback model was available');
    expect(t.infos.at(-1)!.model).toBe('claude-sonnet-5-5');
    // The reply that replaces the refused leg retracts it too.
    out.push({ type: 'assistant', uuid: randomUUID(), parent_tool_use_id: null, supersedes: ['r3'], message: { role: 'assistant', content: [{ type: 'text', text: 'Hi' }] }, session_id: id });
    await until(() => t.retracted.includes('r3'));
    t.manager.closeAll();
  });

  it('keeps what Claude Code says as informational and local command output in the conversation, except the info level', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    const out = t.queries[0]!.out;
    out.push({ type: 'system', subtype: 'informational', level: 'info', content: 'quiet', uuid: randomUUID(), session_id: id });
    out.push({ type: 'system', subtype: 'informational', level: 'warning', content: 'Context is nearly full', uuid: randomUUID(), session_id: id });
    out.push({ type: 'system', subtype: 'local_command_output', content: 'Done', uuid: randomUUID(), session_id: id });
    // One call's progress lines share a uuid, so the next replaces the last.
    out.push({ type: 'system', subtype: 'informational', level: 'notice', content: 'Step 1', tool_use_id: 'tu1', uuid: randomUUID(), session_id: id });
    out.push({ type: 'system', subtype: 'informational', level: 'notice', content: 'Step 2', tool_use_id: 'tu1', uuid: randomUUID(), session_id: id });
    await until(() => t.notices.length === 3);
    expect(t.notices.map((m) => (m.message as { content?: string }).content)).toEqual(['Context is nearly full', 'Step 1', 'Step 2']);
    expect(t.notices[1]!.uuid).toBe(t.notices[2]!.uuid);
    // The command's output is a live line only: the file has it as a user line, and decides after a reload.
    await until(() => t.messages.some((m) => m.messages.some((x) => (x.message as { content?: string }).content === 'Done')));
    t.manager.closeAll();
  });

  it('does not show the overload fallback for the model a refusal moved the session to', async () => {
    const t = setup({ fallbackModel: () => 'sonnet', onQuery: (q) => void (q.replyModel = 'claude-sonnet-5-5') });
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello', model: 'opus' });
    await until(() => t.infos.at(-1)?.fallbackRan === 'claude-sonnet-5-5');
    const out = t.queries[0]!.out;
    // A refusal makes Sonnet the session's own model: it is not the overload fallback any more.
    out.push({ type: 'system', subtype: 'model_refusal_fallback', trigger: 'refusal', direction: 'retry', scope: 'session', original_model: 'claude-opus-5-5', fallback_model: 'claude-sonnet-5-5', request_id: null, content: 'x', uuid: randomUUID(), session_id: id });
    await until(() => t.infos.at(-1)?.model === 'claude-sonnet-5-5' && t.infos.at(-1)?.fallbackRan === null);
    out.push({ type: 'assistant', uuid: randomUUID(), parent_tool_use_id: null, message: { model: 'claude-sonnet-5-5', role: 'assistant', content: [{ type: 'text', text: 'Hi' }] }, session_id: id });
    await new Promise((r) => setTimeout(r, 30));
    expect(t.infos.at(-1)!.fallbackRan).toBeNull();
    t.manager.closeAll();
  });

  it('clears an API retry when a subagent or a tool result shows the call went through', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    const out = t.queries[0]!.out;
    const retry = () => out.push({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 8000, error_status: 529, error: 'server_error', uuid: randomUUID(), session_id: id });
    const retrying = () => t.infos.at(-1)?.apiRetry !== undefined;
    const settled = async () => { await until(() => !retrying()); };

    retry();
    await until(retrying);
    out.push({ type: 'assistant', uuid: randomUUID(), parent_tool_use_id: 'toolu_1', message: { role: 'assistant', content: [{ type: 'text', text: 'sub' }] }, session_id: id });
    await settled();

    retry();
    await until(retrying);
    out.push({ type: 'stream_event', parent_tool_use_id: 'toolu_1', event: { type: 'message_start' }, uuid: randomUUID(), session_id: id });
    await settled();

    retry();
    await until(retrying);
    out.push({ type: 'user', uuid: randomUUID(), parent_tool_use_id: 'toolu_1', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_2', content: 'ok' }] }, session_id: id });
    await settled();

    // A prompt of yours is not a sign the call went through.
    retry();
    await until(retrying);
    out.push({ type: 'user', uuid: randomUUID(), parent_tool_use_id: null, message: { role: 'user', content: 'hi' }, session_id: id });
    await new Promise((r) => setTimeout(r, 50));
    expect(retrying()).toBe(true);
    t.manager.closeAll();
  });

  it('starts the next turn without the last turn\u2019s API retry', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    const out = t.queries[0]!.out;
    // A retry that nothing cleared (a turn Claude Code dropped without a result), while the session sits idle.
    out.push({ type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 10, retry_delay_ms: 8000, error_status: 529, error: 'server_error', uuid: randomUUID(), session_id: id });
    await until(() => t.infos.at(-1)?.apiRetry?.attempt === 2);
    out.push({ type: 'system', subtype: 'session_state_changed', state: 'running', session_id: id });
    await until(() => lastState(t.infos, id) === 'running');
    expect(t.infos.at(-1)!.apiRetry).toBeUndefined();
    // A retry during the turn is still shown: only the start of a turn clears.
    out.push({ type: 'system', subtype: 'api_retry', attempt: 3, max_retries: 10, retry_delay_ms: 8000, error_status: 529, error: 'server_error', uuid: randomUUID(), session_id: id });
    await until(() => t.infos.at(-1)?.apiRetry?.attempt === 3);
    t.manager.closeAll();
  });

  it('sends what Claude waits for to the background (Ctrl+B), and says when nothing ran in the foreground', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    const query = t.queries[0]!;
    const call = (toolId: string, name: string) => query.out.push({ type: 'assistant', uuid: randomUUID(), parent_tool_use_id: null, message: { role: 'assistant', content: [{ type: 'tool_use', id: toolId, name, input: {} }] }, session_id: id });
    const done = (toolId: string) => query.out.push({ type: 'user', uuid: randomUUID(), parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: 'ok' }] }, session_id: id });
    // Nothing runs: nothing is asked of the SDK, and nothing is sent.
    expect(await t.manager.background(id)).toBe(false);
    expect(query.backgrounded).toEqual([]);
    // A command and a read run side by side: the read starting and ending does not take the button away.
    call('b1', 'Bash');
    await until(() => t.infos.at(-1)!.canBackground === true);
    call('r1', 'Read');
    done('r1');
    await new Promise((r) => setTimeout(r, 20));
    expect(t.infos.at(-1)!.canBackground).toBe(true);
    query.foreground.add('b1');
    expect(await t.manager.background(id)).toBe(true);
    expect(query.backgrounded).toEqual(['b1']);
    // The SDK has none left for that id (it ended meanwhile): false, as it says.
    expect(await t.manager.background(id)).toBe(false);
    done('b1');
    await until(() => t.infos.at(-1)!.canBackground === undefined);
    t.manager.closeAll();
  });

  it("counts only the session's own commands and agents for Run in background, one call per id, and drops them when a turn ends or the process fails", async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    const query = t.queries[0]!;
    const call = (toolId: string, name: string, parent: string | null = null) => query.out.push({ type: 'assistant', uuid: randomUUID(), parent_tool_use_id: parent, message: { role: 'assistant', content: [{ type: 'tool_use', id: toolId, name, input: {} }] }, session_id: id });
    // A subagent's Bash is the agent's, not a foreground call of the session.
    call('sub1', 'Bash', 'agent1');
    await new Promise((r) => setTimeout(r, 20));
    expect(t.infos.at(-1)!.canBackground).toBeUndefined();
    expect(await t.manager.background(id)).toBe(false);
    expect(query.backgrounded).toEqual([]);
    // Two commands in parallel: each is sent by its own id.
    call('b1', 'Bash');
    call('b2', 'Bash');
    await until(() => t.infos.at(-1)!.canBackground === true);
    query.foreground.add('b1');
    query.foreground.add('b2');
    expect(await t.manager.background(id)).toBe(true);
    expect([...query.backgrounded].sort()).toEqual(['b1', 'b2']);
    // A result with a command still open ends the turn: nothing is left to send.
    call('b3', 'Bash');
    await until(() => t.infos.at(-1)!.canBackground === true);
    query.out.push({ type: 'result', subtype: 'success', is_error: false, result: '', total_cost_usd: 0, session_id: id });
    await until(() => t.infos.at(-1)!.canBackground === undefined);
    expect(await t.manager.background(id)).toBe(false);
    t.manager.closeAll();
  });

  it("shows a background agent's progress summary on its task, and keeps it through the next change", async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    expect(t.queries[0]!.options).toMatchObject({ agentProgressSummaries: true });
    const out = t.queries[0]!.out;
    const agent = { task_id: 'a1', task_type: 'local_agent', description: 'Review the diff' };
    out.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [agent], session_id: id });
    await until(() => t.infos.at(-1)!.backgroundTasks.length === 1);
    expect(t.infos.at(-1)!.backgroundTasks[0]!.summary).toBeUndefined();
    out.push({ type: 'system', subtype: 'task_progress', task_id: 'a1', description: 'Review the diff', summary: 'Reading the login module', usage: { total_tokens: 1, tool_uses: 1, duration_ms: 1 }, uuid: randomUUID(), session_id: id });
    await until(() => t.infos.at(-1)!.backgroundTasks[0]?.summary === 'Reading the login module');
    // The next full list does not lose it.
    out.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [agent, { task_id: 'b1', task_type: 'local_bash', description: 'npm test', parent_task_id: 'a1' }], session_id: id });
    await until(() => t.infos.at(-1)!.backgroundTasks.length === 2);
    expect(t.infos.at(-1)!.backgroundTasks.map((x) => x.summary)).toEqual(['Reading the login module', undefined]);
    // A command the agent started knows its agent.
    expect(t.infos.at(-1)!.backgroundTasks.map((x) => x.parentTaskId)).toEqual([undefined, 'a1']);
    t.manager.closeAll();
  });

  it('tracks background tasks and keeps their session open while they run', async () => {
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    const tasks = (list: unknown[]) => t.queries[0]!.out.push({ type: 'system', subtype: 'background_tasks_changed', tasks: list, session_id: id });
    tasks([
      { task_id: 'b1', task_type: 'local_bash', description: 'npm run test:links' },
      { task_id: 'w1', task_type: 'monitor', description: 'Watching files', ambient: true },
    ]);
    await until(() => t.infos.at(-1)!.backgroundTasks.length > 0);
    expect(t.infos.at(-1)).toMatchObject({ state: 'idle', backgroundTasks: [{ taskId: 'b1', type: 'local_bash', description: 'npm run test:links' }] });
    const startedAt = t.infos.at(-1)!.backgroundTasks[0]!.startedAt;

    // A second task joins: the first one keeps the time it was first seen.
    await new Promise((r) => setTimeout(r, 5));
    tasks([
      { task_id: 'b1', task_type: 'local_bash', description: 'npm run test:links' },
      { task_id: 'a1', task_type: 'local_agent', description: 'Review the diff' },
    ]);
    await until(() => t.infos.at(-1)!.backgroundTasks.length === 2);
    const [first, second] = t.infos.at(-1)!.backgroundTasks;
    expect(first!.startedAt).toBe(startedAt);
    expect(second!.startedAt).toBeGreaterThan(startedAt);

    await t.manager.stopTask(id, 'a1');
    expect(t.queries[0]!.stoppedTasks).toEqual(['a1']);

    // Long idle, but a task is still running: the reaper leaves it alone.
    t.manager.reapIdle(Date.now() + 2 * 60 * 60_000);
    expect(lastState(t.infos, id)).toBe('idle');

    tasks([]);
    await until(() => t.infos.at(-1)!.backgroundTasks.length === 0);
    t.manager.reapIdle(Date.now() + 2 * 60 * 60_000);
    expect(lastState(t.infos, id)).toBe('closed');
    t.manager.closeAll();
  });

  describe('/clear', () => {
    it('goes on under the new id: the host, its settings and its Up next follow, and the engine is told once', async () => {
      const changes: Array<[string, string]> = [];
      const store = memoryUpNext();
      const settings = createMemorySessionSettings();
      const t = setup({ upNext: store, settings, onIdChanged: (from, to) => void changes.push([from, to]) });
      const id = await t.manager.create({ ...base, cwd: '/w', model: 'opus', prompt: 'hello' });
      await until(() => lastState(t.infos, id) === 'idle');
      store.save(id, [{ id: 'q1', text: 'next', attachments: [], createdAt: 1 }]);
      // Claude Code's /clear: the reset, then everything after it under a new session id.
      const out = t.queries[0]!.out;
      out.push({ type: 'conversation_reset', new_conversation_id: 'not-the-session', trigger: 'clear', session_id: id });
      out.push({ type: 'system', subtype: 'init', session_id: 'cleared', cwd: '/w', model: 'opus', permissionMode: 'default' });
      await until(() => changes.length === 1);
      expect(changes).toEqual([[id, 'cleared']]);
      expect(settings.get('cleared')).toMatchObject({ model: 'opus' });
      expect(store.list('cleared').map((m) => m.text)).toEqual(['next']);
      expect(store.list(id)).toEqual([]);
      expect(t.manager.list().hosts.map((h) => h.sessionId)).toEqual(['cleared']);
      // A message to the new id reaches the running session, not a second process on the old transcript.
      expect(t.manager.has('cleared')).toBe(true);
      expect(t.manager.has(id)).toBe(false);
      // One closing update for the old id, so what tracks it (running turns, streams, the phone) lets go.
      const closing = t.infos.filter((i) => i.sessionId === id).at(-1)!;
      expect(closing.state).toBe('closed');
      expect(t.infos.at(-1)).toMatchObject({ sessionId: 'cleared' });
      t.manager.closeAll();
    });

    it('still goes on when moving what is kept for the old id fails', async () => {
      const t = setup({
        onIdChanged: () => {
          throw new Error('disk full');
        },
      });
      const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
      await until(() => lastState(t.infos, id) === 'idle');
      const out = t.queries[0]!.out;
      out.push({ type: 'system', subtype: 'init', session_id: 'cleared', cwd: '/w', model: 'opus', permissionMode: 'default' });
      await until(() => t.manager.has('cleared'));
      // The windows still hear of the host under its new id.
      await until(() => t.infos.some((i) => i.sessionId === 'cleared'));
      t.manager.closeAll();
    });
  });

  describe('Stop with background tasks', () => {
    /** A session in the middle of a turn with two background tasks, as Claude Code reports them. */
    async function working() {
      const t = setup();
      const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
      await until(() => lastState(t.infos, id) === 'idle');
      const out = t.queries[0]!.out;
      out.push({ type: 'system', subtype: 'session_state_changed', state: 'running', session_id: id });
      out.push({
        type: 'system',
        subtype: 'background_tasks_changed',
        tasks: [
          { task_id: 'b1', task_type: 'local_bash', description: 'npm run dev' },
          { task_id: 'a1', task_type: 'local_agent', description: 'Review the diff' },
        ],
        session_id: id,
      });
      await until(() => lastState(t.infos, id) === 'running' && t.infos.at(-1)!.backgroundTasks.length === 2);
      return { t, id, out };
    }

    it('spares the background tasks with a plain Stop, and ends them with the tasks too', async () => {
      const { t, id } = await working();
      await t.manager.interrupt(id);
      expect(t.queries[0]!.interrupts).toBe(1);
      expect(t.queries[0]!.stoppedTasks).toEqual([]);
      await t.manager.interrupt(id, 'hold', 'stop');
      expect(t.queries[0]!.interrupts).toBe(2);
      expect(t.queries[0]!.stoppedTasks.sort()).toEqual(['a1', 'b1']);
      t.manager.closeAll();
    });

    it('stops the tasks of a session that is not in a turn, with no turn to interrupt', async () => {
      const { t, id } = await working();
      await t.manager.stopBackground(id);
      expect(t.queries[0]!.stoppedTasks.sort()).toEqual(['a1', 'b1']);
      expect(t.queries[0]!.interrupts).toBe(0);
      await t.manager.stopBackground('not-hosted');
      t.manager.closeAll();
    });

    it('is idle when a stopped turn ends with tasks still running, and working again when Claude starts a turn of its own', async () => {
      const { t, id, out } = await working();
      await t.manager.interrupt(id);
      // Claude Code ends the turn but says no `idle` until the tasks are done.
      out.push({ type: 'result', subtype: 'error_during_execution', is_error: true, total_cost_usd: 0.01, session_id: id });
      await until(() => lastState(t.infos, id) === 'idle');
      expect(t.infos.at(-1)!.backgroundTasks).toHaveLength(2);
      out.push({ type: 'system', subtype: 'session_state_changed', state: 'running', session_id: id });
      await until(() => lastState(t.infos, id) === 'running');
      t.manager.closeAll();
    });

    it('goes idle on Stop when a turn ended on its own with tasks running, and a later turn of Claude’s own is not a stopped one', async () => {
      const { t, id, out } = await working();
      out.push({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, session_id: id });
      await new Promise((r) => setTimeout(r, 20));
      expect(lastState(t.infos, id)).toBe('running');
      await t.manager.interrupt(id);
      expect(lastState(t.infos, id)).toBe('idle');
      // The task ends and Claude takes up a turn by itself: it ends as the turn it is, not as one you stopped.
      out.push({ type: 'system', subtype: 'session_state_changed', state: 'running', session_id: id });
      await until(() => lastState(t.infos, id) === 'running');
      out.push({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.02, session_id: id });
      await until(() => t.turns.length >= 2);
      expect(t.turns.at(-1)!.stopped).toBe(false);
      t.manager.closeAll();
    });

    it('does not move a session while background tasks run, as restarting it would end them', async () => {
      const { t, id } = await working();
      await t.manager.interrupt(id);
      const info = t.infos.at(-1)!;
      expect(info.backgroundTasks).toHaveLength(2);
      expect(settledForMove({ ...info, state: 'idle' })).toBe(false);
      expect(settledForMove({ ...info, state: 'idle', backgroundTasks: [] })).toBe(true);
      t.manager.closeAll();
    });

    it('does not let a task that hangs on stop hold up the others or the interrupt', async () => {
      const { t, id } = await working();
      const query = t.queries[0]!;
      query.stopTask = (taskId: string) => (taskId === 'b1' ? new Promise<void>(() => {}) : Promise.resolve(void query.stoppedTasks.push(taskId)));
      await t.manager.interrupt(id, 'hold', 'stop');
      expect(query.stoppedTasks).toEqual(['a1']);
      expect(query.interrupts).toBe(1);
      t.manager.closeAll();
    }, 10_000);

    it('says there is a turn to stop only while one is open: a turn of Claude’s own after a task ended counts, and so does a message sent to a host that shows idle', async () => {
      const { t, id, out } = await working();
      expect(t.manager.inTurn(id)).toBe(true);
      out.push({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, session_id: id });
      await until(() => !t.manager.inTurn(id));
      expect(lastState(t.infos, id)).toBe('running');
      // Claude answers by itself (no `running` first): that is a turn.
      out.push({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'the task ended' }] }, parent_tool_use_id: null, uuid: randomUUID(), session_id: id });
      await until(() => t.manager.inTurn(id));
      out.push({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.02, session_id: id });
      await until(() => !t.manager.inTurn(id));
      await t.manager.interrupt(id);
      await until(() => lastState(t.infos, id) === 'idle');
      expect(t.manager.inTurn(id)).toBe(false);
      // A message to the idle host starts a turn, so it shows as working at once.
      await t.manager.send({ sessionId: id, text: 'go on', attachments: [], fork: false });
      await until(() => lastState(t.infos, id) === 'running');
      expect(t.manager.inTurn(id)).toBe(true);
      expect(t.manager.inTurn('not-hosted')).toBe(false);
      t.manager.closeAll();
    });

    it('does not call a turn that ended on its own idle before Claude Code says so', async () => {
      const { t, id, out } = await working();
      out.push({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, session_id: id });
      await new Promise((r) => setTimeout(r, 20));
      expect(lastState(t.infos, id)).toBe('running');
      t.manager.closeAll();
    });
  });
});

describe('buildOptions', () => {
  const config: HostConfig = {
    sessionId: 's1',
    cwd: '/repo',
    profileId: 'default',
    mode: 'new',
    model: 'opus',
    permissionMode: 'acceptEdits',
    effort: 'high',
    worktree: { name: 'fix-login', baseRef: 'head' },
    env: { PATH: '/bin' },
    claudePath: '/bin/claude',
    canUseTool: async () => ({ behavior: 'deny', message: '' }),
  };
  it("gives the session Seshboard's visualize server with its tools allowed, never a read-only one", () => {
    const visualize = { command: '/Apps/Seshboard', args: ['/Apps/visualize.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };
    const options = buildOptions({ ...config, visualize }, () => {});
    expect(options.mcpServers).toEqual({ visualize: { type: 'stdio', ...visualize } });
    expect(options.allowedTools).toEqual(['mcp__visualize__read_me', 'mcp__visualize__show_widget']);
    expect(buildOptions({ ...config, visualize, readOnly: true }, () => {}).mcpServers).toBeUndefined();
    expect(buildOptions(config, () => {}).mcpServers).toBeUndefined();
  });

  it('sets how MCP servers and settings reach Claude Code, and asks when auto mode cannot check', () => {
    const options = buildOptions(config, () => {});
    expect(options).toMatchObject({ mcpServersDelivery: 'initialize', settingsDelivery: 'argv', askWhenAutoModeCannotCheck: true, perTaskStopAffordance: true });
    expect(options.env).toMatchObject({ CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR: '1' });
  });

  it('ends a turn auto mode could not check as a failed turn that names the tool, and shows its card', async () => {
    const result = { type: 'result', subtype: 'success', is_error: true, result: 'I could not run it.', permission_denials: [{ tool_name: 'Bash', tool_use_id: 'a', tool_input: {}, auto_mode_unchecked: 'no_verdict' }, { tool_name: 'Bash', tool_use_id: 'b', tool_input: {}, auto_mode_unchecked: 'no_verdict' }] };
    expect(resultOutcome(result as never)).toEqual({ ok: false, error: 'Auto mode could not check Bash, so Claude Code did not run it.' });
    // A turn that failed for another reason keeps its own text.
    expect(resultOutcome({ type: 'result', subtype: 'success', is_error: true, result: 'API error', permission_denials: [{ tool_name: 'Bash', tool_use_id: 'a', tool_input: {} }] } as never)).toEqual({ ok: false, error: 'API error' });
    const t = setup();
    const id = await t.manager.create({ ...base, cwd: '/w', prompt: 'hello' });
    await until(() => lastState(t.infos, id) === 'idle');
    const card = t.queries[0]!.options.canUseTool!('Bash', { command: 'rm x' }, { signal: new AbortController().signal, toolUseID: 'tu-9', autoModeUnchecked: true, suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'session' }] } as never);
    await until(() => t.permissions.length === 1);
    expect(t.permissions[0]).toMatchObject({ toolName: 'Bash', alwaysLabel: null, decisionReason: 'Auto mode could not check this action. Allowing it covers this call only.' });
    t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow' });
    await expect(card).resolves.toMatchObject({ behavior: 'allow' });
    t.manager.closeAll();
  });

  it('refuses to start a session with a Claude Code that is older than Seshboard needs', async () => {
    const problem = 'Seshboard needs Claude Code 2.1.326 or newer. You have 2.1.300. Update it in Settings › About.';
    const t = setup({ claudeProblem: async () => problem });
    await expect(t.manager.create({ ...base, cwd: '/w', prompt: 'hello' })).rejects.toMatchObject({ code: 'CLAUDE_TOO_OLD', message: problem });
    expect(t.queries).toHaveLength(0);
  });

  it('starts no pre-warmed process with a Claude Code that is too old', async () => {
    const t = setup({ claudeProblem: async () => 'Seshboard needs Claude Code 2.1.326 or newer. You have 2.1.300. Update it in Settings › About.' });
    await t.manager.prewarm('/w', 'default');
    expect(t.warmups).toHaveLength(0);
  });

  it('refuses a session on a Claude Code that is too old before it takes the waiting pre-warmed process', async () => {
    let problem: string | null = null;
    const t = setup({ claudeProblem: async () => problem });
    await t.manager.prewarm('/w', 'default');
    expect(t.warmups).toHaveLength(1);
    problem = 'Seshboard needs Claude Code 2.1.326 or newer. You have 2.1.300. Update it in Settings › About.';
    await expect(t.manager.create({ ...base, cwd: '/w', prompt: 'hello' })).rejects.toMatchObject({ code: 'CLAUDE_TOO_OLD' });
    expect(t.warmups[0]!.closed).toBe(false);
  });

  it("starts with the title it was given (a companion's name), so Claude Code makes none from the first message", () => {
    expect(buildOptions({ ...config, title: 'Nova' }, () => {}).title).toBe('Nova');
    expect(buildOptions(config, () => {})).not.toHaveProperty('title');
  });

  it("appends Skim's instruction to Claude Code's prompt only when it is on", () => {
    expect(buildOptions({ ...config, skimMarks: true }, () => {}).systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: SKIM_MARKS_PROMPT });
    expect(buildOptions(config, () => {}).systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
  });

  it("never sets `thinking` in the options for Show thinking: that would turn thinking on for a user who set it off", () => {
    expect(buildOptions({ ...config, showThinking: true }, () => {})).not.toHaveProperty('thinking');
    expect(buildOptions(config, () => {})).not.toHaveProperty('thinking');
  });

  it('asks Claude Code for summarised thinking after it starts, only while Show thinking is on, for a new and a resumed session', async () => {
    const off = setup();
    await off.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi' });
    await until(() => off.queries.length === 1);
    expect(off.queries[0]!.thinkingCalls).toEqual([]);
    off.manager.closeAll();

    const on = setup();
    on.manager.setShowThinking(true);
    await on.manager.create({ ...base, cwd: '/work/app', prompt: 'Say hi' });
    await until(() => on.queries.length === 1 && on.queries[0]!.thinkingCalls.length > 0);
    // null keeps the session's own thinking limit; only the display is set.
    expect(on.queries[0]!.thinkingCalls).toEqual([[null, 'summarized']]);
    on.manager.closeAll();
  });

  it("gives an orchestrator Seshboard's orchestrator server with its tools allowed, and its role after the prompt", () => {
    const orchestrator = { command: '/Apps/Seshboard', args: ['/Apps/orchestrator-mcp.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };
    const options = buildOptions({ ...config, orchestrator, appendSystem: 'You are the orchestrator.', skimMarks: true }, () => {});
    expect(options.mcpServers).toEqual({ orchestrator: { type: 'stdio', ...orchestrator } });
    expect(options.allowedTools).toEqual(['mcp__orchestrator__start_session', 'mcp__orchestrator__list_sessions', 'mcp__orchestrator__read_session', 'mcp__orchestrator__message_session', 'mcp__orchestrator__run_pipeline', 'mcp__orchestrator__get_run', 'mcp__orchestrator__list_computers']);
    expect(options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: `${SKIM_MARKS_PROMPT}\n\nYou are the orchestrator.` });
    expect(buildOptions({ ...config, appendSystem: 'Branch from dev.' }, () => {}).systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: 'Branch from dev.' });
    expect(buildOptions({ ...config, orchestrator, readOnly: true }, () => {}).mcpServers).toBeUndefined();
  });

  it('passes the fallback model only when one is set and it is not the model', () => {
    expect('fallbackModel' in buildOptions(config, () => {})).toBe(false);
    expect(buildOptions({ ...config, fallbackModel: null }, () => {}).fallbackModel).toBeUndefined();
    expect(buildOptions({ ...config, fallbackModel: 'sonnet' }, () => {}).fallbackModel).toBe('sonnet');
    // A list, as the SDK takes it; the main model drops out of it.
    expect(buildOptions({ ...config, fallbackModel: 'opus, sonnet,haiku' }, () => {}).fallbackModel).toBe('sonnet,haiku');
    expect(buildOptions({ ...config, fallbackModel: 'Opus[1m]' }, () => {}).fallbackModel).toBeUndefined();
    // With no model of its own (Claude Code's default), nothing to compare with.
    expect(buildOptions({ ...config, model: null, fallbackModel: 'opus' }, () => {}).fallbackModel).toBe('opus');
  });
  it('recognises a reply from a fallback model by its id', () => {
    expect(isFallbackModel('claude-sonnet-5-5-20260101', 'sonnet')).toBe(true);
    expect(isFallbackModel('claude-sonnet-5-5-20260101', 'claude-sonnet-5-5')).toBe(true);
    expect(isFallbackModel('claude-sonnet-5-5-20260101', 'haiku,sonnet[1m]')).toBe(true);
    expect(isFallbackModel('claude-opus-5-5', 'sonnet')).toBe(false);
    expect(isFallbackModel('claude-opus-5-5', null)).toBe(false);
    expect(isFallbackModel('claude-opus-5-5', 'default')).toBe(false);
  });
  it("passes plan mode instructions trimmed, and nothing when they are empty", () => {
    expect(buildOptions({ ...config, planModeInstructions: '  List the files.  ' }, () => {}).planModeInstructions).toBe('List the files.');
    expect(buildOptions({ ...config, planModeInstructions: '   ' }, () => {})).not.toHaveProperty('planModeInstructions');
    expect(buildOptions({ ...config, planModeInstructions: null }, () => {})).not.toHaveProperty('planModeInstructions');
    expect(buildOptions(config, () => {})).not.toHaveProperty('planModeInstructions');
  });

  it('maps a new worktree session onto Claude Code options', () => {
    const options = buildOptions(config, () => {});
    expect(options).toMatchObject({
      cwd: '/repo',
      sessionId: 's1',
      model: 'opus',
      effort: 'high',
      permissionMode: 'acceptEdits',
      extraArgs: { worktree: 'fix-login' },
      settings: { worktree: { baseRef: 'head' } },
      settingSources: ['user', 'project', 'local'],
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      pathToClaudeCodeExecutable: '/bin/claude',
    });
    expect(options.env).toEqual({ PATH: '/bin', CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1', CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR: '1' });
    expect(options.resume).toBeUndefined();
  });
  it('resumes or forks instead of assigning an id', () => {
    expect(buildOptions({ ...config, mode: 'resume', worktree: null }, () => {})).toMatchObject({ resume: 's1' });
    const resume = buildOptions({ ...config, mode: 'resume', worktree: null }, () => {});
    expect(resume.sessionId).toBeUndefined();
    // A fork resumes the original under the id we gave it.
    const fork = buildOptions({ ...config, sessionId: 'f1', forkFrom: 's1', mode: 'fork', worktree: null, model: null, effort: null }, () => {});
    expect(fork).toMatchObject({ resume: 's1', forkSession: true, sessionId: 'f1' });
    expect(fork.model).toBeUndefined();
    expect(() => buildOptions({ ...config, mode: 'fork', worktree: null }, () => {})).toThrow(/forks from/);
  });
  it('passes --chrome only when Use Claude in Chrome is on', () => {
    // Off (or not said): no flag, and no extraArgs at all without a worktree.
    expect(buildOptions({ ...config, worktree: null }, () => {}).extraArgs).toBeUndefined();
    expect(buildOptions({ ...config, worktree: null, chrome: false }, () => {}).extraArgs).toBeUndefined();
    expect(buildOptions(config, () => {}).extraArgs).toEqual({ worktree: 'fix-login' });
    // On: a null value, which the SDK passes as a bare `--chrome`.
    expect(buildOptions({ ...config, worktree: null, chrome: true }, () => {}).extraArgs).toEqual({ chrome: null });
    expect(buildOptions({ ...config, mode: 'resume', worktree: null, chrome: true }, () => {}).extraArgs).toEqual({ chrome: null });
  });
  it('keeps the worktree when Claude in Chrome is on too', () => {
    const options = buildOptions({ ...config, chrome: true }, () => {});
    expect(options.extraArgs).toEqual({ worktree: 'fix-login', chrome: null });
    expect(options.settings).toEqual({ worktree: { baseRef: 'head' } });
  });
});

describe('describeSuggestions', () => {
  const label = (s: Parameters<typeof describeSuggestions>[0]) => describeSuggestions(s)?.label;
  it('says what always-allow changes', () => {
    expect(describeSuggestions(undefined)).toBeNull();
    expect(describeSuggestions([{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }])).toEqual({ label: 'Switch to Accept edits for this session', detail: 'Switch to Accept edits for this session' });
    expect(describeSuggestions([{ type: 'addRules', rules: [{ toolName: 'WebFetch' }], behavior: 'allow', destination: 'userSettings' }])).toEqual({ label: 'Allow WebFetch everywhere', detail: 'Allow WebFetch everywhere' });
  });

  it('keeps a long exact command short, by its programs, with every rule in the detail', () => {
    const command = 'cd /Users/me/switchboard && grep -rn "ready to review" --include=*.ts --include=*.tsx . 2>/dev/null | grep -v node_modules | head -20';
    const text = describeSuggestions([
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: command }], behavior: 'allow', destination: 'localSettings' },
      { type: 'addRules', rules: [{ toolName: 'Read', ruleContent: '//Users/me/switchboard/**' }], behavior: 'allow', destination: 'session' },
    ]);
    expect(text?.label).toBe('Allow this grep, head command here');
    expect(text?.detail).toBe(`Allow Bash(${command}) in this project (just you)\nAllow Read(//Users/me/switchboard/**) for this session`);
  });

  it('names a rule by its program, domain or folder', () => {
    expect(label([{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' }])).toBe('Allow npm test commands here');
    expect(label([{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'git status *' }], behavior: 'allow', destination: 'projectSettings' }])).toBe('Allow git status commands here for everyone');
    expect(label([{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'ls -la' }], behavior: 'allow', destination: 'localSettings' }])).toBe('Allow this ls command here');
    expect(label([{ type: 'addRules', rules: [{ toolName: 'WebFetch', ruleContent: 'domain:docs.example.com' }], behavior: 'allow', destination: 'localSettings' }])).toBe('Allow fetches from docs.example.com here');
    expect(label([{ type: 'addRules', rules: [{ toolName: 'Read', ruleContent: '//Users/me/app/**' }], behavior: 'allow', destination: 'session' }])).toBe('Allow reads in app/ for this session');
    expect(label([{ type: 'addDirectories', directories: ['/Users/me/shared'], destination: 'session' }])).toBe('Allow access to shared/ for this session');
    expect(label([{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }, { toolName: 'Bash', ruleContent: 'npm run lint:*' }], behavior: 'allow', destination: 'localSettings' }])).toBe('Allow npm test commands and 1 more here');
  });
});

describe('commandPrograms', () => {
  it('lists the programs a command runs, once each', () => {
    expect(commandPrograms('cd /x && grep -rn "a|b;c" . 2>&1 | grep -v y | head -20')).toEqual(['grep', 'head']);
    expect(commandPrograms('FOO=1 sudo -E ./node_modules/.bin/vitest run; npm test || true')).toEqual(['vitest', 'npm']);
    expect(commandPrograms('cd /x')).toEqual(['cd']);
  });
});

describe('failureMessage', () => {
  const sdkError = 'Native CLI binary for darwin-arm64 not found. Reinstall @anthropic-ai/claude-agent-sdk without --omit=optional.';
  it('says Claude Code is missing when no claude was found and the SDK has no binary of its own', () => {
    expect(failureMessage(sdkError, undefined)).toBe(CLAUDE_MISSING_MESSAGE);
  });
  it('keeps other errors, and this one when a claude was found', () => {
    expect(failureMessage(sdkError, '/usr/local/bin/claude')).toBe(sdkError);
    expect(failureMessage('Process exited with code 1', undefined)).toBe('Process exited with code 1');
  });

  describe('pipeline steps (#179)', () => {
    const decide = async (query: FakeQuery, tool: string, input: Record<string, unknown>) => {
      const hook = query.options.hooks?.PreToolUse?.[0]?.hooks[0];
      const out = (await hook?.({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input } as never, undefined, { signal: new AbortController().signal })) as { hookSpecificOutput?: { permissionDecision?: string } } | undefined;
      return out?.hookSpecificOutput?.permissionDecision ?? 'none';
    };

    it('starts a read-only step behind the read-only hook, and keeps it on a resume', async () => {
      const repo = plainRepo();
      const t = setup({ cwds: { s1: repo }, readOnly: (id) => id === 's1' });
      await t.manager.prewarm(repo, 'default');
      const id = await t.manager.create({ ...base, cwd: repo, prompt: 'Check it', readOnly: true });
      await until(() => lastState(t.infos, id) === 'idle');
      // Not the pre-warmed process: that one started without the hook.
      expect(t.queries[0]!.options.sessionId).toBe(id);
      expect(await decide(t.queries[0]!, 'Read', { file_path: join(repo, 'a.ts') })).toBe('allow');
      expect(await decide(t.queries[0]!, 'Bash', { command: 'git diff main' })).toBe('allow');
      expect(await decide(t.queries[0]!, 'Write', { file_path: join(repo, 'a.ts') })).toBe('deny');
      expect(await decide(t.queries[0]!, 'Bash', { command: 'rm -rf .' })).toBe('deny');

      await t.manager.send({ sessionId: 's1', text: 'And this?', attachments: [], fork: false });
      await until(() => t.queries.length === 2);
      expect(await decide(t.queries[1]!, 'Edit', {})).toBe('deny');
    });

    it('forks a step with its own model and mode, in the same folder as the step it forks', async () => {
      const t = setup({ cwds: { plan: '/work/app/.claude/worktrees/run' } });
      const id = await t.manager.fork({ from: 'plan', text: 'Build the plan', model: 'sonnet', effort: null, permissionMode: 'acceptEdits' });
      await until(() => lastState(t.infos, id) === 'idle');
      expect(t.queries[0]!.options).toMatchObject({ resume: 'plan', forkSession: true, sessionId: id, cwd: '/work/app/.claude/worktrees/run', model: 'sonnet', permissionMode: 'acceptEdits' });
      expect(t.queries[0]!.options.hooks).toBeUndefined();
      expect(t.queries[0]!.received.map((r) => r.text)).toEqual(['Build the plan']);
      expect(t.created).toEqual([id]);
    });

    it('answers an approved plan with what the pipeline says instead', async () => {
      const approved: Array<{ id: string; plan: string }> = [];
      const t = setup({ planApproved: (id, plan) => (approved.push({ id, plan }), 'Plan kept. Stop here.') });
      const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'tools:ExitPlanMode', permissionMode: 'plan' });
      await until(() => t.permissions.length === 1);
      t.manager.respond(t.permissions[0]!.requestId, { behavior: 'allow', updatedInput: { plan: '1. Do it' } });
      await until(() => lastState(t.infos, id) === 'idle');
      expect(approved).toEqual([{ id, plan: '1. Do it' }]);
      expect(t.messages.flatMap((m) => m.messages.map((x) => x.uuid))).toContain('a-ExitPlanMode=deny');
    });

    it('answers a request for you when the pipeline does, without showing it, and keeps the plan as a click would', async () => {
      const approved: string[] = [];
      const t = setup({ planApproved: (id) => (approved.push(id), 'Plan kept. Stop here.'), autoAnswer: (request) => (request.toolName === 'ExitPlanMode' ? { behavior: 'allow' } : null) });
      const id = await t.manager.create({ ...base, cwd: '/work/app', prompt: 'tools:ExitPlanMode', permissionMode: 'plan' });
      await until(() => lastState(t.infos, id) === 'idle');
      expect(t.permissions).toEqual([]);
      expect(approved).toEqual([id]);
      expect(t.messages.flatMap((m) => m.messages.map((x) => x.uuid))).toContain('a-ExitPlanMode=deny');
    });
  });
});
