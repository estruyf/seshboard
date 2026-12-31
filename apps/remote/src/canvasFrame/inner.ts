import { bytesOf, createBridge, typeOf, type CanvasAnswer } from './bridge.ts';
import type { AppSays, CanvasAsk, CanvasNotice } from './messages.ts';
import { importMapResolver, inlineCss, INVALID, mediaIn, ownPath, readEvents, rewriteLocation, withoutHash } from './rewrite.ts';

/** What the canvas's page starts with. */
export interface Boot {
  /** Before the ids of its requests: this page's, not an earlier one's. */
  prefix: string;
  /** The canvas's address on its computer: what the page says its own is. */
  origin: string;
  /** What relative addresses start from, and where the page is, both as paths there. */
  base: string;
  path: string;
  /** Seshboard's colours (`canvasThemeCss`), and light or dark. */
  css: string;
  dark: boolean;
  modules: Record<string, string>;
  imports: Record<string, string>;
}

export type InnerSays =
  | ({ type: 'ask' } & CanvasAsk)
  | { type: 'cancel'; id: string }
  | { type: 'shown' }
  | { type: 'link'; url: string }
  | { type: 'notice'; notice: CanvasNotice; detail: string }
  | { type: 'go'; path: string; form?: { method: string; headers: Array<[string, string]>; body: ArrayBuffer } }
  | { type: 'modules'; id: number; paths: string[] };

export type OuterSays = { type: 'theme'; css: string; dark: boolean } | { type: 'modules'; id: number; modules: Record<string, string> };

/*
 * The first script of a canvas's page on a phone (docs/canvases.md, On a phone). The page has no address and can load
 * nothing: this gives it what a page expects of a browser (fetch, XMLHttpRequest, live events, its address, storage for
 * as long as it is open) by asking the canvas through the app. It runs in the canvas's own frame, so the canvas can
 * change or break it. That only ever changes the canvas's own page: what the page may ask is checked on the computer.
 */
export function inner(boot: Boot): void {
  const w = window as unknown as Record<string, unknown>;
  const { origin, base } = boot;
  let { dark } = boot;
  const post = parent.postMessage.bind(parent);
  const say = (message: InnerSays, transfer: Transferable[] = []) => post(message, '*', transfer);
  const noticed = new Set<string>();
  const notice = (what: CanvasNotice, detail = '') => {
    if (noticed.has(what)) return;
    noticed.add(what);
    say({ type: 'notice', notice: what, detail });
  };
  const bridge = createBridge((message) => say(message), boot.prefix);
  const define = (on: object, name: string, value: PropertyDescriptor) => {
    try {
      Object.defineProperty(on, name, { configurable: true, ...value });
    } catch {
      // This browser doesn't let it be replaced: the page keeps what is there.
    }
  };

  // --- Its address -------------------------------------------------------------------------------------------------------

  const entries: Array<{ path: string; state: unknown }> = [{ path: boot.path, state: null }];
  let at = 0;
  const here = () => new URL(entries[at]!.path, origin);
  /** An address as the page writes it, seen from where it is. */
  const pathOf = (url: string | URL): string | null => ownPath(String(url), /^\s*[?#]/.test(String(url)) ? entries[at]!.path : base, origin);

  const toHash = (hash: string) => {
    const id = decodeURIComponent(hash.replace(/^#/, ''));
    if (!id || id === 'top') window.scrollTo(0, 0);
    else (document.getElementById(id) ?? document.getElementsByName(id)[0])?.scrollIntoView();
  };
  const setHash = (path: string, replace: boolean) => {
    const oldURL = here().href;
    if (replace) entries[at] = { path, state: null };
    else {
      entries.splice(++at, entries.length, { path, state: null });
    }
    toHash(here().hash);
    if (oldURL !== here().href) setTimeout(() => dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: here().href })));
  };
  const go = (url: string | URL, replace = false, form?: { method: string; headers: Array<[string, string]>; body: ArrayBuffer }) => {
    const path = pathOf(url);
    if (path === null) {
      if (/^(?:https?|mailto|tel):/i.test(String(url))) say({ type: 'link', url: String(url) });
      return;
    }
    if (!form && path.includes('#') && withoutHash(path) === withoutHash(entries[at]!.path)) return setHash(path, replace);
    say({ type: 'go', path, ...(form ? { form } : {}) });
  };
  const part = (name: 'search' | 'pathname' | 'hash') => ({
    get: () => here()[name],
    set: (value: string) => {
      const next = here();
      next[name] = value;
      go(next.href);
    },
    enumerable: true,
  });
  const place = {
    assign: (url: string | URL) => go(url),
    replace: (url: string | URL) => go(url, true),
    reload: () => say({ type: 'go', path: entries[at]!.path }),
    toString: () => here().href,
  };
  Object.defineProperties(place, {
    href: { get: () => here().href, set: (url: string) => go(url), enumerable: true },
    search: part('search'),
    pathname: part('pathname'),
    hash: { get: () => here().hash, set: (hash: string) => setHash(`${withoutHash(entries[at]!.path)}#${hash.replace(/^#/, '')}`, false), enumerable: true },
    ...Object.fromEntries((['origin', 'protocol', 'host', 'hostname', 'port'] as const).map((name) => [name, { get: () => here()[name], enumerable: true }])),
  });
  const real = window.location;
  define(window, '__sbLocation', { value: (value: unknown) => (value === real ? place : value) });
  define(window, '__sbHost', { value: { set location(url: unknown) { go(String(url)); }, get location(): unknown { return place; } } });

  const moved = (state: unknown, url: string | URL | null | undefined, replace: boolean) => {
    const path = url === null || url === undefined ? entries[at]!.path : pathOf(url);
    if (path === null) throw new DOMException('A canvas can only go to its own pages', 'SecurityError');
    const entry = { path, state: structuredClone(state) };
    if (replace) entries[at] = entry;
    else entries.splice(++at, entries.length, entry);
  };
  const step = (by: number) => {
    if (!by) return place.reload();
    const to = at + by;
    if (to < 0 || to >= entries.length) return;
    const oldURL = here().href;
    at = to;
    setTimeout(() => {
      dispatchEvent(new PopStateEvent('popstate', { state: entries[at]!.state }));
      if (new URL(oldURL).hash !== here().hash) dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: here().href }));
    });
  };
  // Its own pages back and forward, apart from the app's: the phone's back gesture closes the canvas.
  for (const [name, value] of Object.entries({
    pushState: (state: unknown, _title: string, url?: string | URL | null) => moved(state, url, false),
    replaceState: (state: unknown, _title: string, url?: string | URL | null) => moved(state, url, true),
    back: () => step(-1),
    forward: () => step(1),
    go: (by = 0) => step(by),
  })) define(history, name, { value });
  define(history, 'state', { get: () => entries[at]!.state });
  define(history, 'length', { get: () => entries.length });

  // The app makes this page shorter for the keyboard: the field you type in stays in sight.
  window.addEventListener('resize', () => {
    const field = document.activeElement;
    if (field instanceof HTMLElement && (field.isContentEditable || field.matches('input,textarea,select'))) field.scrollIntoView({ block: 'nearest' });
  });

  // --- Storage, for as long as the page is open ------------------------------------------------------------------------------

  const storage = (): Storage => {
    const items = new Map<string, string>();
    const methods: Record<string, unknown> = {
      getItem: (key: string) => items.get(String(key)) ?? null,
      setItem: (key: string, value: string) => void items.set(String(key), String(value)),
      removeItem: (key: string) => void items.delete(String(key)),
      clear: () => items.clear(),
      key: (index: number) => [...items.keys()][index] ?? null,
    };
    return new Proxy(methods, {
      get: (_target, key) => (key === 'length' ? items.size : typeof key === 'string' ? (methods[key] ?? items.get(key)) : undefined),
      set: (_target, key, value) => (items.set(String(key), String(value)), true),
      has: (_target, key) => key in methods || items.has(String(key)),
      deleteProperty: (_target, key) => (items.delete(String(key)), true),
      ownKeys: () => [...items.keys()],
      getOwnPropertyDescriptor: (_target, key) => (items.has(String(key)) ? { value: items.get(String(key)), enumerable: true, configurable: true, writable: true } : undefined),
    }) as unknown as Storage;
  };
  for (const name of ['localStorage', 'sessionStorage']) {
    const kept = storage();
    define(window, name, { get: () => kept });
  }
  let cookies = new Map<string, string>();
  define(document, 'cookie', {
    get: () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    set: (line: string) => {
      const [pair, ...rest] = String(line).split(';');
      const eq = pair!.indexOf('=');
      const name = pair!.slice(0, Math.max(eq, 0)).trim();
      const ended = rest.some((r) => /^\s*max-age=(?:0|-)/i.test(r) || (/^\s*expires=/i.test(r) && Date.parse(r.split('=')[1]!) <= Date.now()));
      if (ended) cookies.delete(name);
      else cookies = cookies.set(name, pair!.slice(eq + 1).trim());
    },
  });

  // --- Asking the canvas ---------------------------------------------------------------------------------------------------

  const nativeFetch = window.fetch.bind(window);
  const NativeRequest = window.Request;
  const NativeResponse = window.Response;

  /** Asks for a request of the page; null when it isn't for the canvas. */
  const askFor = async (request: Request, signal: AbortSignal | null): Promise<CanvasAnswer | null> => {
    const path = ownPath(request.url, base, origin);
    if (path === null) return null;
    const body = request.method === 'GET' || request.method === 'HEAD' ? null : await request.arrayBuffer();
    return bridge.ask({ method: request.method, path: withoutHash(path), headers: [...request.headers], body: body?.byteLength ? body : null }, signal);
  };
  const elsewhere = (url: string) => {
    notice('elsewhere', url);
    return new TypeError(`This canvas is on a phone, where it can only ask its own computer: ${url}`);
  };
  const fetchShim = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = input instanceof NativeRequest ? input.url : String(input);
    if (/^(?:data|blob):/i.test(url)) return nativeFetch(input, init);
    // Relative addresses are the page's (`document.baseURI`), and `keepalive` has a size limit that isn't about this.
    const request = input instanceof NativeRequest ? new NativeRequest(input, init) : new NativeRequest(new URL(url, `${INVALID}${base}`).href, { ...init, keepalive: false });
    const signal = init?.signal ?? (input instanceof NativeRequest ? input.signal : null);
    const answer = await askFor(request, signal);
    if (!answer) throw elsewhere(url);
    if (answer.elsewhere !== null) throw elsewhere(answer.elsewhere);
    const empty = [101, 204, 205, 304].includes(answer.status) || request.method === 'HEAD';
    if (empty) void answer.body.cancel().catch(() => {});
    const response = new NativeResponse(empty ? null : answer.body, { status: answer.status, statusText: /^[\x20-\x7e]*$/.test(answer.statusText) ? answer.statusText : '', headers: answer.headers });
    define(response, 'url', { value: `${origin}${answer.path}` });
    return response;
  };
  define(window, 'fetch', { value: fetchShim, writable: true });
  define(navigator, 'sendBeacon', { value: (url: string | URL, data?: BodyInit | null) => (void fetchShim(url, { method: 'POST', body: data ?? null }).catch(() => {}), true) });

  class Xhr extends EventTarget {
    static readonly UNSENT = 0;
    static readonly OPENED = 1;
    static readonly HEADERS_RECEIVED = 2;
    static readonly LOADING = 3;
    static readonly DONE = 4;
    readonly UNSENT = 0;
    readonly OPENED = 1;
    readonly HEADERS_RECEIVED = 2;
    readonly LOADING = 3;
    readonly DONE = 4;
    readyState = 0;
    status = 0;
    statusText = '';
    responseURL = '';
    responseType: XMLHttpRequestResponseType = '';
    response: unknown = '';
    timeout = 0;
    withCredentials = false;
    readonly upload = new EventTarget();
    private asked: { method: string; url: string; headers: Headers } | null = null;
    private answered: Headers | null = null;
    private stop: AbortController | null = null;
    private type: string | null = null;

    constructor() {
      super();
      for (const name of ['readystatechange', 'loadstart', 'progress', 'load', 'loadend', 'error', 'abort', 'timeout']) this.addEventListener(name, (event) => ((this as unknown as Record<string, unknown>)[`on${name}`] as ((e: Event) => void) | undefined)?.call(this, event));
    }
    get responseText(): string {
      return typeof this.response === 'string' ? this.response : '';
    }
    get responseXML(): Document | null {
      return this.response instanceof Document ? this.response : null;
    }
    open(method: string, url: string | URL, async = true): void {
      if (!async) {
        notice('error', 'It waits for an answer in a way a phone doesn’t allow (a synchronous request).');
        throw new DOMException('Synchronous requests don’t work in a canvas on a phone', 'InvalidAccessError');
      }
      this.stop?.abort();
      this.asked = { method, url: String(url), headers: new Headers() };
      this.to(1);
    }
    setRequestHeader(name: string, value: string): void {
      this.asked?.headers.append(name, value);
    }
    getResponseHeader(name: string): string | null {
      return this.answered?.get(name) ?? null;
    }
    getAllResponseHeaders(): string {
      return [...(this.answered ?? [])].map(([name, value]) => `${name}: ${value}\r\n`).join('');
    }
    overrideMimeType(type: string): void {
      this.type = type;
    }
    abort(): void {
      this.stop?.abort();
    }
    send(body?: Document | XMLHttpRequestBodyInit | null): void {
      const { asked } = this;
      if (!asked || this.readyState !== 1) throw new DOMException('Open it first', 'InvalidStateError');
      const stop = (this.stop = new AbortController());
      let late = false;
      const timer = this.timeout > 0 ? setTimeout(() => ((late = true), stop.abort()), this.timeout) : undefined;
      const say = (name: string, size = 0) => this.dispatchEvent(new ProgressEvent(name, { loaded: size, total: size }));
      say('loadstart');
      void (async () => {
        try {
          const answer = await fetchShim(asked.url, { method: asked.method, headers: asked.headers, signal: stop.signal, body: /^(?:get|head)$/i.test(asked.method) ? null : body instanceof Document ? new XMLSerializer().serializeToString(body) : (body ?? null) });
          this.status = answer.status;
          this.statusText = answer.statusText;
          this.responseURL = answer.url;
          this.answered = answer.headers;
          this.to(2);
          const bytes = await answer.arrayBuffer();
          this.to(3);
          this.response = this.as(bytes);
          clearTimeout(timer);
          this.to(4);
          say('progress', bytes.byteLength);
          say('load', bytes.byteLength);
        } catch {
          clearTimeout(timer);
          this.status = 0;
          this.response = this.responseType === '' || this.responseType === 'text' ? '' : null;
          this.to(4);
          say(late ? 'timeout' : stop.signal.aborted ? 'abort' : 'error');
        }
        say('loadend');
      })();
    }
    private to(state: number): void {
      this.readyState = state;
      this.dispatchEvent(new Event('readystatechange'));
    }
    private as(bytes: ArrayBuffer): unknown {
      const type = this.type ?? this.answered?.get('content-type') ?? '';
      if (this.responseType === 'arraybuffer') return bytes;
      if (this.responseType === 'blob') return new Blob([bytes], { type });
      const text = new TextDecoder().decode(bytes);
      if (this.responseType === 'json') {
        try {
          return JSON.parse(text) as unknown;
        } catch {
          return null;
        }
      }
      if (this.responseType === 'document') return new DOMParser().parseFromString(text, /xml/.test(type) ? 'application/xml' : 'text/html');
      return text;
    }
  }
  define(window, 'XMLHttpRequest', { value: Xhr, writable: true });

  /** Live events, over an answer that stays open. */
  class Live extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSED = 2;
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSED = 2;
    readyState = 0;
    readonly withCredentials = false;
    readonly url: string;
    onopen: ((event: Event) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    private last = '';
    private wait = 3_000;
    private readonly stop = new AbortController();

    constructor(url: string | URL) {
      super();
      this.url = new URL(String(url), `${origin}${base}`).href;
      this.addEventListener('open', (event) => this.onopen?.(event));
      this.addEventListener('message', (event) => this.onmessage?.(event as MessageEvent));
      this.addEventListener('error', (event) => this.onerror?.(event));
      void this.run();
    }
    close(): void {
      this.readyState = 2;
      this.stop.abort();
    }
    private async run(): Promise<void> {
      // Changed by `close`, from outside this loop.
      const closed = () => this.readyState === 2;
      while (!closed()) {
        try {
          const answer = await fetchShim(this.url, { headers: { accept: 'text/event-stream', ...(this.last ? { 'last-event-id': this.last } : {}) }, signal: this.stop.signal });
          if (answer.status !== 200 || !/^text\/event-stream/i.test(answer.headers.get('content-type') ?? '')) {
            this.readyState = 2;
            this.dispatchEvent(new Event('error'));
            return;
          }
          this.readyState = 1;
          this.dispatchEvent(new Event('open'));
          const reader = answer.body!.getReader();
          const decoder = new TextDecoder();
          let rest = '';
          for (let piece = await reader.read(); !piece.done; piece = await reader.read())
            rest = readEvents(rest + decoder.decode(piece.value, { stream: true }), ({ type, data, id, retry }) => {
              if (id !== null) this.last = id;
              if (retry !== null) this.wait = retry;
              if (data && !closed()) this.dispatchEvent(new MessageEvent(type, { data, origin, lastEventId: this.last }));
            });
        } catch {
          // The canvas went, or the connection: it tries again.
        }
        if (closed()) return;
        this.readyState = 0;
        this.dispatchEvent(new Event('error'));
        await new Promise((resolve) => setTimeout(resolve, this.wait));
      }
    }
  }
  define(window, 'EventSource', { value: Live, writable: true });

  // --- What a phone doesn't give -----------------------------------------------------------------------------------------------

  /** Fails as a connection that was refused, so a page that can do without goes on. */
  class NoSocket extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readyState = 0;
    bufferedAmount = 0;
    extensions = '';
    protocol = '';
    binaryType = 'blob';
    onopen = null;
    onmessage = null;
    onerror: ((event: Event) => void) | null = null;
    onclose: ((event: Event) => void) | null = null;
    readonly url: string;
    constructor(url: string | URL) {
      super();
      this.url = String(url);
      notice('live', this.url);
      setTimeout(() => {
        this.readyState = 3;
        const [error, close] = [new Event('error'), new CloseEvent('close', { code: 1006 })];
        this.dispatchEvent(error);
        this.onerror?.(error);
        this.dispatchEvent(close);
        this.onclose?.(close);
      });
    }
    send(): void {}
    close(): void {}
  }
  define(window, 'WebSocket', { value: NoSocket, writable: true });
  const noWorker = class {
    constructor(url: string | URL) {
      notice('worker', String(url));
      throw new DOMException('Workers don’t run in a canvas on a phone', 'SecurityError');
    }
  };
  define(window, 'Worker', { value: noWorker, writable: true });
  define(window, 'SharedWorker', { value: noWorker, writable: true });
  // A frame of another origin gets no dialogs. As if you pressed Cancel, and the app says so.
  define(window, 'alert', { value: (text: unknown) => notice('dialog', String(text ?? '')) });
  define(window, 'confirm', { value: (text: unknown) => (notice('dialog', String(text ?? '')), false) });
  define(window, 'prompt', { value: (text: unknown) => (notice('dialog', String(text ?? '')), null) });
  define(window, 'print', { value: () => {} });
  define(window, 'open', {
    value: (url?: string | URL) => {
      if (url) go(url);
      return null;
    },
  });

  // --- Files the page names -------------------------------------------------------------------------------------------------------

  const blobs = new Map<string, Promise<string | null>>();
  const file = (path: string): Promise<string | null> => {
    const clean = withoutHash(path);
    let found = blobs.get(clean);
    if (!found) {
      found = bridge.ask({ method: 'GET', path: clean, headers: [], body: null }).then(
        async (answer) => {
          if (answer.elsewhere !== null || answer.status < 200 || answer.status > 299) return null;
          return URL.createObjectURL(new Blob([await bytesOf(answer.body)], { type: typeOf(answer) }));
        },
        () => null,
      );
      blobs.set(clean, found);
      // Asked again it can be another picture (`chart.png?…`), so only the page's own reuse in a while is saved.
      void found.then(() => setTimeout(() => blobs.delete(clean), 5_000));
    }
    return found;
  };
  const sheet = async (path: string): Promise<string | null> => {
    const answer = await bridge.ask({ method: 'GET', path: withoutHash(path), headers: [], body: null }).catch(() => null);
    return answer && answer.elsewhere === null && answer.status >= 200 && answer.status < 300 ? new TextDecoder().decode(await bytesOf(answer.body)) : null;
  };
  const files = { file, sheet };
  const ownFile = (value: string): string | null => (/^\s*(?:data|blob|about|javascript):|^\s*(?:#|$)/i.test(value) ? null : ownPath(value, base, origin));

  // --- Modules ------------------------------------------------------------------------------------------------------------------

  const mapped = new Set<string>();
  const addModules = (modules: Record<string, string>, imports: Record<string, string> = {}, before: Node | null = null) => {
    const map: Record<string, string> = { ...imports };
    for (const [path, code] of Object.entries(modules)) {
      if (mapped.has(path)) continue;
      mapped.add(path);
      map[`${INVALID}${path}`] = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    }
    if (!Object.keys(map).length) return;
    const el = document.createElement('script');
    el.type = 'importmap';
    el.textContent = JSON.stringify({ imports: map });
    if (before) before.parentNode!.insertBefore(el, before);
    else document.head.append(el);
  };
  let calls = 0;
  const waiting = new Map<number, (said: Extract<OuterSays, { type: 'modules' }>) => void>();
  const askModules = (paths: string[]) =>
    new Promise<Extract<OuterSays, { type: 'modules' }>>((resolve) => {
      const id = ++calls;
      waiting.set(id, resolve);
      say({ type: 'modules', id, paths });
    });
  const ready = async (path: string): Promise<string> => {
    if (!mapped.has(path)) addModules((await askModules([path])).modules);
    return `${INVALID}${path}`;
  };
  const resolve = importMapResolver([], base, origin);
  define(window, '__sbImport', {
    value: async (from: string, specifier: unknown): Promise<unknown> => {
      const name = String(specifier);
      if (/^(?:blob|data):/.test(name)) return import(name);
      const to = resolve(name, from);
      return import(to && 'path' in to ? await ready(to.path) : name);
    },
  });

  // --- Elements the page adds or changes -------------------------------------------------------------------------------------

  /** The address an element was given, for one that has the file itself by now. */
  const given = new WeakMap<Element, Map<string, string>>();
  const giveNow = (el: Element, name: string) => given.get(el)?.get(name);
  const setNative = (el: Element, name: string, value: string) => nativeSetAttribute.call(el, name, value);
  const nativeSetAttribute = Element.prototype.setAttribute;
  const nativeGetAttribute = Element.prototype.getAttribute;

  /** Takes an own address given to an element and gets the file. False when it is somewhere else. */
  const take = (el: Element, name: string, value: string): boolean => {
    if (name === 'srcset') {
      const parts = value.split(',').map((p) => p.trim().split(/\s+/)).filter((p) => p[0]);
      if (!parts.some((p) => ownFile(p[0]!) !== null)) return false;
      note(el, name, value);
      void Promise.all(parts.map(async ([url, ...size]) => [ownFile(url!) === null ? url : ((await file(ownFile(url!)!)) ?? 'data:,'), ...size].join(' '))).then((all) => giveNow(el, name) === value && setNative(el, name, all.join(', ')));
      return true;
    }
    const path = ownFile(value);
    if (path === null) {
      if (/^\s*(?:https?:)?\/\//i.test(value) && !(el instanceof HTMLScriptElement) && !(el instanceof HTMLLinkElement)) notice('elsewhere', value);
      return false;
    }
    note(el, name, value);
    if (el instanceof HTMLScriptElement) {
      // One without an address or a text waits in the page for either (HTML, prepare the script element).
      if (el.isConnected) runScript(el, path, value);
    } else if (el instanceof HTMLLinkElement) {
      if (el.isConnected) linkSheet(el, path, value);
    } else {
      void file(path).then((url) => {
        if (giveNow(el, name) !== value) return;
        if (url === null) return void el.dispatchEvent(new Event('error'));
        setNative(el, name, `${url}${/#.*$/.exec(path)?.[0] ?? ''}`);
        if (el instanceof HTMLSourceElement && el.parentElement instanceof HTMLMediaElement) el.parentElement.load();
      });
    }
    return true;
  };
  const note = (el: Element, name: string, value: string) => {
    if (!given.has(el)) given.set(el, new Map());
    given.get(el)!.set(name, value);
  };
  const started = new WeakSet<Element>();
  const runScript = (el: HTMLScriptElement, path: string, value: string) => {
    if (started.has(el)) return;
    started.add(el);
    const clean = withoutHash(path);
    if (el.type === 'module') {
      void ready(clean).then((url) => import(url)).then(
        () => el.dispatchEvent(new Event('load')),
        () => el.dispatchEvent(new Event('error')),
      );
      return;
    }
    void sheet(clean).then((code) => {
      if (code === null || giveNow(el, 'src') !== value) return void el.dispatchEvent(new Event('error'));
      el.removeAttribute('integrity');
      setNative(el, 'src', URL.createObjectURL(new Blob([rewriteLocation(code)], { type: 'text/javascript' })));
    });
  };
  const styled = new WeakMap<Element, HTMLStyleElement>();
  const linkSheet = (el: HTMLLinkElement, path: string, value: string) => {
    if (!/(^|\s)stylesheet(\s|$)/i.test(el.rel)) return void setTimeout(() => el.dispatchEvent(new Event('load')));
    void sheet(path).then(async (css) => {
      if (giveNow(el, 'href') !== value) return;
      if (css === null) return void el.dispatchEvent(new Event('error'));
      const style = styled.get(el) ?? document.createElement('style');
      style.textContent = await inlineCss(css, withoutHash(path), origin, files);
      if (el.media) style.media = el.media;
      if (!styled.has(el)) el.after(style);
      styled.set(el, style);
      applyMode();
      el.dispatchEvent(new Event('load'));
    });
  };

  const NAMES: ReadonlyArray<[{ prototype: Element }, readonly string[]]> = [
    [HTMLImageElement, ['src', 'srcset']],
    [HTMLSourceElement, ['src', 'srcset']],
    [HTMLMediaElement, ['src']],
    [HTMLVideoElement, ['poster']],
    [HTMLTrackElement, ['src']],
    [HTMLScriptElement, ['src']],
    [HTMLLinkElement, ['href']],
  ];
  const watched = (el: Element, name: string): boolean => NAMES.some(([type, names]) => names.includes(name) && el instanceof (type as unknown as typeof Element));
  for (const [type, names] of NAMES)
    for (const name of names) {
      const own = Object.getOwnPropertyDescriptor(type.prototype, name);
      if (!own?.set) continue;
      define(type.prototype, name, {
        enumerable: true,
        get(this: Element) {
          const value = giveNow(this, name);
          if (value === undefined) return own.get!.call(this) as string;
          return name === 'srcset' ? value : new URL(ownPath(value, base, origin) ?? value, origin).href;
        },
        set(this: Element, value: string) {
          if (take(this, name, String(value))) return;
          given.get(this)?.delete(name);
          own.set!.call(this, value);
        },
      });
    }
  define(Element.prototype, 'setAttribute', {
    writable: true,
    value(this: Element, name: string, value: string) {
      const key = String(name).toLowerCase();
      if (watched(this, key)) {
        if (take(this, key, String(value))) return;
        given.get(this)?.delete(key);
      }
      nativeSetAttribute.call(this, name, /^on/.test(key) ? rewriteLocation(String(value)) : value);
    },
  });
  define(Element.prototype, 'getAttribute', {
    writable: true,
    value(this: Element, name: string) {
      return giveNow(this, String(name).toLowerCase()) ?? nativeGetAttribute.call(this, name);
    },
  });

  /** An element the page put in as HTML, which the setters above never saw. */
  const look = (el: Element) => {
    for (const name of ['src', 'srcset', 'poster', 'href']) {
      // Left out by the page around this one (`outer.ts`), or as the page wrote it.
      const early = nativeGetAttribute.call(el, `data-sb-${name}`);
      if (early !== null) {
        el.removeAttribute(`data-sb-${name}`);
        take(el, name, early);
        continue;
      }
      if (!watched(el, name)) continue;
      const value = giveNow(el, name) ?? nativeGetAttribute.call(el, name);
      if (value === null) continue;
      if (el instanceof HTMLScriptElement) {
        // One that came in as HTML never runs, here as in any page. One the page made and gave an address does, now that it is in the page.
        if (giveNow(el, name) !== undefined) take(el, name, value);
      } else if (el instanceof HTMLLinkElement) {
        if (ownFile(value) !== null && !styled.has(el)) take(el, name, value);
      } else if (giveNow(el, name) === undefined && (name === 'srcset' || !/^\s*(?:data|blob):/i.test(value))) take(el, name, value);
    }
    if (el instanceof SVGImageElement) {
      const value = nativeGetAttribute.call(el, 'href');
      const path = value === null ? null : ownFile(value);
      if (path !== null) void file(path).then((url) => setNative(el, 'href', url ?? 'data:,'));
    }
    if (el instanceof HTMLStyleElement) restyle(el);
    if ((el instanceof HTMLIFrameElement || el instanceof HTMLObjectElement) && (nativeGetAttribute.call(el, 'src') ?? nativeGetAttribute.call(el, 'data'))) notice('frame');
    const style = nativeGetAttribute.call(el, 'style');
    if (style?.includes('url(')) void inlineCss(style, base, origin, files).then((to) => to !== style && nativeGetAttribute.call(el, 'style') === style && setNative(el, 'style', to));
  };
  const restyle = (el: HTMLStyleElement) => {
    const css = el.textContent ?? '';
    if (/url\(|@import/i.test(css)) void inlineCss(css, base, origin, files).then((to) => to !== css && el.textContent === css && (el.textContent = to));
  };

  // --- Light and dark: the app's, which the phone's own can differ from -----------------------------------------------------------

  const theme = document.createElement('style');
  theme.textContent = boot.css;
  const queries = new WeakMap<object, string>();
  const applyRules = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if ('media' in rule) setMedia(rule as CSSMediaRule);
      const { style } = rule as CSSStyleRule;
      if (style?.colorScheme) {
        const said = queries.get(rule) ?? style.colorScheme;
        if (/light/.test(said) && /dark/.test(said)) {
          queries.set(rule, said);
          style.setProperty('color-scheme', dark ? 'dark' : 'light', style.getPropertyPriority('color-scheme'));
        }
      }
      if ('cssRules' in rule) applyRules((rule as CSSGroupingRule).cssRules);
    }
  };
  const setMedia = (of: { media: MediaList }) => {
    const said = queries.get(of) ?? of.media?.mediaText;
    if (!said || !/prefers-color-scheme/i.test(said)) return;
    queries.set(of, said);
    const now = mediaIn(said, dark);
    if (of.media.mediaText !== now) of.media.mediaText = now;
  };
  const applyMode = () => {
    for (const styles of [...document.styleSheets, ...(document.adoptedStyleSheets ?? [])]) {
      setMedia(styles);
      try {
        applyRules(styles.cssRules);
      } catch {
        // From a CDN: its rules can't be read, so it follows the phone.
      }
    }
  };
  const nativeMatch = window.matchMedia.bind(window);
  const matching = new Set<() => void>();
  define(window, 'matchMedia', {
    writable: true,
    value: (query: string) => {
      if (!/prefers-color-scheme/i.test(query)) return nativeMatch(query);
      const list = new EventTarget() as EventTarget & Record<string, unknown>;
      const now = () => nativeMatch(mediaIn(query, dark)).matches;
      let was = now();
      const check = () => {
        if (now() === was) return;
        was = !was;
        const event = new MediaQueryListEvent('change', { matches: was, media: query });
        list.dispatchEvent(event);
        (list.onchange as ((e: Event) => void) | null)?.(event);
      };
      define(list, 'matches', { get: now });
      Object.assign(list, { media: query, onchange: null, addListener: (on: EventListener) => list.addEventListener('change', on), removeListener: (on: EventListener) => list.removeEventListener('change', on) });
      matching.add(check);
      return list;
    },
  });

  new MutationObserver((changes) => {
    let sheets = false;
    for (const change of changes) {
      if (change.type === 'attributes') look(change.target as Element);
      else if (change.type === 'characterData') sheets ||= change.target.parentElement instanceof HTMLStyleElement;
      else
        for (const node of change.addedNodes) {
          if (node instanceof Text && node.parentElement instanceof HTMLStyleElement) {
            restyle(node.parentElement);
            sheets = true;
          }
          if (!(node instanceof Element)) continue;
          for (const el of [node, ...node.querySelectorAll('*')]) {
            look(el);
            sheets ||= el instanceof HTMLStyleElement || el instanceof HTMLLinkElement;
          }
        }
    }
    if (sheets) applyMode();
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['src', 'srcset', 'poster', 'href', 'style'] });

  // --- What happens in it ---------------------------------------------------------------------------------------------------------

  // The browser tried an address put in as HTML before this could: not the page's error, the file is on its way.
  addEventListener(
    'error',
    (event) => {
      const el = event.target;
      if (!(el instanceof Element) || !event.isTrusted) return;
      const tried = nativeGetAttribute.call(el, 'src') ?? nativeGetAttribute.call(el, 'href');
      if (tried !== null && ownFile(tried) !== null) event.stopImmediatePropagation();
    },
    true,
  );
  addEventListener('message', (event) => {
    if (event.source !== parent) return;
    // The app's words, not the page's: its own listeners never see them.
    event.stopImmediatePropagation();
    const message = event.data as AppSays | OuterSays;
    if (message.type === 'theme') {
      ({ dark } = message);
      theme.textContent = message.css;
      applyMode();
      for (const check of matching) check();
    } else if (message.type === 'modules') {
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    } else bridge.take(message as AppSays);
  });
  addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const link = event.composedPath().find((el): el is HTMLAnchorElement => el instanceof HTMLAnchorElement && el.hasAttribute('href'));
    if (!link) return;
    const href = link.getAttribute('href')!;
    if (/^\s*javascript:/i.test(href)) return;
    event.preventDefault();
    if (link.hasAttribute('download') || /^(?:blob|data):/i.test(href)) return notice('download', link.download);
    go(href);
  });
  const submit = async (form: HTMLFormElement, by: HTMLElement | null) => {
    const data = new FormData(form, by);
    const said = (name: string) => by?.getAttribute(`form${name}`) ?? form.getAttribute(name) ?? '';
    const action = said('action') || entries[at]!.path;
    const fields = [...data].map(([k, v]) => [k, typeof v === 'string' ? v : v.name] as [string, string]);
    if (said('method').toLowerCase() !== 'post') {
      const path = pathOf(action);
      return go(path === null ? action : `${path.replace(/[?#].*$/s, '')}?${new URLSearchParams(fields)}`);
    }
    const request = new NativeRequest(`${INVALID}/`, { method: 'POST', body: said('enctype') === 'multipart/form-data' ? data : new URLSearchParams(fields) });
    go(action, false, { method: 'POST', headers: [['content-type', request.headers.get('content-type')!]], body: await request.arrayBuffer() });
  };
  addEventListener('submit', (event) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    if ((event.submitter?.getAttribute('formmethod') ?? form.getAttribute('method') ?? '').toLowerCase() === 'dialog') return form.closest('dialog')?.close(event.submitter?.getAttribute('value') ?? undefined);
    void submit(form, event.submitter);
  });
  define(HTMLFormElement.prototype, 'submit', { writable: true, value(this: HTMLFormElement) { void submit(this, null); } });

  const errors: string[] = [];
  addEventListener('error', (event) => event.message && errors.push(event.message));
  addEventListener('unhandledrejection', (event) => errors.push(String((event.reason as Error | null)?.message ?? event.reason)));
  addEventListener('DOMContentLoaded', () => {
    applyMode();
    say({ type: 'shown' });
    if (here().hash) toHash(here().hash);
    // Nothing on the page and something went wrong: said, or it is only an empty screen.
    setTimeout(() => {
      if (errors.length && !document.body.innerText.trim() && !document.querySelector('canvas, svg, img, video')) notice('error', errors[0]!);
    }, 3_000);
  });
  w.name = '';

  const self = document.currentScript;
  document.head.insertBefore(theme, self);
  addModules(boot.modules, boot.imports, self);
}
