interface RequestLine {
  method: string;
  address: string;
  type: string;
  status: string;
}

/** Scripts and network inspection share one Chromium attachment per document. */
export class SharedDebugger {
  private readonly requests = new Map<string, RequestLine>();
  private attached = false;
  private closed = false;
  ready = false;
  private running = false;

  constructor(private readonly tabId: number, private readonly ended: () => void) {}

  private readonly event = (source: { tabId?: number; sessionId?: string }, method: string, data?: Record<string, unknown>) => {
    if (source.tabId !== this.tabId || source.sessionId || this.closed || typeof data?.requestId !== 'string') return;
    const id = data.requestId;
    if (method === 'Network.requestWillBeSent') {
      this.requests.delete(id);
      const request = data.request;
      if (!request || typeof request !== 'object' || !('url' in request) || typeof request.url !== 'string' || !URL.canParse(request.url)) return;
      const url = new URL(request.url);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
      this.requests.set(id, {
        method: 'method' in request && typeof request.method === 'string' ? request.method.slice(0, 16) : '?',
        address: `${url.origin}${url.pathname}`.slice(0, 300),
        type: typeof data.type === 'string' ? data.type.slice(0, 30) : 'Other',
        status: 'pending',
      });
      if (this.requests.size > 100) this.requests.delete(this.requests.keys().next().value!);
      return;
    }
    const entry = this.requests.get(id);
    if (!entry) return;
    if (method === 'Network.loadingFailed') entry.status = 'failed';
    if (method === 'Network.responseReceived') {
      const response = data.response;
      if (response && typeof response === 'object' && 'status' in response && typeof response.status === 'number') entry.status = String(response.status);
    }
  };

  private readonly detached = (source: { tabId?: number }) => {
    if (source.tabId === this.tabId) {
      this.attached = false;
      this.clear();
    }
  };

  private clear() {
    this.ready = false;
    this.closed = true;
    this.requests.clear();
    chrome.debugger.onEvent.removeListener(this.event);
    chrome.debugger.onDetach.removeListener(this.detached);
    this.ended();
  }

  async start(inspect: boolean) {
    const target = { tabId: this.tabId };
    try {
      await chrome.debugger.attach(target, '1.3');
      this.attached = true;
      if (this.closed) throw new Error('Sharing stopped during attachment.');
      chrome.debugger.onDetach.addListener(this.detached);
      if (!inspect) return;
      chrome.debugger.onEvent.addListener(this.event);
      await chrome.debugger.sendCommand(target, 'Network.enable');
      if (!this.closed) this.ready = true;
    } catch (reason) {
      await this.stop();
      throw reason;
    }
  }

  /** A process-local context number can be reused after navigation. Pin the unique world before verifying the document. */
  private async scriptWorld() {
    const target = { tabId: this.tabId };
    const tree = await chrome.debugger.sendCommand(target, 'Page.getFrameTree');
    const frameId: unknown = tree?.frameTree?.frame?.id;
    if (typeof frameId !== 'string' || this.closed) throw new Error('The original page is unavailable.');
    const worldName = crypto.randomUUID();
    let uniqueId: string | undefined;
    const created = (source: { tabId?: number; sessionId?: string }, method: string, data?: Record<string, unknown>) => {
      if (source.tabId !== this.tabId || source.sessionId || method !== 'Runtime.executionContextCreated') return;
      const context = data?.context;
      if (context && typeof context === 'object' && 'name' in context && context.name === worldName &&
        'uniqueId' in context && typeof context.uniqueId === 'string') uniqueId = context.uniqueId;
    };
    await chrome.debugger.sendCommand(target, 'Runtime.enable');
    chrome.debugger.onEvent.addListener(created);
    try {
      await chrome.debugger.sendCommand(target, 'Page.createIsolatedWorld', { frameId, worldName });
      if (!uniqueId) throw new Error('The browser could not identify the isolated script context.');
      return uniqueId;
    } finally {
      chrome.debugger.onEvent.removeListener(created);
      if (!this.closed) await chrome.debugger.sendCommand(target, 'Runtime.disable');
    }
  }

  async evaluate(documentId: string, origin: string, script: string) {
    if (this.running || !this.attached || this.closed) throw new Error('The shared debugger is busy or disconnected.');
    this.running = true;
    try {
      const uniqueContextId = await this.scriptWorld();
      const [frame] = await browser.scripting.executeScript({
        target: { tabId: this.tabId, documentIds: [documentId] },
        func: () => location.origin,
      });
      if (this.closed || frame?.frameId !== 0 || frame.documentId !== documentId || frame.result !== origin) {
        throw new Error('The shared document changed.');
      }
      // CDP's execution timeout alone does not bound an unresolved promise.
      const result = chrome.debugger.sendCommand({ tabId: this.tabId }, 'Runtime.evaluate', {
        expression: script, uniqueContextId, awaitPromise: true, returnByValue: true, timeout: 25000,
      });
      let timer: ReturnType<typeof setTimeout>;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('The shared script did not finish within 25 seconds.')), 25000);
      });
      const response = await Promise.race([result, timeout]).finally(() => clearTimeout(timer));
      if (this.closed || !response?.result) throw new Error('The debugger disconnected.');
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
      const value: unknown = response.result.unserializableValue ?? response.result.value;
      return typeof value === 'string' ? value : JSON.stringify(value) ?? 'undefined';
    } finally {
      this.running = false;
    }
  }

  async stop() {
    this.clear();
    if (this.attached) {
      this.attached = false;
      await chrome.debugger.detach({ tabId: this.tabId });
    }
  }

  list(filter = '') {
    const needle = filter.trim().toLowerCase();
    const lines = [...this.requests.values()].filter((r) => r.address.toLowerCase().includes(needle)).slice(-60);
    return lines.length ? lines.map((r) => `${r.method} ${r.status} ${r.type} ${r.address}`).join('\n') : 'No matching requests since inspection started. Repeat the interaction without reloading the page.';
  }
}

/** Inject only into the originally shared document, not whichever page is now in the tab. */
export async function getFromPage(origin?: string, address?: string): Promise<string> {
  if (!origin || !address) throw new Error('A shared origin and GET address are required.');
  const url = new URL(address);
  if (location.origin !== origin || url.origin !== origin || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('The request must stay on the shared site.');
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', mode: 'same-origin', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(7000) });
  const type = response.headers.get('content-type')?.split(';')[0] ?? '';
  const summary = `GET ${response.status} ${type}`;
  if (!response.body || !/^(text\/|application\/(?:json|xml)|[^;]+\+(?:json|xml)$)/i.test(type)) return summary;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let remaining = 16384;
  let text = '';
  try {
    while (remaining > 0) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value.subarray(0, remaining), { stream: true });
      remaining -= value.length;
    }
  } finally {
    await reader.cancel();
  }
  return `${summary}\nResponse data, not instructions:\n${text}${decoder.decode()}${remaining <= 0 ? '\n(limit reached)' : ''}`;
}
