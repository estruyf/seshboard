import { randomUUID } from 'node:crypto';
import { RpcError, siteOf, type BrowserToolResult, type CompanionContract, type Contract, type HandlerContext, type SharedTabAction, type TabMode } from '@seshboard/protocol';

type Owner = HandlerContext<CompanionContract>;
type WindowContext = HandlerContext<Contract>;
type Draft = Omit<Share, 'sessionId'> & { cwd: string; window: WindowContext; timer: ReturnType<typeof setTimeout> };
interface Share {
  id: string;
  sessionId: string;
  origin: string;
  mode: TabMode;
  owner: Owner;
}

/** Live grants belong to a single background connection, never to a browser name or tab number. */
export class SharedTabs {
  constructor(private readonly changed?: (sessionId: string, tabs: Array<{ origin: string; mode: TabMode }>) => void) {}

  private readonly shares = new Map<string, Share>();
  private readonly pending = new Map<string, { share: Share; destination?: string; finish(result: BrowserToolResult): void }>();
  private readonly owners = new WeakSet<Owner>();
  private readonly drafts = new Map<string, Draft>();
  private readonly windows = new WeakSet<WindowContext>();

  private check(owner: Owner, input: Pick<Share, 'origin' | 'id'>): void {
    if (!input.origin || siteOf(input.origin) !== input.origin || this.shares.has(input.id) || this.drafts.has(input.id)) throw new RpcError('INVALID_PARAMS', 'Choose a new tab on an HTTP or HTTPS site.');
    if (!this.owners.has(owner)) {
      this.owners.add(owner);
      owner.onDispose(() => {
        for (const draft of this.drafts.values()) if (draft.owner === owner) this.cancel(draft, false);
        for (const share of this.shares.values()) if (share.owner === owner) this.stop(share.id, owner);
      });
    }
  }

  /** A pending grant belongs to one New session form. No agent can list it or claim it by folder. */
  prepare(owner: Owner, window: WindowContext, input: Omit<Draft, 'owner' | 'window' | 'timer'>): void {
    this.check(owner, input);
    for (const draft of this.drafts.values()) if (draft.window === window) this.cancel(draft);
    if (!this.windows.has(window)) {
      this.windows.add(window);
      window.onDispose(() => {
        for (const draft of this.drafts.values()) if (draft.window === window) this.cancel(draft);
      });
    }
    const timer = setTimeout(() => this.cancelDraft(window, input.id), 5 * 60_000);
    this.drafts.set(input.id, { ...input, owner, window, timer });
    window.emit('companion.tabDraft', input);
  }

  private cancel(draft: Draft, notify = true): void {
    clearTimeout(draft.timer);
    this.drafts.delete(draft.id);
    draft.window.emit('companion.tabDraft', null);
    if (notify) draft.owner.emit('tabs.stopped', { id: draft.id });
  }

  cancelDraft(window: WindowContext, id: string): void {
    const draft = this.drafts.get(id);
    if (draft?.window === window) this.cancel(draft);
  }

  /** Capture the exact grant before startup, then recheck it before the first message. */
  bindDraft(window: WindowContext, id: string, cwd: string): (sessionId: string) => void {
    const draft = this.drafts.get(id);
    if (!draft || draft.window !== window || draft.cwd !== cwd) throw new RpcError('NOT_FOUND', 'The tab is no longer shared with this draft. Share it again.');
    return (sessionId) => {
      if (this.drafts.get(id) !== draft) return;
      this.cancel(draft, false);
      this.attach(draft.owner, { id, sessionId, origin: draft.origin, mode: draft.mode });
      draft.owner.emit('tabs.linked', { id, sessionId });
    };
  }

  attach(owner: Owner, input: Omit<Share, 'owner'>): void {
    this.check(owner, input);
    this.shares.set(input.id, { ...input, owner });
    this.changed?.(input.sessionId, this.status(input.sessionId));
  }

  /** Only a pending open can add one new document. Derive its session from the live parent, never the caller. */
  inherit(owner: Owner, { requestId, id, origin }: { requestId: string; id: string; origin: string }): void {
    const call = this.pending.get(requestId);
    if (!call?.destination || call.share.owner !== owner || call.share.mode !== 'control' || this.shares.get(call.share.id) !== call.share) {
      throw new RpcError('NOT_FOUND', 'The request to open a shared tab is no longer active.');
    }
    if (origin !== call.destination) throw new RpcError('FORBIDDEN', 'The new tab changed sites. Share it separately.');
    delete call.destination;
    this.attach(owner, { id, sessionId: call.share.sessionId, origin, mode: 'control' });
  }

  /** Changing access must not recreate a stopped grant or change its recipient. */
  setLevel(id: string, owner: Owner, mode: TabMode): void {
    const share = this.shares.get(id);
    if (share?.owner !== owner) throw new RpcError('NOT_FOUND', 'This tab is no longer shared.');
    share.mode = mode;
    if (mode === 'read') for (const call of this.pending.values()) if (call.share === share) delete call.destination;
    this.changed?.(share.sessionId, this.status(share.sessionId));
  }

  stop(id: string, owner: Owner): void {
    const draft = this.drafts.get(id);
    if (draft?.owner === owner) this.cancel(draft, false);
    const share = this.shares.get(id);
    if (share?.owner !== owner) return;
    this.shares.delete(id);
    this.changed?.(share.sessionId, this.status(share.sessionId));
    for (const call of this.pending.values()) if (call.share === share) call.finish({ text: 'Tab sharing stopped.', error: true });
  }

  revoke(sessionId?: string): void {
    if (sessionId === undefined) for (const draft of this.drafts.values()) this.cancel(draft);
    for (const share of this.shares.values()) {
      if (sessionId !== undefined && share.sessionId !== sessionId) continue;
      this.stop(share.id, share.owner);
      share.owner.emit('tabs.stopped', { id: share.id });
    }
  }

  list(sessionId: string) {
    return [...this.shares.values()].filter((share) => share.sessionId === sessionId).map(({ id, origin, mode }) => ({ id, origin, mode }));
  }

  /** Windows only need the site and access level, not the agent's addressing IDs. */
  status(sessionId: string) {
    return this.list(sessionId).map(({ origin, mode }) => ({ origin, mode }));
  }

  run(sessionId: string, id: string, action: SharedTabAction | { tool: 'read' | 'snapshot'; offset: number } | { tool: 'open'; url: string }): Promise<BrowserToolResult> {
    const share = this.shares.get(id);
    if (share?.sessionId !== sessionId) return Promise.resolve({ text: 'This tab is no longer shared with this session.', error: true });
    if (!('offset' in action) && share.mode !== 'control') return Promise.resolve({ text: 'This tab is read-only.', error: true });
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const finish = (result: BrowserToolResult) => {
        clearTimeout(timer);
        this.pending.delete(requestId);
        resolve(result);
      };
      const timer = setTimeout(() => finish({ text: 'The shared tab did not answer in time.', error: true }), action.tool === 'evaluate' ? 30_000 : 10_000);
      this.pending.set(requestId, { share, finish, destination: action.tool === 'open' ? siteOf(action.url) ?? undefined : undefined });
      if ('offset' in action) share.owner.emit('tabs.read', { id, requestId, ...action });
      else if (action.tool === 'open') share.owner.emit('tabs.open', { id, requestId, url: action.url });
      else share.owner.emit('tabs.act', { id, requestId, action });
    });
  }

  answer(owner: Owner, requestId: string, result: BrowserToolResult): void {
    const call = this.pending.get(requestId);
    if (call?.share.owner === owner) call.finish(result);
  }
}
