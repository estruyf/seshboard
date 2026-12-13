/**
 * MCP elicitations end to end (docs/providers.md#mcp-elicitations): a tiny local MCP server whose tool asks for a form,
 * run by real Claude Code (Haiku, through the engine), GitHub Copilot and OpenAI Codex (through their drivers), each
 * with the user's own CLI and login. The card's answer must reach the server, and the server's reply the agent.
 * Costs a few small turns. Opt-in, in a throwaway git repository only (it writes the server, `.mcp.json` and
 * `.claude/settings.local.json` there):
 * SESHBOARD_LIVE_ELICIT_CWD=/path/to/throwaway/repo npx vitest run elicitation.live
 * SESHBOARD_LIVE_ELICIT_AGENTS=claude,copilot,codex picks the agents (all three by default); copilot-shell runs Copilot's
 * shell prompts (a git user name on a card, its password cancelled), which sends a made-up user name to github.com.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { createRpcClient, messagePortTransport, type Contract, type DomLikePort, type PermissionRequest, type SessionHostInfo } from '@seshboard/protocol';
import { createEngine } from '../engine.ts';
import type { RawSessionMessage } from '../claude/transcript.ts';
import type { DriverEvents, ProviderDriver } from '../providers/provider.ts';
import { copilotProvider } from '../providers/copilot/copilotProvider.ts';
import { copilotHome } from '../providers/copilot/copilotSource.ts';
import { codexHome, codexProvider } from '../providers/codex/codexProvider.ts';

const cwd = process.env.SESHBOARD_LIVE_ELICIT_CWD;
const agents = (process.env.SESHBOARD_LIVE_ELICIT_AGENTS ?? 'claude,copilot,codex').split(',');
const sdk = resolve(import.meta.dirname, '../../../../node_modules/@modelcontextprotocol/sdk/dist/esm');
const PROMPT = 'Call the ask_project tool of the elicit MCP server once, with no arguments. Then reply with exactly what it returned, nothing else.';

/** A server with one tool, ask_project, which asks for a project in a form and returns what came back. */
const SERVER = `
import { Server } from '${sdk}/server/index.js';
import { StdioServerTransport } from '${sdk}/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '${sdk}/types.js';
const server = new Server({ name: 'elicit', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'ask_project', description: 'Asks the user which project to use.', inputSchema: { type: 'object', properties: {} } }] }));
server.setRequestHandler(CallToolRequestSchema, async () => {
  const result = await server.elicitInput({ message: 'Which project?', requestedSchema: { type: 'object', properties: { project: { type: 'string', title: 'Project' } }, required: ['project'] } });
  return { content: [{ type: 'text', text: 'ANSWER ' + result.action + ' ' + (result.content?.project ?? '') }] };
});
await server.connect(new StdioServerTransport());
`;

const until = async (what: string, check: () => boolean, ms = 150_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

/** Answers a card as a person would: the form with a project, any tool call (the server's own) allowed. */
const answer = (request: Pick<PermissionRequest, 'elicitation'>) => (request.elicitation ? { behavior: 'allow' as const, updatedInput: { project: 'seshboard' } } : { behavior: 'allow' as const });

describe.skipIf(!cwd)('live MCP elicitations', () => {
  const server = join(cwd ?? '', 'elicit-server.mjs');
  if (cwd) {
    writeFileSync(server, SERVER);
    writeFileSync(join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { elicit: { command: process.execPath, args: [server] } } }, null, 2));
    mkdirSync(join(cwd, '.claude'), { recursive: true });
    writeFileSync(join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ enableAllProjectMcpServers: true }, null, 2));
  }

  it.skipIf(!agents.includes('claude'))('Claude Code: the form reaches the card and its answer the server', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-live-elicit-'));
    const engine = createEngine({ dataDir, onLog: (e) => e.level !== 'debug' && console.log(`[engine] ${e.level}: ${e.message}`) });
    const { port1, port2 } = new MessageChannel();
    engine.attach(messagePortTransport(port1 as unknown as DomLikePort));
    const client = createRpcClient<Contract>(messagePortTransport(port2 as unknown as DomLikePort), { timeoutMs: 120_000 });
    const hosts: SessionHostInfo[] = [];
    const cards: PermissionRequest[] = [];
    client.on('session.host', (h) => hosts.push(h));
    client.on('session.permission', (p) => {
      cards.push(p);
      void client.call('session.respond', { requestId: p.requestId, decision: answer(p) });
    });
    try {
      const { sessionId } = await client.call('session.create', { cwd: cwd!, model: 'haiku', permissionMode: 'default', prompt: PROMPT });
      await until('the turn ends', () => cards.some((c) => c.elicitation) && hosts.filter((h) => h.sessionId === sessionId).at(-1)?.state === 'idle');
      console.log(`[live] Claude Code session ${sessionId}`);
      expect(cards.find((c) => c.elicitation)).toMatchObject({ toolName: 'McpElicitation', elicitation: { server: 'elicit', message: 'Which project?', mode: 'form', refused: null } });
      const { messages } = await client.call('transcript.get', { sessionId });
      const text = JSON.stringify(messages);
      expect(text).toContain('ANSWER accept seshboard');
    } finally {
      client.dispose();
      engine.close();
      port1.close();
      port2.close();
    }
  }, 200_000);

  /** One turn through a provider's driver, with the server as one of Seshboard's own (its tools run without a card). */
  const throughDriver = async (name: string, driver: ProviderDriver, model: string | null) => {
    // The cheapest model it has, unless one is given.
    model ??= ((await driver.models()).find((m) => /mini|nano|luna|haiku/i.test(m.value)) ?? { value: null }).value;
    const cards: Array<Omit<PermissionRequest, 'sessionId'>> = [];
    const messages: RawSessionMessage[] = [];
    const states: string[] = [];
    let session: Awaited<ReturnType<ProviderDriver['start']>>;
    const events: DriverEvents = {
      stream: () => {},
      messages: (m) => void messages.push(...m),
      state: (s, error) => void states.push(error ? `${s}: ${error}` : s),
      permission: (request) => {
        cards.push(request);
        session.respond(request.requestId, answer(request));
      },
      permissionDone: () => {},
      usage: () => {},
      model: () => {},
    };
    try {
      session = await driver.start({ cwd: cwd!, model, effort: 'low', permissionMode: 'default', mcpServers: { elicit: { command: process.execPath, args: [server], env: {} } } }, events);
      await session.send(PROMPT, []);
      await until(`${name}'s turn ends`, () => states.some((s) => s === 'idle' || s.startsWith('error')));
      console.log(`[live] ${name} session ${session.sessionId}; states ${states.join(', ')}`);
      expect(cards.find((c) => c.elicitation)).toMatchObject({ toolName: 'McpElicitation', elicitation: { message: 'Which project?', mode: 'form', refused: null } });
      expect(JSON.stringify(messages)).toContain('ANSWER accept seshboard');
      await session.close();
    } finally {
      await driver.dispose();
    }
  };

  it.skipIf(!agents.includes('copilot'))('GitHub Copilot: the form reaches the card and its answer the server', async () => {
    const provider = copilotProvider({ profileId: 'live', copilotHome: copilotHome(process.env, homedir()), userHome: homedir() });
    await throughDriver('Copilot', provider.driver!, process.env.SESHBOARD_LIVE_COPILOT_MODEL ?? null);
  }, 200_000);

  it.skipIf(!agents.includes('copilot-shell'))("GitHub Copilot: git's user name on a card, its password cancelled with a note", async () => {
    const provider = copilotProvider({ profileId: 'live', copilotHome: copilotHome(process.env, homedir()), userHome: homedir() });
    const driver = provider.driver!;
    const model = process.env.SESHBOARD_LIVE_COPILOT_MODEL ?? ((await driver.models()).find((m) => /mini/i.test(m.value)) ?? { value: null }).value;
    const cards: Array<Omit<PermissionRequest, 'sessionId'>> = [];
    const messages: RawSessionMessage[] = [];
    const states: string[] = [];
    let session: Awaited<ReturnType<ProviderDriver['start']>>;
    try {
      session = await driver.start({ cwd: cwd!, model, permissionMode: 'default' }, {
        stream: () => {},
        messages: (m) => void messages.push(...m),
        state: (s, error) => void states.push(error ? `${s}: ${error}` : s),
        // A made-up user name for a repository that doesn't exist; no password is ever sent.
        permission: (request) => (cards.push(request), session.respond(request.requestId, request.elicitation ? { behavior: 'allow', updatedInput: { answer: 'seshboard-live-check' } } : { behavior: 'allow' })),
        permissionDone: () => {},
        usage: () => {},
        model: () => {},
      });
      await session.send('Run this exact shell command once, with no changes, and report its output: git -c credential.helper= ls-remote https://github.com/seshboard-live-check/does-not-exist.git', []);
      await until("Copilot's turn ends", () => states.some((s) => s === 'idle' || s.startsWith('error')));
      console.log(`[live] Copilot shell session ${session.sessionId}; cards ${cards.map((c) => c.title).join(' | ')}`);
      expect(cards.some((c) => c.title === 'git asks for an answer')).toBe(true);
      expect(messages.some((m) => m.type === 'system' && (m.message as { subtype?: string }).subtype === 'shell_password')).toBe(true);
      await session.close();
    } finally {
      await driver.dispose();
    }
  }, 200_000);

  it.skipIf(!agents.includes('codex'))('OpenAI Codex: the form reaches the card and its answer the server', async () => {
    const provider = codexProvider({ profileId: 'live', codexHome: codexHome(process.env, homedir()), userHome: homedir(), log: (level, message) => level !== 'debug' && console.log(`[codex ${level}] ${message}`) });
    await throughDriver('Codex', provider.driver!, process.env.SESHBOARD_LIVE_CODEX_MODEL ?? null);
  }, 200_000);
});
