import type { DatabaseSync } from 'node:sqlite';
import {
  AGENT_COMPUTER_METHODS,
  REMOTE_FEATURE_ACCESS,
  REMOTE_FEATURE_SEND_REOPENS,
  REMOTE_FEATURE_SERVERS,
  REMOTE_FEATURE_TERMINALS,
  REMOTE_FEATURE_SET_MINE,
  REMOTE_FEATURE_AGENTS_PEER,
  fromBase64Url,
  type AgentLevel,
  keyPairFromSecret,
  parseRemoteLink,
  COMPUTER_CALL_MS,
  REMOTE_DESKTOP_ORIGIN,
  REMOTE_FEATURE_UPDATE,
  remoteContract,
  RpcError,
  type RemoteAppUpdate,
  type Computer,
  type ComputerAccess,
  type ForwardedServer,
  type RemoteStreamRequest,
  type SessionServer,
  type TerminalInfo,
  type ComputerColor,
  type ComputerNotify,
  type RemoteSession,
  type RemoteSessions,
  type ComputerEvent,
  type ComputerMethod,
  type ComputerPairing,
  type ComputersStatus,
  type MethodName,
  type ParamsOf,
  type RemoteContract,
  type ResultOf,
  type KeyPair,
  unreadableLine,
} from '@seshboard/protocol';
import { checkEvent, checkResult, checkServers, type CheckedData } from './computerData.ts';
import { ComputerLink, dialWebSocket, LinkError, pairComputer, type Dial, type LinkFailure, type LinkState } from './computerLink.ts';
import { ComputerPages } from './computerPages.ts';
import { ComputerTerminals, terminalHere, terminalsHere } from './computerTerminals.ts';
import { PortForwards } from './portForwards.ts';
import { ComputerStore, shownName, type PairedComputer } from './computerStore.ts';
import { computerName } from './computerName.ts';
import { AgentAccess } from './agentAccess.ts';
import { RemoteReadState } from './remoteReadState.ts';
import type { CantSend } from './remoteView.ts';
import { CLOSE } from './remoteServer.ts';

export interface ComputerHubOptions {
  db: DatabaseSync;
  /** A pairing asked to pair back finished (`add` with `pairBack`): the engine asks that computer once it is connected. */
  onPaired?(computerId: string): void;
  /** This computer's Remote key, so a computer can say which of its paired devices this one is (#419). Null while Remote is off. */
  engineKey?(): string | null;
  /** The port Remote listens on here, which no server of a session there gets (`PortForwards`). */
  remotePort?(): number | null;
  /**
   * This app's device key, which main keeps in the system's keychain: one key for every computer it pairs with, as
   * an SSH key. Asked for only once a computer is paired or pairing starts; null when the keychain can't be used.
   */
  deviceKey(): Promise<Uint8Array | null>;
  /** What the other computer calls this one (tests pass their own). */
  computerName?: () => string;
  /** Opens sockets (tests pass their own); `ws` with `REMOTE_DESKTOP_ORIGIN` by default. */
  dial?: Dial;
  onStatus(status: ComputersStatus): void;
  onEvent(event: ComputerEvent): void;
  log(level: 'info' | 'warn' | 'error', message: string): void;
  now?: () => number;
  /** How long after a failed `access.get` it is asked again (tests pass their own). */
  accessRetryMs?: number;
}

/**
 * Other computers: the computers this app paired with, as a phone pairs with them, and a connection to each
 * (docs/remote-access.md). The app's windows see their sessions through `call` and the events passed on.
 */
export class ComputerHub {
  private readonly store: ComputerStore;
  /** What agents here may do on each computer (#419, `agent_access`, direction `out`). */
  private readonly agentAccess: AgentAccess;
  private readonly dial: Dial;
  private readonly links = new Map<string, LinkEntry>();
  /** Which of their sessions are unread here, on top of what each computer says (`RemoteReadState`). */
  private readonly readState = new RemoteReadState();
  private pairing: ComputerPairing = null;
  private pairingAbort: AbortController | null = null;
  private device: KeyPair | null = null;
  private stopped = false;
  /** Dev servers of sessions there, on this computer's `localhost` (#551). */
  private readonly forwards = new PortForwards({
    list: (id, sessionId) => this.sessionServers(id, sessionId),
    open: async (id, sessionId, port) => this.linkOf(id).openStream({ kind: 'server', sessionId, port } satisfies RemoteStreamRequest),
    log: (level, message) => this.options.log(level, message),
    ownPort: () => this.options.remotePort?.() ?? null,
  });
  /** The windows' views of terminals there (#551). */
  readonly terminals = new ComputerTerminals({ open: async (id, request) => this.linkOf(id).openStream(request) });
  /** The windows that watch an agent's page there. */
  readonly pages = new ComputerPages({ open: async (id, request) => this.linkOf(id).openStream(request) });

  constructor(private readonly options: ComputerHubOptions) {
    this.store = new ComputerStore(options.db, options.now);
    this.agentAccess = new AgentAccess(options.db);
    this.dial = options.dial ?? dialWebSocket({ origin: REMOTE_DESKTOP_ORIGIN });
  }

  /** Connects to every paired computer. The keychain is only asked when there is one. */
  async start(): Promise<void> {
    const computers = this.store.list();
    if (!computers.length) return;
    const device = await this.deviceKey();
    if (!device || this.stopped) return;
    for (const computer of computers) this.connect(computer, device);
    this.changed();
  }

  stop(): void {
    this.stopped = true;
    this.pairingAbort?.abort();
    this.forwards.stop();
    this.terminals.stop();
    this.pages.stop();
    for (const { link } of this.links.values()) link.stop();
    this.links.clear();
  }

  /** The id of the paired computer with this Remote key (base64url), for a link another computer made (#419); null when none. */
  idByEngineKey(engineKey: string): { id: string; deviceId: string } | null {
    const key = fromBase64Url(engineKey);
    const computer = key ? this.store.find(key) : null;
    return computer ? { id: computer.id, deviceId: computer.deviceId } : null;
  }

  status(): ComputersStatus {
    return { available: true, computers: this.store.list().map((computer) => this.view(computer)), pairing: this.pairing };
  }

  /**
   * A link copied from another computer: a pair link (Pair a phone, Copy link) starts pairing, which goes on after
   * this returns (`computers.changed` has the code, then the computer or why it failed); a connect link (Show the
   * address to paired phones) moves a paired computer to its new address.
   */
  async add(text: string, options: { pairBack?: boolean } = {}): Promise<void> {
    const hash = text.indexOf('#');
    const link = parseRemoteLink(hash >= 0 ? text.slice(hash + 1) : text);
    if (!link) throw new RpcError('INVALID_LINK', 'That isn’t a link from Seshboard. On the other computer, click Pair a phone in Settings › Remote, then Copy link.');
    if (link.kind === 'connect') {
      const known = this.store.find(link.enginePublicKey);
      if (!known) throw new RpcError('NOT_PAIRED', 'This computer isn’t paired yet. Copy the link from Pair a phone on it instead.');
      this.store.setAddress(known.id, link.address);
      this.links.get(known.id)?.link.setAddress(link.address);
      this.changed();
      return;
    }
    const device = await this.deviceKey();
    if (!device) throw new RpcError('UNAVAILABLE', 'Seshboard can’t keep a key in this computer’s keychain, so it can’t pair with another computer.');
    this.pairingAbort?.abort();
    const abort = new AbortController();
    this.pairingAbort = abort;
    this.setPairing({ state: 'connecting', code: null, message: null });
    pairComputer({
      link,
      device,
      name: (this.options.computerName ?? computerName)(),
      dial: this.dial,
      signal: abort.signal,
      onCode: (code) => !abort.signal.aborted && this.setPairing({ state: 'waiting', code, message: null }),
    }).then(
      ({ deviceId }) => {
        if (abort.signal.aborted || this.stopped) return;
        this.pairingAbort = null;
        const computer = this.store.add({ name: new URL(link.address).hostname, enginePublicKey: link.enginePublicKey, address: link.address, deviceId });
        this.options.log('info', `Other computers: paired with ${link.address}`);
        // Pairings are kept by the other computer's key, so pairing it again after its Remote key changed (the rename to
        // Seshboard made a new one) added a second entry. The old one dialed the old key forever, which there counts
        // against this network's address. The same address with another key is that computer: it replaces the old one.
        for (const earlier of this.store.list()) {
          if (earlier.id === computer.id || !sameAddress(earlier.address, link.address)) continue;
          this.links.get(earlier.id)?.link.stop();
          this.links.delete(earlier.id);
          this.forwards.end(earlier.id);
          this.store.remove(earlier.id);
          this.options.log('info', `Other computers: replaced the earlier pairing with ${earlier.address}, made for its old key`);
        }
        this.links.get(computer.id)?.link.stop();
        this.links.delete(computer.id);
        this.pairing = null;
        // Paired: it can be asked to pair back once it is connected (#419 phase 4).
        if (options.pairBack) this.options.onPaired?.(computer.id);
        this.connect(computer, device);
        this.changed();
      },
      (error: unknown) => {
        if (abort.signal.aborted || this.stopped) return;
        this.pairingAbort = null;
        this.setPairing({ state: 'failed', code: null, message: pairingMessage(error) });
      },
    );
  }

  /**
   * Another computer that paired with this one asks to be paired back (`pair.back`, #419 phase 4): pairs with its link,
   * unless that computer is here already. Allow is still clicked there.
   */
  async pairBack(text: string): Promise<boolean> {
    const hash = text.indexOf('#');
    const link = parseRemoteLink(hash >= 0 ? text.slice(hash + 1) : text);
    if (link?.kind === 'pair' && this.store.find(link.enginePublicKey)) return false;
    await this.add(text);
    return true;
  }

  /** Stops pairing, or clears what a failed one said. */
  cancelPairing(): void {
    this.pairingAbort?.abort();
    this.pairingAbort = null;
    if (this.pairing) this.setPairing(null);
  }

  /** Forgets a computer here. It keeps this one in its list until you revoke it there. */
  forget(id: string): void {
    this.links.get(id)?.link.stop();
    this.links.delete(id);
    this.forwards.end(id);
    this.terminals.end(id);
    this.pages.end(id);
    this.agentAccess.remove('out', id);
    this.readState.forget(id);
    if (this.store.remove(id)) this.changed();
  }

  /** Names or colours a computer here only, or picks which of its notifications show; an empty name goes back to its own. */
  update(id: string, changes: { name?: string; color?: ComputerColor; notify?: ComputerNotify; agents?: AgentLevel }): void {
    const computer = this.store.list().find((c) => c.id === id);
    if (!computer) throw new RpcError('NOT_FOUND', 'This computer isn’t paired');
    if (changes.name !== undefined) this.store.setLabel(id, changes.name.trim() === computer.name ? '' : changes.name);
    if (changes.color !== undefined) this.store.setColor(id, changes.color);
    if (changes.notify !== undefined) this.store.setNotify(id, changes.notify);
    if (changes.agents !== undefined) this.agentAccess.set('out', id, { ...this.agentAccess.get('out', id), level: changes.agents });
    this.changed();
  }

  /**
   * Adds a session there to mine here, or takes it out: someone else started it, but it works on your task. A sub-session
   * of one that is mine stays mine through its parent (`isMine`). That computer hears of it, so its own row names this one.
   */
  setMine(id: string, sessionId: string, mine: boolean): void {
    if (!this.store.list().some((c) => c.id === id)) throw new RpcError('NOT_FOUND', 'This computer isn’t paired');
    if (mine ? this.store.addMine(id, sessionId) : this.store.dropMine(id, sessionId)) this.changed();
    const entry = this.links.get(id);
    // shortcut: a computer that is away (or older) never hears of it, keep it for its next connection when that is missed.
    if (entry?.state.kind !== 'connected' || !entry.state.features.includes(REMOTE_FEATURE_SET_MINE)) return;
    entry.link.call('session.setMine', { sessionId, mine }).catch((error: Error) => {
      if (!this.stopped) this.options.log('warn', `Other computers: couldn't tell ${this.nameOf(id)} whose session it is: ${error.message}`);
    });
  }

  /**
   * What this computer last heard of a session on a paired one: the computer's name, whether it is away now, and the
   * session as its last list had it (kept while the computer is away, so it is the last state it had), with whether one
   * of its prompts was open. The session is null when no list here had it; the whole is null for a computer not paired.
   * `cantSend`: why it can't take a message from here now, such as one in Done on a computer that doesn't reopen it.
   */
  lastSessionOf(id: string, sessionId: string): { computerName: string; offline: boolean; session: RemoteSession | null; asking: boolean; cantSend?: CantSend } | null {
    const entry = this.links.get(id);
    if (!entry) return null;
    const list = entry.seenList;
    const session = list?.sessions.find((s) => s.id === sessionId) ?? null;
    const cantSend = cantSendThere(entry.state, list ? { session } : null);
    return { computerName: this.nameOf(id), offline: entry.state.kind !== 'connected', session, asking: !!session && !!list?.prompts.some((p) => p.sessionId === sessionId), ...(cantSend ? { cantSend } : {}) };
  }

  retry(id: string): void {
    this.links.get(id)?.link.retryNow();
  }

  /** The dev servers a session there runs; `forward` also opens them on this computer (`PortForwards`). For a person's window only, never an agent. */
  servers(id: string, sessionId: string): Promise<ForwardedServer[]> {
    return this.forwards.servers(id, sessionId);
  }

  forward(id: string, sessionId: string): Promise<ForwardedServer[]> {
    return this.forwards.forward(id, sessionId);
  }

  unforward(id: string, sessionId: string): void {
    this.forwards.unforward(id, sessionId);
  }

  private async sessionServers(id: string, sessionId: string): Promise<SessionServer[]> {
    const servers = checkServers(await this.askUnread(id, 'servers.list', { sessionId }, REMOTE_FEATURE_SERVERS, 'open its dev servers here'));
    if (!servers) throw new RpcError('UNREADABLE', unreadableLine(this.nameOf(id), null));
    return servers;
  }

  /** The terminals of its sessions, with the ids this computer's windows use. For a person's window only, as everything below. */
  async listTerminals(id: string): Promise<TerminalInfo[]> {
    return terminalsHere(id, (await this.askTerminals(id, 'terminals.list', {})).terminals);
  }

  async openTerminal(id: string, sessionId: string, cols: number, rows: number): Promise<TerminalInfo> {
    return terminalHere(id, await this.askTerminals(id, 'terminals.open', { sessionId, cols, rows }));
  }

  async restartTerminal(id: string, terminalId: string): Promise<TerminalInfo> {
    return terminalHere(id, await this.askTerminals(id, 'terminals.restart', { id: terminalId }));
  }

  async endTerminal(id: string, terminalId: string, how: 'stop' | 'close'): Promise<void> {
    await this.askTerminals(id, `terminals.${how}`, { id: terminalId });
  }

  private askTerminals<M extends 'terminals.list' | 'terminals.open' | 'terminals.restart' | 'terminals.stop' | 'terminals.close'>(id: string, method: M, params: ParamsOf<RemoteContract, M>): Promise<ResultOf<RemoteContract, M>> {
    return this.ask(id, method, params, REMOTE_FEATURE_TERMINALS, 'use its terminals here');
  }

  /** A request the windows have no `computers.call` for, its answer checked. `to`: what an older Seshboard there has to be updated for. */
  private async ask<M extends MethodName<RemoteContract>>(id: string, method: M, params: ParamsOf<RemoteContract, M>, feature: string, to: string): Promise<ResultOf<RemoteContract, M>> {
    const parsed = remoteContract.requests[method].result.safeParse(await this.askUnread(id, method, params, feature, to));
    if (!parsed.success) throw new RpcError('UNREADABLE', unreadableLine(this.nameOf(id), null));
    return parsed.data as ResultOf<RemoteContract, M>;
  }

  private async askUnread<M extends MethodName<RemoteContract>>(id: string, method: M, params: ParamsOf<RemoteContract, M>, feature: string, to: string): Promise<unknown> {
    const link = this.linkOf(id);
    const { current } = link;
    if (current.kind === 'connected' && !current.features.includes(feature)) throw new RpcError('UNAVAILABLE', `Update Seshboard on ${this.nameOf(id)} to ${to}`);
    return link.call(method, params);
  }

  private linkOf(id: string): ComputerLink {
    const entry = this.links.get(id);
    if (!entry) throw new RpcError('NOT_FOUND', 'This computer isn’t paired');
    return entry.link;
  }

  /**
   * A request for an agent or companion here (the orchestrator's tools): only what those may ask (`AGENT_COMPUTER_METHODS`).
   * Answering a card there is a person's click in a window (`computers.call`), never an agent's.
   */
  async callForAgent(id: string, method: ComputerMethod, params: unknown): Promise<unknown> {
    if (!AGENT_COMPUTER_METHODS.has(method)) throw new RpcError('FORBIDDEN', 'Agents can’t do this on another computer. The user does it in Seshboard.');
    return this.call(id, method, params);
  }

  /** A request to a connected computer; it checks the params itself, and this one checks its answer. */
  async call(id: string, method: ComputerMethod, params: unknown): Promise<unknown> {
    const entry = this.links.get(id);
    if (!entry) throw new RpcError('NOT_FOUND', 'This computer isn’t paired');
    const result = await entry.link.call(method, params, COMPUTER_CALL_MS[method]);
    const checked = this.checked(id, entry, method, checkResult(method, result));
    if (!checked.ok) throw new RpcError('UNREADABLE', unreadableLine(this.nameOf(id), null));
    let value = checked.value;
    if (method === 'sessions.list') value = this.listed(id, entry, value as RemoteSessions);
    // A session started from here, or one acted on from here: mine (`isMine`), for the Mine filter and Only mine.
    const mine = mineOf(method, params, checked.value, entry.lastList);
    if (mine && this.store.addMine(id, mine)) this.changed();
    // A turn you started from here ends unread here, and opening or marking it here reads it (`RemoteReadState`).
    if (mine && TURNS_FROM_HERE.has(method)) this.readState.sent(id, mine, (this.options.now ?? Date.now)());
    const target = (params as { sessionId?: unknown } | null)?.sessionId;
    if (typeof target === 'string' && (method === 'session.markRead' || method === 'session.markUnread')) {
      if (method === 'session.markRead') this.readState.read(id, target);
      else this.readState.markUnread(id, target);
      // That computer may not list it again (it was read there already): the windows get the list as it is now here.
      if (entry.rawList) this.options.onEvent({ computerId: id, name: 'sessions.changed', payload: this.listed(id, entry, entry.rawList) as ComputerEvent['payload'] });
    }
    return value;
  }

  /**
   * Notes what a computer sent that this version can't read, for the line on its page and in the log. A session list
   * replaces what the last one said; anything else stays said until the computer connects again.
   */
  private checked(id: string, entry: LinkEntry, what: string, checked: CheckedData): CheckedData {
    const name = this.nameOf(id);
    if (!checked.ok) this.options.log('warn', `Other computers: ${name} sent ${what} this version can’t read (${checked.issue})`);
    else if (checked.dropped) this.options.log('warn', `Other computers: ${name} sent ${checked.dropped} entries in ${what} this version can’t read`);
    const before = entry.listProblem ?? entry.problem;
    if (what === 'sessions.list' || what === 'sessions.changed') entry.listProblem = !checked.ok ? unreadableLine(name, null) : checked.dropped ? unreadableLine(name, checked.dropped) : null;
    else if (!checked.ok) entry.problem = unreadableLine(name, null);
    if ((entry.listProblem ?? entry.problem) !== before) this.changed();
    return checked;
  }

  /** A computer's list as it came, kept, and as the windows get it: with the sessions unread here marked so. */
  private listed(id: string, entry: LinkEntry, list: RemoteSessions): RemoteSessions {
    entry.rawList = list;
    return (entry.lastList = entry.seenList = this.readState.apply(id, list));
  }

  private nameOf(id: string): string {
    const computer = this.store.list().find((c) => c.id === id);
    return computer ? shownName(computer) : '';
  }

  private async deviceKey(): Promise<KeyPair | null> {
    if (this.device) return this.device;
    const secret = await this.options.deviceKey();
    if (secret) this.device = keyPairFromSecret(secret);
    return this.device;
  }

  private connect(computer: PairedComputer, device: KeyPair): void {
    const entry: LinkEntry = {
      state: { kind: 'connecting' },
      lastSeen: null,
      problem: null,
      listProblem: null,
      update: null,
      access: null,
      link: new ComputerLink({
        address: computer.address,
        enginePublicKey: computer.enginePublicKey,
        device,
        dial: this.dial,
        ...(this.options.now ? { now: this.options.now } : {}),
        onState: (state) => {
          // Leaving a connection: when it was last there, for "Last seen 2h ago" while it is away.
          if (entry.state.kind === 'connected' && state.kind !== 'connected') entry.lastSeen = (this.options.now ?? Date.now)();
          entry.state = state;
          // Connected again: it may have been updated since.
          if (state.kind === 'connected') entry.problem = entry.listProblem = null;
          // Away: its list, its updater and what it allows are out of date; it sends them again when it is back.
          if (state.kind !== 'connected') {
            delete entry.lastList;
            entry.update = null;
            entry.access = null;
          }
          // Its updater, for Settings › Remote (`REMOTE_FEATURE_UPDATE`); `app.update.changed` keeps it current.
          if (state.kind === 'connected' && state.features.includes(REMOTE_FEATURE_UPDATE)) void this.readUpdate(computer.id, entry);
          if (state.kind === 'connected' && state.features.includes(REMOTE_FEATURE_ACCESS)) void this.readAccess(computer.id, entry);
          // Which of this computer's devices it is, and what each side lets agents do (#419): one tile in Settings › Remote.
          if (state.kind === 'connected') void this.readPeer(computer.id, entry);
          if (state.kind === 'connected' && state.name && state.name !== this.store.find(computer.enginePublicKey)?.name) this.store.setName(computer.id, state.name);
          if (state.kind === 'unpaired') this.options.log('info', `Other computers: ${computer.address} no longer knows this computer`);
          this.changed();
        },
        onEvent: (name, payload) => {
          const event = checkEvent(name, payload);
          const checked = event && this.checked(computer.id, entry, name, event);
          if (!checked?.ok) return;
          let value = checked.value;
          if (name === 'sessions.changed') value = this.listed(computer.id, entry, value as RemoteSessions);
          if (name === 'app.update.changed') {
            entry.update = value as RemoteAppUpdate;
            this.changed();
          }
          if (name === 'access.changed') {
            this.setAccess(entry, value as { access: ComputerAccess; browser?: boolean });
            if (entry.access !== 'full') this.forwards.end(computer.id);
            this.changed();
            this.retryStreams(computer.id, entry);
          }
          if (name === 'session.idChanged') {
            const { from, to } = value as { from: string; to: string };
            this.forwards.move(computer.id, from, to);
          }
          this.options.onEvent({ computerId: computer.id, name, payload: value as ComputerEvent['payload'] });
        },
      }),
    };
    this.links.set(computer.id, entry);
    entry.link.start();
  }

  private view(computer: PairedComputer): Computer {
    const entry = this.links.get(computer.id);
    const state = entry?.state ?? { kind: 'connecting' as const };
    const name = shownName(computer);
    const base = { id: computer.id, name, ownName: computer.name, renamed: computer.label !== null, color: computer.color, notify: computer.notify, agents: this.agentAccess.get('out', computer.id).level, mineHere: this.store.mineOn(computer.id), address: computer.address, pairedAt: computer.pairedAt, lastSeen: entry?.lastSeen ?? null, problem: entry?.listProblem ?? entry?.problem ?? null };
    switch (state.kind) {
      case 'connected':
        return { ...base, state: 'connected', message: null, retryAt: null, version: state.version, features: state.features, update: entry?.update ?? null, access: entry?.access ?? null, browser: entry?.browser ?? false, lastSeen: null, peer: entry?.peer ?? null };
      case 'connecting':
        return { ...base, state: 'connecting', message: null, retryAt: null, version: null, features: [], update: null, access: null, peer: entry?.peer ?? null };
      case 'offline':
        return { ...base, state: 'offline', message: offlineMessage(state.failure, name), retryAt: state.retryAt, version: null, features: [], update: null, access: null, peer: entry?.peer ?? null };
      case 'unpaired':
        return { ...base, state: 'unpaired', message: `${name} no longer knows this computer. Pair it again.`, retryAt: null, version: null, features: [], update: null, access: null, peer: null };
    }
  }

  /** What agents here may do on a paired computer, by this computer's own setting (`agent_access` `out`). */
  outLevel(id: string): AgentLevel {
    return this.agentAccess.get('out', id).level;
  }

  /** Asks every connected computer again what it allows (Settings › Remote opened): the other side may have changed it. */
  refreshPeers(): void {
    for (const [id, entry] of this.links) if (entry.state.kind === 'connected') void this.readPeer(id, entry);
  }

  /**
   * Asks a connected computer which of this computer's devices it is and what each side lets agents do (#419), by
   * this computer's Remote key. An older Seshboard (no `REMOTE_FEATURE_AGENTS_PEER`) is left without: it shows twice.
   */
  private async readPeer(id: string, entry: LinkEntry): Promise<void> {
    if (entry.state.kind !== 'connected' || !entry.state.features.includes(REMOTE_FEATURE_AGENTS_PEER)) return;
    const engineKey = this.options.engineKey?.() ?? null;
    try {
      const parsed = remoteContract.requests['agents.policy'].result.safeParse(await entry.link.call('agents.policy', engineKey ? { engineKey } : {}));
      if (!parsed.success || this.links.get(id) !== entry) return;
      const policy = parsed.data;
      const peer = { deviceId: policy.deviceId ?? null, in: policy.enabled ? policy.level : ('off' as const), out: policy.deviceId ? (policy.out ?? null) : null };
      if (JSON.stringify(peer) === JSON.stringify(entry.peer)) return;
      entry.peer = peer;
      this.changed();
    } catch (error) {
      if (this.stopped) return;
      this.options.log('warn', `Other computers: couldn't ask ${this.nameOf(id)} about agents: ${(error as Error).message}`);
    }
  }

  /** Asks a computer that was just connected for its updater. */
  private async readUpdate(id: string, entry: LinkEntry): Promise<void> {
    try {
      const parsed = remoteContract.requests['app.update.get'].result.safeParse(await entry.link.call('app.update.get', {}));
      if (!parsed.success || this.links.get(id) !== entry || entry.state.kind !== 'connected') return;
      entry.update = parsed.data.update;
      this.changed();
    } catch (error) {
      // Stopping closes the link, which fails this call: the store may be closed by now, and nobody is waiting.
      if (this.stopped) return;
      this.options.log('warn', `Other computers: couldn't read the updater of ${this.nameOf(id)}: ${(error as Error).message}`);
    }
  }

  /** The streams that wait for that computer try now. */
  private retryStreams(id: string, entry: LinkEntry): void {
    if (entry.access !== 'full') return;
    this.terminals.retry(id);
    this.pages.retry(id);
  }

  /** Asks a computer that was just connected what this one may do there (#551); `access.changed` keeps it current. */
  private async readAccess(id: string, entry: LinkEntry): Promise<void> {
    const { state } = entry;
    try {
      const parsed = remoteContract.requests['access.get'].result.safeParse(await entry.link.call('access.get', {}));
      if (!parsed.success || this.links.get(id) !== entry || entry.state.kind !== 'connected') return;
      this.setAccess(entry, parsed.data);
      this.changed();
      this.retryStreams(id, entry);
    } catch (error) {
      if (this.stopped) return;
      this.options.log('warn', `Other computers: couldn't ask ${this.nameOf(id)} what this computer may do there: ${(error as Error).message}`);
      // Asked again while this connection lasts: a new one asks by itself.
      const again = setTimeout(() => {
        if (!this.stopped && this.links.get(id) === entry && entry.state === state && entry.access === null) void this.readAccess(id, entry);
      }, this.options.accessRetryMs ?? 10_000);
      again.unref?.();
    }
  }

  private setAccess(entry: LinkEntry, { access, browser }: { access: ComputerAccess; browser?: boolean | undefined }): void {
    entry.access = access;
    entry.browser = access === 'full' && browser === true;
  }

  private setPairing(pairing: ComputerPairing): void {
    this.pairing = pairing;
    this.changed();
  }

  private changed(): void {
    if (!this.stopped) this.options.onStatus(this.status());
  }
}

interface LinkEntry {
  link: ComputerLink;
  state: LinkState;
  lastSeen: number | null;
  /** What it sent that this version can't read, other than its session list; until it connects again. */
  problem: string | null;
  /** What its last session list had that this version can't read. */
  listProblem: string | null;
  /** Its last session list: which session an answered prompt was for (`session.respond` only names the prompt). */
  lastList?: RemoteSessions;
  /** The same, kept while it is away: what a session there was like last (`lastSessionOf`). */
  seenList?: RemoteSessions;
  /** The last list as that computer sent it, before `RemoteReadState` (kept while it is away, as `seenList`). */
  rawList?: RemoteSessions;
  /** What it said about agents (`REMOTE_FEATURE_AGENTS_PEER`), kept while it is away. */
  peer?: Computer['peer'];
  /** Its updater, while connected (`REMOTE_FEATURE_UPDATE`). */
  update: RemoteAppUpdate | null;
  /** What it lets this computer do, while connected (`REMOTE_FEATURE_ACCESS`). */
  access: ComputerAccess | null;
  /** It shows this one the pages its agents open; read only while connected, as `access`. */
  browser?: boolean;
}

/**
 * Why a session on a paired computer can't take a message from here now; null when nothing says so. `listed`: what that
 * computer's last list had of it (null: no list yet). One that left the list is in Done there, which only a computer with
 * `REMOTE_FEATURE_SEND_REOPENS` reopens for a message.
 */
export function cantSendThere(state: LinkState, listed: { session: Pick<RemoteSession, 'readOnly'> | null } | null): CantSend | null {
  if (state.kind === 'unpaired') return 'unpaired';
  if (state.kind !== 'connected') return 'offline';
  if (listed?.session?.readOnly) return 'read-only';
  return listed && !listed.session && !state.features.includes(REMOTE_FEATURE_SEND_REOPENS) ? 'older' : null;
}

/** Two addresses of one computer's Remote: the same origin (`https://mac.example.com` and `…/`). */
export function sameAddress(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return a === b;
  }
}

/** Why a paired computer can't be reached, in a sentence that says what to do. */
export function offlineMessage(failure: LinkFailure, name: string): string {
  switch (failure.kind) {
    case 'timeout':
      return `${name} doesn’t answer. It may be asleep, or its tunnel stopped.`;
    case 'refused':
      return `Nothing answers at ${name}’s address. Check that Remote is on there. A quick tunnel gets a new address each time it starts.`;
    case 'http':
      if (failure.status === 403) return `${name} refused the connection. Update Seshboard there.`;
      if (failure.status === 429) return `Too many tries. Seshboard tries again shortly.`;
      return `${name}’s address answered with an error (HTTP ${failure.status}). Check its tunnel.`;
    case 'closed':
      if (failure.code === CLOSE.version) return `${name} runs another version of Remote. Update Seshboard on both computers.`;
      if (failure.code === CLOSE.tooMany) return `${name} turns this network away for a few minutes after refused attempts. Seshboard tries again shortly.`;
      return `${name} closed the connection.`;
    case 'dropped':
      return `Lost the connection to ${name}.`;
  }
}

/** Why pairing failed, in a sentence. */
export function pairingMessage(error: unknown): string {
  if (error instanceof RpcError) {
    if (error.code === 'DENIED') return 'The other computer didn’t allow this one.';
    if (error.code === 'TIMEOUT') return 'Nobody clicked Allow on the other computer in time.';
  }
  if (error instanceof LinkError) {
    const { failure } = error;
    if (failure.kind === 'closed' && failure.code === CLOSE.pairingClosed) return 'This link was used or has expired. On the other computer, click Pair a phone again and copy a new link.';
    if (failure.kind === 'closed' && failure.code === CLOSE.refused) return 'The other computer refused the link. Copy a new one.';
    if (failure.kind === 'closed' && failure.code === CLOSE.tooMany) return 'The other computer turns this network away for a few minutes after refused attempts. Click Unblock in Settings › Remote there, or try again later.';
    if (failure.kind === 'http' && failure.status === 403) return 'The other computer refused the connection. Update Seshboard there.';
    return 'Can’t reach the other computer. Check that Remote is on there, and that its link is new.';
  }
  return error instanceof Error ? error.message : String(error);
}

/** The requests from here that start a turn in a session there: its end is unread here (`RemoteReadState`). */
const TURNS_FROM_HERE: ReadonlySet<ComputerMethod> = new Set<ComputerMethod>(['session.create', 'session.send', 'companion.relay', 'session.queue.sendNow', 'session.respond']);

/**
 * The session a request from here makes mine there (`isMine`): the one New session or Run on started, or the one it
 * acted on: a message sent (or one sent now from its queue), a prompt answered, a session resumed or set to resume
 * after a limit. A pipeline counts as its tree's head: the run row a run from New session is (its steps sit under its
 * id), or the session a run started from, and so does a run's button pressed here (Continue, Push, Stop…) and what
 * you write in a run row (its new session). Null for what doesn't, or failed. `session.respond` and the run buttons
 * name only the prompt or the run: its session is in the last list.
 */
export function mineOf(method: ComputerMethod, params: unknown, result: unknown, lastList: Pick<RemoteSessions, 'prompts' | 'runs'> | undefined): string | null {
  const id = (value: unknown, key: string): string | null => {
    const found = value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
    return typeof found === 'string' ? found : null;
  };
  switch (method) {
    case 'session.create':
      return id(result, 'sessionId');
    case 'session.send':
    case 'companion.relay':
    case 'session.queue.sendNow':
    case 'limits.resume':
      return id(params, 'sessionId');
    case 'limits.arm':
      return (params as { armed?: unknown } | null)?.armed === true ? id(params, 'sessionId') : null;
    case 'session.respond': {
      const requestId = id(params, 'requestId');
      return lastList?.prompts.find((p) => p.requestId === requestId)?.sessionId ?? null;
    }
    case 'pipelines.run':
      return id(params, 'parentSessionId') ?? id((result as { state?: { run?: unknown } } | null)?.state?.run, 'id');
    case 'runs.write':
      return id(result, 'sessionId');
    case 'runs.continue':
    case 'runs.retryStep':
    case 'runs.anotherRound':
    case 'runs.skipStep':
    case 'runs.stop': {
      const runId = id(params, 'runId');
      const run = lastList?.runs?.find((state) => state.run.id === runId)?.run;
      return run ? (run.parentSessionId ?? run.id) : runId;
    }
    default:
      return null;
  }
}
