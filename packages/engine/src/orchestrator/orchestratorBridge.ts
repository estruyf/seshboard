import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ORCHESTRATOR_ROLE_ENV, ORCHESTRATOR_SOCKET_ENV, ORCHESTRATOR_TOKEN_ENV, ORCHESTRATOR_TOOLS, SESSION_TOOL_SET_ENV, toolsFor, type OrchestratorBridgeRequest, type OrchestratorRole, type OrchestratorOwnTool, type OrchestratorToolResult, type SeshboardTool, type SessionToolSet } from '@seshboard/protocol';
import type { McpStdioServer } from '../providers/provider.ts';

/*
 * The engine's side of the orchestrator's tools (docs/orchestrator.md), built like the browser tools' bridge
 * (`browser/browserBridge.ts`). Every agent that runs an orchestrator (Claude Code, Copilot, Codex) starts the same
 * `orchestrator` MCP server, with this socket's path and a token for its session. Each call comes here, and goes on
 * only when the token's session is an orchestrator. Every other session gets a token for the 'session' role: its server
 * lists the `seshboard` tools its project gives it (docs/seshboard-tools.md), and each call goes to `tool`, which asks
 * you on a card before anything is saved or starts.
 */

export interface OrchestratorBridgeDeps {
  /** Runs one tool for an orchestrator session. */
  run(sessionId: string, tool: OrchestratorOwnTool, args: Record<string, unknown>): Promise<OrchestratorToolResult>;
  /**
   * One of the `seshboard` server's tools (`seshboardTools.ts`), for any session, or for an orchestrator its extra
   * ones (run_pipeline, get_run; `orchestrator` true). What saves or starts asks you on a card first.
   */
  tool(sessionId: string, tool: SeshboardTool, args: Record<string, unknown>, orchestrator: boolean): Promise<OrchestratorToolResult>;
  isOrchestrator(sessionId: string): boolean;
  /** One of a companion's tools (`companions.ts`), for its own session; `companionId` is whose the token is. */
  companion?(companionId: string, sessionId: string, tool: string, args: Record<string, unknown>, role: 'companion' | 'look' | 'work'): Promise<OrchestratorToolResult>;
  log(level: 'info' | 'warn' | 'error', message: string): void;
  /** Tests: where the socket goes. Defaults to the system's temporary folder (a named pipe on Windows). */
  socketParent?: string;
}

const fail = (text: string): OrchestratorToolResult => ({ text, error: true });

export class OrchestratorBridge {
  private server: Server | null = null;
  private listening: Promise<string> | null = null;
  private socketDir: string | null = null;
  /** Each token's session, read when a call comes: a new session learns its id after its process started. */
  private readonly tokens = new Map<string, { sessionId: () => string | null; role: OrchestratorRole; set: SessionToolSet; companionId?: string }>();

  constructor(private readonly deps: OrchestratorBridgeDeps) {}

  /** Starts listening, once; the socket's path. */
  private start(): Promise<string> {
    this.listening ??= new Promise((resolve, reject) => {
      const windows = process.platform === 'win32';
      let socketPath: string;
      if (windows) socketPath = `\\\\.\\pipe\\seshboard-orchestrator-${randomBytes(16).toString('hex')}`;
      else {
        this.socketDir = mkdtempSync(join(this.deps.socketParent ?? tmpdir(), 'seshboard-'));
        socketPath = join(this.socketDir, 'orchestrator.sock');
      }
      const server = createServer((socket) => this.accept(socket));
      server.once('error', reject);
      server.listen(socketPath, () => {
        if (!windows) chmodSync(socketPath, 0o600);
        resolve(socketPath);
      });
      this.server = server;
    });
    return this.listening;
  }

  /**
   * The `orchestrator` server for one agent process: `base` (Seshboard's binary and the server's script, from main)
   * with the socket and a token of its own. `sessionId` says which session its calls are for, `role` which tools it
   * lists and may call, and `set` which of the `seshboard` tools a session's project gives it. A companion's session
   * gets the `companion` role with its companion's id.
   */
  async serverFor(base: McpStdioServer, sessionId: () => string | null, role: OrchestratorRole = 'orchestrator', set: SessionToolSet = 'all', companionId?: string): Promise<McpStdioServer> {
    const socket = await this.start();
    const token = randomUUID();
    this.tokens.set(token, { sessionId, role, set, ...(companionId ? { companionId } : {}) });
    const roleEnv: Record<string, string> =
      role === 'session' ? { [ORCHESTRATOR_ROLE_ENV]: 'session', ...(set === 'sessions' ? { [SESSION_TOOL_SET_ENV]: 'sessions' } : {}) } : role === 'companion' || role === 'look' || role === 'work' ? { [ORCHESTRATOR_ROLE_ENV]: role } : {};
    return { command: base.command, args: [...base.args], env: { ...base.env, [ORCHESTRATOR_SOCKET_ENV]: socket, [ORCHESTRATOR_TOKEN_ENV]: token, ...roleEnv } };
  }

  /** One call: whose session, which role its token has, then the tool. Public for tests. */
  async handle(request: OrchestratorBridgeRequest): Promise<OrchestratorToolResult> {
    const entry = this.tokens.get(request.token);
    const sessionId = entry?.sessionId() ?? null;
    if (!entry || !sessionId) return fail('These tools are not tied to a session in Seshboard.');
    if (!(toolsFor(entry.role, entry.set).tools as readonly string[]).includes(request.tool)) return fail(`No tool called ${request.tool} here.`);
    const args = request.args && typeof request.args === 'object' ? request.args : {};
    if (entry.role === 'companion' || entry.role === 'look' || entry.role === 'work') {
      if (!entry.companionId || !this.deps.companion) return fail('This session is not a companion in Seshboard.');
      return this.deps.companion(entry.companionId, sessionId, request.tool, args, entry.role);
    }
    if (entry.role === 'session') return this.deps.tool(sessionId, request.tool as SeshboardTool, args, false);
    if (!this.deps.isOrchestrator(sessionId)) return fail('This session is not an orchestrator in Seshboard.');
    if ((ORCHESTRATOR_TOOLS as readonly string[]).includes(request.tool)) return this.deps.run(sessionId, request.tool as OrchestratorOwnTool, args);
    return this.deps.tool(sessionId, request.tool as SeshboardTool, args, true);
  }

  private accept(socket: Socket): void {
    socket.setEncoding('utf8');
    let buffered = '';
    socket.on('data', (chunk: string) => {
      buffered += chunk;
      let newline: number;
      while ((newline = buffered.indexOf('\n')) >= 0) {
        const line = buffered.slice(0, newline).trim();
        buffered = buffered.slice(newline + 1);
        if (!line) continue;
        let request: OrchestratorBridgeRequest;
        try {
          request = JSON.parse(line) as OrchestratorBridgeRequest;
        } catch {
          continue;
        }
        if (typeof request.id !== 'number') continue;
        void this.handle(request)
          .catch((error: Error) => fail(`Seshboard could not do that: ${error.message}`))
          .then((result) => !socket.destroyed && socket.write(`${JSON.stringify({ id: request.id, result })}\n`));
      }
    });
    socket.on('error', (error) => this.deps.log('warn', `Orchestrator tools: ${error.message}`));
  }

  close(): void {
    this.server?.close();
    this.server = null;
    if (this.socketDir) rmSync(this.socketDir, { recursive: true, force: true });
    this.socketDir = null;
  }
}
