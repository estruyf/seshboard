import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BROWSER_SOCKET_ENV, BROWSER_TOKEN_ENV, BROWSER_TOOLS, SharedTabAction, blockedResult, browserAccess, siteLabel, type BrowserAnswer, type BrowserAsk, type BrowserBridgeRequest, type BrowserTool, type BrowserToolRequest, type BrowserToolResult } from '@seshboard/protocol';
import type { McpStdioServer } from '../providers/provider.ts';
import type { SharedTabs } from '../companion/sharedTabs.ts';

/*
 * The engine's side of the browser tools (docs/browser.md, Agents in the browser). Every agent Seshboard runs (Claude
 * Code, Copilot, Codex) starts the same `browser` MCP server, with this socket's path and a token for its session.
 * Each call comes here: a page on this computer or a site the project allows runs at once; any other site asks you in
 * Seshboard first, whatever the agent. evaluate and network need Allow scripts in pages, and ask on a card of their
 * own for a site that isn't on this computer (`browserAccess`). Main then drives the page (`run`).
 */

export interface BrowserBridgeDeps {
  sharedTabs?(): SharedTabs | undefined;
  /** Drives the session's page (main). */
  run(request: BrowserToolRequest): Promise<BrowserToolResult>;
  /**
   * `open`'s browser profile (docs/browser.md, Browser profiles), by the name the agent gave, among the ones the
   * session's project can use: its id and name (null for the Default one), or why there is none. Left out: Default only.
   */
  profile?(sessionId: string, name: string | null): { id: string | null; name: string | null } | { error: string };
  /**
   * The address a call works on (the one `open` loads, else the session's page; null with no page) and the browser
   * profile it acts in (its name, null for the Default one).
   */
  where(sessionId: string, tool: BrowserTool, args: Record<string, unknown>): Promise<{ url: string | null; profile: string | null; target?: string | null }>;
  /** The sites the session's project allows, for the tools and for scripts; `project` is false outside an added project. */
  sites(sessionId: string): { sites: readonly string[]; scriptSites: readonly string[]; project: boolean };
  /** Agents may use the browser, now: off, every tool is refused, also in sessions that started with them. */
  enabled(): boolean;
  /** Settings › Browser › Allow scripts in pages, now: every session lists evaluate and network, and off, they are refused. */
  scripts(): boolean;
  /** Someone on another computer took over the session's page (docs/remote-access.md): no call reaches it, not even one that only reads. */
  takenOver(sessionId: string): boolean;
  /** Asks you in the session's permission card: to use a site, or to run scripts on it. */
  ask(sessionId: string, ask: BrowserAsk): Promise<BrowserAnswer>;
  /** "Always allow": the session's project keeps the site, for the tools or for scripts. */
  keep(sessionId: string, kind: BrowserAsk['kind'], site: string): void;
  /** The sites allowed for a session changed. */
  allowedChanged?(sessionId: string): void;
  log(level: 'info' | 'warn' | 'error', message: string): void;
  /** Tests: where the socket goes. Defaults to the system's temporary folder (a named pipe on Windows). */
  socketParent?: string;
}

/** The agent doesn't wait: it hears why, and what to do instead. */
const TAKEN_OVER = 'The user took over this page and works in it now, so the tools for the Browser panel are off until they give it back. Do not try again in a loop. Go on without the page, or tell the user what you need and end your turn.';

const fail = (text: string): BrowserToolResult => ({ text, error: true });

export class BrowserBridge {
  private server: Server | null = null;
  private listening: Promise<string> | null = null;
  private socketDir: string | null = null;
  /** Each token's session, read when a call comes: a fork changes it, and a pre-warmed process learns it late. */
  private readonly tokens = new Map<string, () => string | null>();
  /**
   * "Allow for this session": each session's sites, for the tools and for scripts. In memory only, so an engine
   * restart forgets them; a session's next card asks again.
   */
  private readonly sessionAllowed = new Map<string, { site: Set<string>; scripts: Set<string> }>();

  constructor(private readonly deps: BrowserBridgeDeps) {}

  /** Starts listening, once; the socket's path. */
  private start(): Promise<string> {
    this.listening ??= new Promise((resolve, reject) => {
      const windows = process.platform === 'win32';
      let socketPath: string;
      if (windows) socketPath = `\\\\.\\pipe\\seshboard-browser-${randomBytes(16).toString('hex')}`;
      else {
        this.socketDir = mkdtempSync(join(this.deps.socketParent ?? tmpdir(), 'seshboard-'));
        socketPath = join(this.socketDir, 'browser.sock');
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
   * The `browser` server for one agent process: `base` (Seshboard's binary and the server's script, from main) with
   * the socket and a token of its own. `sessionId` says whose page its calls drive.
   */
  async serverFor(base: McpStdioServer, sessionId: () => string | null): Promise<McpStdioServer> {
    const socket = await this.start();
    const token = randomUUID();
    this.tokens.set(token, sessionId);
    return { command: base.command, args: [...base.args], env: { ...base.env, [BROWSER_SOCKET_ENV]: socket, [BROWSER_TOKEN_ENV]: token } };
  }

  /** One call: whose session, which site, then the page. Public for tests. */
  async handle(request: BrowserBridgeRequest): Promise<BrowserToolResult> {
    const sessionId = this.tokens.get(request.token)?.() ?? null;
    if (!sessionId) return fail('These browser tools are not tied to a session in Seshboard.');
    if (!(BROWSER_TOOLS as readonly string[]).includes(request.tool)) return fail(`No browser tool called ${request.tool}.`);
    const tool = request.tool as BrowserTool;
    // Before the other checks: with the browser off, that is what the agent and the conversation's card should say.
    if (!this.deps.enabled()) return blockedResult('browser-off');
    // `profileId` and `profileName` are the bridge's own, never the agent's: it names a profile, the bridge finds it.
    const { profileId: _id, profileName: _name, ...given } = request.args && typeof request.args === 'object' ? request.args : {};
    let args: Record<string, unknown> = given;
    // Tabs shared through the extension are other pages.
    const takenOver = () => !tool.startsWith('shared_') && !('sharedTab' in given) && this.deps.takenOver(sessionId);
    if (takenOver()) return fail(TAKEN_OVER);
    if (tool === 'open' && !('sharedTab' in given)) {
      const named = typeof given.profile === 'string' ? given.profile : null;
      const found = this.deps.profile ? this.deps.profile(sessionId, named) : { id: null, name: null };
      if ('error' in found) return fail(found.error);
      args = { ...given, profileId: found.id, profileName: found.name };
    }
    const tabs = this.deps.sharedTabs?.();
    if (tool === 'shared_tabs') return { text: JSON.stringify(tabs?.list(sessionId) ?? []) };
    const shared = 'sharedTab' in given;
    if ((tool === 'shared_script' || tool === 'shared_network') && !shared) return fail('Choose a Full control tab ID from shared_tabs.');
    if (tool === 'evaluate' && shared) return fail('Use shared_script for a tab shared through the extension.');
    const available = shared ? tabs?.list(sessionId) ?? [] : [];
    let tab = available.find(({ id }) => id === given.sharedTab);
    if (!tab && (tool === 'read' || tool === 'snapshot') && typeof given.sharedTab === 'string') {
      const host = given.sharedTab.trim().toLowerCase().replace(/^www\./, '');
      const matches = available.filter(({ origin }) => new URL(origin).host.replace(/^www\./, '') === host);
      if (matches.length > 1) return fail('Several shared tabs match this site. Call shared_tabs and use the specific tab ID.');
      tab = matches[0];
    }
    if (shared && !tab) return fail('This tab is not shared with this session. Call shared_tabs or ask the user to share the existing tab with this session. Do not open another copy.');
    let action: SharedTabAction | { tool: 'open'; url: string } | undefined;
    if (tab && tool !== 'read' && tool !== 'snapshot') {
      if (tab.mode !== 'control') return fail('This tab is read-only. The user must share it with Full control to allow actions.');
      if (tool === 'open') {
        const url = typeof given.url === 'string' && URL.canParse(given.url) ? new URL(given.url) : null;
        if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 8192 || 'profile' in given) {
          return fail('Use an HTTP or HTTPS address without credentials or a browser profile.');
        }
        action = { tool: 'open', url: url.href };
      } else if (tool === 'shared_network') {
        const parsed = SharedTabAction.safeParse({ tool, filter: given.filter, get: given.get });
        if (!parsed.success || ('filter' in given && 'get' in given) || Object.keys(given).some((key) => !['sharedTab', 'get', 'filter'].includes(key))) {
          return fail('Use a shared tab ID with either a filter or a GET address.');
        }
        if ('get' in given) {
          const url = typeof given.get === 'string' && URL.canParse(given.get, tab.origin) ? new URL(given.get, tab.origin) : null;
          if (!url || !['http:', 'https:'].includes(url.protocol) || url.origin !== tab.origin || url.username || url.password || url.href.length > 2048) return fail('Use an address on the shared origin without credentials.');
          action = { tool, get: url.href };
        } else action = parsed.data;
      } else if (tool === 'shared_script') {
        const parsed = SharedTabAction.safeParse({ tool: 'evaluate', script: given.script });
        if (!parsed.success || 'offset' in given) return fail('Use a script of 1 to 20,000 characters without an offset for a shared tab.');
        action = parsed.data;
      } else {
        const parsed = SharedTabAction.safeParse({ ...given, tool });
        if (!parsed.success) return fail('Shared tabs support open, click with a ref, type with a ref and text, or press with a key.');
        action = parsed.data;
      }
    }
    const where = tab ? { url: action?.tool === 'open' ? action.url : tab.origin, profile: 'Shared browser tab', target: null } : await this.deps.where(sessionId, tool, args);
    const { sites, scriptSites, project } = this.deps.sites(sessionId);
    const ours = this.sessionAllowed.get(sessionId);
    const access = browserAccess({ tool, url: where.url, scripts: this.deps.scripts(), sites, scriptSites, sessionSites: [...(ours?.site ?? [])], sessionScriptSites: [...(ours?.scripts ?? [])] });
    if ('blocked' in access) return blockedResult(access.blocked);
    if ('ask' in access) {
      const answer = await this.deps.ask(sessionId, { kind: access.ask, site: access.site, tool, input: given, profile: where.profile, ...(where.target ? { target: where.target } : {}), project });
      if (answer === 'deny') {
        return fail(
          access.ask === 'scripts'
            ? `The user did not allow scripts on ${siteLabel(access.site)}. Use read, snapshot and the other tools there, or ask them to allow scripts in Seshboard.`
            : `The user did not allow ${siteLabel(access.site)}. Work on pages on this computer, or ask them to allow the site in Seshboard.`,
        );
      }
      if (answer === 'session') this.allowForSession(sessionId, access.ask, access.site);
      // Outside an added project there is nothing to keep it in: it counts for this session.
      if (answer === 'always') project ? this.deps.keep(sessionId, access.ask, access.site) : this.allowForSession(sessionId, access.ask, access.site);
    }
    if (tab && tabs) {
      if (action) return tabs.run(sessionId, tab.id, action);
      if (tool !== 'read' && tool !== 'snapshot') return fail('Unsupported shared tab action.');
      const offset = given.offset ?? 0;
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) return fail('Use a non-negative integer offset.');
      return tabs.run(sessionId, tab.id, { tool, offset });
    }
    // Taken over while the card waited for you.
    if (takenOver()) return fail(TAKEN_OVER);
    const result = await this.deps.run({ sessionId, tool, args });
    // Or while it ran: a script or a picture could hold what they type there.
    return takenOver() ? fail(TAKEN_OVER) : result;
  }

  private allowForSession(sessionId: string, kind: BrowserAsk['kind'], site: string): void {
    const ours = this.sessionAllowed.get(sessionId) ?? { site: new Set<string>(), scripts: new Set<string>() };
    (kind === 'scripts' ? ours.scripts : ours.site).add(site);
    this.sessionAllowed.set(sessionId, ours);
    this.deps.allowedChanged?.(sessionId);
  }

  /** The sites allowed for this session only, for the Access panel. */
  allowedFor(sessionId: string): { sites: string[]; scriptSites: string[] } {
    const ours = this.sessionAllowed.get(sessionId);
    return { sites: [...(ours?.site ?? [])], scriptSites: [...(ours?.scripts ?? [])] };
  }

  /** Takes a site back from this session: its next call there asks again. */
  forget(sessionId: string, kind: BrowserAsk['kind'], site: string): void {
    const ours = this.sessionAllowed.get(sessionId);
    if ((kind === 'scripts' ? ours?.scripts : ours?.site)?.delete(site)) this.deps.allowedChanged?.(sessionId);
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
        let request: BrowserBridgeRequest;
        try {
          request = JSON.parse(line) as BrowserBridgeRequest;
        } catch {
          continue;
        }
        if (typeof request.id !== 'number') continue;
        void this.handle(request)
          .catch((error: Error) => fail(`The browser could not do that: ${error.message}`))
          .then((result) => !socket.destroyed && socket.write(`${JSON.stringify({ id: request.id, result })}\n`));
      }
    });
    socket.on('error', (error) => this.deps.log('warn', `Browser tools: ${error.message}`));
  }

  close(): void {
    this.server?.close();
    this.server = null;
    if (this.socketDir) rmSync(this.socketDir, { recursive: true, force: true });
    this.socketDir = null;
  }
}
