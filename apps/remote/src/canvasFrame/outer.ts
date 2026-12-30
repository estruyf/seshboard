import { bytesOf, createBridge, typeOf, type CanvasAnswer } from './bridge.ts';
import type { AppSays, CanvasAsk, FrameSays } from './messages.ts';
import { rewriteModule } from './modules.ts';
import type { Boot, InnerSays, OuterSays } from './inner.ts';
import { importMapResolver, inlineCss, inScript, INVALID, jsonInScript, ownPath, rewriteLocation, withoutHash, type ResolveModule } from './rewrite.ts';

/** The script of the canvas's own page (`inner.ts`), put in at build time (`vite.config.ts`). */
declare const __CANVAS_INNER__: string;

/*
 * The page around a canvas on a phone (docs/canvases.md, On a phone): Seshboard's own code, in a sandboxed frame with an
 * opaque origin. It gets the canvas's page through the app, puts its scripts and styles in, and shows it in a second
 * sandboxed frame, whose origin is another opaque one: the canvas reaches neither this page nor the app. That frame has
 * no address and this page's policy, so nothing the canvas does can load anything from the site.
 */
function run(): void {
  const say = (message: FrameSays, transfer: Transferable[] = []) => parent.postMessage(message, '*', transfer);
  const bridge = createBridge((message) => say(message), 'o');
  let origin = '';
  let css = '';
  let dark = false;
  let frame: HTMLIFrameElement | null = null;
  /** Counts pages: what an earlier one asked for is nobody's any more. */
  let page = 0;
  let asked = new Set<string>();
  let resolver: ResolveModule = importMapResolver([], '/', '');
  let known = new Set<string>();

  const tell = (message: OuterSays) => frame?.contentWindow?.postMessage(message, '*');

  const get = (path: string, init: Partial<CanvasAsk> = {}) => bridge.ask({ method: 'GET', path, headers: [['accept', '*/*']], body: null, ...init });
  const loaded = async (path: string): Promise<CanvasAnswer | null> => {
    const answer = await get(path).catch(() => null);
    return answer && answer.elsewhere === null && answer.status >= 200 && answer.status < 300 ? answer : null;
  };
  const textOf = async (path: string): Promise<string | null> => {
    const answer = await loaded(path);
    return answer && new TextDecoder().decode(await bytesOf(answer.body));
  };
  const files = {
    file: async (path: string): Promise<string | null> => {
      const answer = await loaded(path);
      if (!answer) return null;
      const blob = new Blob([await bytesOf(answer.body)], { type: typeOf(answer) });
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    },
    sheet: textOf,
  };

  /** The canvas's modules from `paths` on, with everything they import, as the page's import map has them. */
  async function modules(paths: readonly string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const load = async (path: string): Promise<void> => {
      if (known.has(path)) return;
      known.add(path);
      const code = await textOf(path);
      if (code === null) {
        // Asked for again, it may be there.
        known.delete(path);
        return;
      }
      const isJson = /\.json(?:\?|$)/.test(path);
      try {
        const module = isJson ? { code: `export default ${code}`, imports: [] } : rewriteModule(code, path, origin, resolver);
        out[path] = module.code;
        await Promise.all(module.imports.map(load));
      } catch {
        // Not a module this can read: the browser says what is wrong with it.
        out[path] = code;
      }
    };
    await Promise.all(paths.map(load));
    return out;
  }

  /** Shows the canvas's page at `path` (from its address on, `#` included). */
  async function show(path: string, init: Partial<CanvasAsk> = {}): Promise<void> {
    const mine = ++page;
    for (const id of asked) say({ type: 'cancel', id });
    asked = new Set();
    try {
      const answer = await get(withoutHash(path), { ...init, headers: [['accept', 'text/html,application/xhtml+xml,*/*;q=0.8'], ...(init.headers ?? [])] });
      if (answer.elsewhere !== null) return void say({ type: 'link', url: new URL(answer.elsewhere, `${origin}${withoutHash(path)}`).href });
      const bytes = await bytesOf(answer.body);
      if (mine !== page) return;
      const html = asHtml(bytes, typeOf(answer));
      const at = `${answer.path}${/#.*$/s.exec(path)?.[0] ?? ''}`;
      const text = await prepare(html, at, mine);
      if (mine !== page) return;
      const next = document.createElement('iframe');
      next.setAttribute('sandbox', 'allow-scripts allow-forms');
      next.referrerPolicy = 'no-referrer';
      next.title = 'Canvas';
      next.style.colorScheme = dark ? 'dark' : 'light';
      next.srcdoc = text;
      frame?.remove();
      frame = next;
      document.body.append(next);
    } catch (error) {
      if (mine === page) say({ type: 'failed', message: (error as Error).message });
    }
  }

  function asHtml(bytes: ArrayBuffer, type: string): string {
    const [kind = '', charset] = [type.split(';')[0]!.trim().toLowerCase(), /charset="?([\w-]+)/i.exec(type)?.[1]];
    let decoder = new TextDecoder();
    try {
      decoder = new TextDecoder(charset);
    } catch {
      // A name this browser doesn't know: as UTF-8.
    }
    if (kind === '' || kind === 'text/html' || kind === 'application/xhtml+xml') return decoder.decode(bytes);
    const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    if (/^text\/|json|xml$|javascript/.test(kind) && kind !== 'image/svg+xml') return `<pre style="white-space:pre-wrap;overflow-wrap:anywhere">${safe(decoder.decode(bytes))}</pre>`;
    if (kind.startsWith('image/')) {
      let binary = '';
      for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
      return `<img alt="" style="max-width:100%" src="data:${safe(kind)};base64,${btoa(binary)}">`;
    }
    return '<p>This page of the canvas is a file a phone can’t show here.</p>';
  }

  /** The page with its scripts and styles in it, ready for a frame that can load nothing by itself. */
  async function prepare(html: string, path: string, mine: number): Promise<string> {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const all = <T extends Element>(selector: string) => [...doc.querySelectorAll<T & HTMLElement>(selector)].filter((el) => !el.closest('noscript, template'));
    const says = (notice: 'frame' | 'elsewhere', detail: string) => say({ type: 'notice', notice, detail });

    let base = withoutHash(path);
    const set = doc.querySelector('base[href]');
    if (set) base = withoutHash(ownPath(set.getAttribute('href')!, base, origin) ?? base);
    for (const el of doc.querySelectorAll('base')) el.remove();
    // Its own policy and a refresh are for a page with an address.
    for (const el of doc.querySelectorAll('meta[http-equiv]')) if (/content-security-policy|refresh/i.test(el.getAttribute('http-equiv')!)) el.remove();
    for (const el of doc.querySelectorAll('meta[name="color-scheme" i]')) if (/dark/i.test(el.getAttribute('content') ?? '') && /light/i.test(el.getAttribute('content')!)) el.setAttribute('content', dark ? 'dark' : 'light');
    if (doc.querySelector('iframe[src], frame, object[data], embed[src]')) says('frame', '');

    const maps = all<HTMLScriptElement>('script[type="importmap" i]').map((el) => {
      const text = el.textContent ?? '';
      el.remove();
      try {
        return JSON.parse(text) as { imports?: Record<string, unknown> };
      } catch {
        return {};
      }
    });
    resolver = importMapResolver(maps, base, origin);
    known = new Set();

    const wanted: string[] = [];
    const work: Array<Promise<void>> = [];
    const late: HTMLScriptElement[] = [];
    for (const el of all<HTMLScriptElement>('script')) {
      const type = (el.getAttribute('type') ?? '').trim().toLowerCase();
      const src = el.getAttribute('src');
      if (type === 'module') {
        el.removeAttribute('integrity');
        if (src === null) {
          const { code, imports } = rewriteModule(el.textContent ?? '', base, origin, resolver);
          wanted.push(...imports);
          el.textContent = inScript(code);
          continue;
        }
        const own = ownPath(src, base, origin);
        if (own === null) continue;
        wanted.push(withoutHash(own));
        el.removeAttribute('src');
        el.textContent = `import ${JSON.stringify(`${INVALID}${withoutHash(own)}`)};`;
        continue;
      }
      if (type && !/^(?:text|application)\/(?:x-)?(?:java|ecma)script$/.test(type)) continue;
      if (el.hasAttribute('nomodule')) {
        el.remove();
        continue;
      }
      if (src === null) {
        el.textContent = inScript(rewriteLocation(el.textContent ?? ''));
        continue;
      }
      const own = ownPath(src, base, origin);
      if (own === null) continue;
      // A deferred script runs when the page is there, in its turn: at the end is that place for one without an address.
      if (el.hasAttribute('defer') || el.hasAttribute('async')) late.push(el);
      for (const name of ['src', 'integrity', 'defer', 'async', 'crossorigin']) el.removeAttribute(name);
      work.push(
        textOf(withoutHash(own)).then((code) => {
          el.textContent = code === null ? `console.error(${JSON.stringify(`Couldn’t load ${own}`)})` : inScript(rewriteLocation(code));
        }),
      );
    }
    for (const el of late) doc.body.append(el);

    for (const el of all<HTMLLinkElement>('link')) {
      const rel = (el.getAttribute('rel') ?? '').toLowerCase();
      const own = ownPath(el.getAttribute('href') ?? '', base, origin);
      if (!/(^|\s)stylesheet(\s|$)/.test(rel)) {
        // Icons, hints and a manifest: nothing here uses them.
        if (own !== null || !/dns-prefetch|preconnect/.test(rel)) el.remove();
        continue;
      }
      if (own === null || /alternate/.test(rel)) continue;
      const style = doc.createElement('style');
      for (const name of ['media', 'id', 'title', 'class']) if (el.hasAttribute(name)) style.setAttribute(name, el.getAttribute(name)!);
      // Loaded as a print sheet and turned on by its `onload`: it is here already.
      if (el.hasAttribute('onload')) style.removeAttribute('media');
      el.replaceWith(style);
      work.push(
        textOf(withoutHash(own)).then(async (text) => {
          style.textContent = text === null ? '' : inStyle(await inlineCss(text, withoutHash(own), origin, files));
        }),
      );
    }
    for (const el of all<HTMLStyleElement>('style')) {
      const text = el.textContent ?? '';
      if (text) work.push(inlineCss(text, base, origin, files).then((to) => void (el.textContent = inStyle(to))));
    }
    for (const el of all<HTMLElement>('[style*="url("]')) work.push(inlineCss(el.getAttribute('style')!, base, origin, files).then((to) => el.setAttribute('style', to)));
    // What the page's own script (`inner.ts`) gets once it runs, so the page shows first.
    for (const el of all('img, source, video, audio, track, input[type="image"]')) {
      for (const name of ['src', 'srcset', 'poster']) {
        const value = el.getAttribute(name);
        if (value === null) continue;
        if (name === 'srcset' ? value.split(',').some((part) => ownPath(part.trim().split(/\s+/)[0] ?? '', base, origin) !== null) : ownPath(value, base, origin) !== null) {
          el.setAttribute(`data-sb-${name}`, value);
          el.removeAttribute(name);
        } else if (/^(?:https?:)?\/\//i.test(value)) says('elsewhere', value);
      }
    }
    for (const el of all('*')) for (const { name, value } of [...el.attributes]) if (name.startsWith('on') && value.includes('location')) el.setAttribute(name, rewriteLocation(value));

    const [code] = await Promise.all([modules(wanted), ...work]);
    const boot: Boot = { prefix: `p${mine}-`, origin, base, path, css, dark, modules: code, imports: elsewhereImports(maps) };
    const head = `<base href="${INVALID}${base.replace(/&/g, '&amp;').replace(/"/g, '%22')}"><script>${inScript(__CANVAS_INNER__)}(${jsonInScript(boot)})</script>`;
    const attributes = (el: Element) => [...el.attributes].map(({ name, value }) => ` ${name}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('');
    // In standards mode only when the page is: without its doctype it isn't there either.
    return `${doc.compatMode === 'CSS1Compat' ? '<!doctype html>' : ''}<html${attributes(doc.documentElement)}><head>${head}${doc.head.innerHTML}</head>${doc.body.outerHTML}</html>`;
  }

  /** What the page's map sends to another site, as it stands. */
  const elsewhereImports = (maps: ReadonlyArray<{ imports?: Record<string, unknown> }>): Record<string, string> =>
    Object.fromEntries(maps.flatMap((map) => Object.entries(map.imports ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && /^https:/.test(entry[1]) && ownPath(entry[1], '/', origin) === null)));

  addEventListener('message', (event) => {
    if (event.source === parent) {
      const message = event.data as AppSays;
      if (message.type === 'start') {
        ({ origin, css, dark } = message);
        void show(message.path);
      } else if (message.type === 'theme') {
        ({ css, dark } = message);
        if (frame) frame.style.colorScheme = dark ? 'dark' : 'light';
        tell({ type: 'theme', css, dark });
      } else if (!bridge.take(message) && asked.has(message.id)) {
        if (message.type === 'fail' || !message.more) asked.delete(message.id);
        frame?.contentWindow?.postMessage(message, '*');
      }
      return;
    }
    if (!frame || event.source !== frame.contentWindow) return;
    // The canvas's own words: only these, and what it asks for carries this page's number, so ids of two pages differ.
    const message = event.data as InnerSays;
    if (typeof message !== 'object' || message === null) return;
    switch (message.type) {
      case 'ask':
        if (typeof message.id !== 'string' || message.id.startsWith('o')) return;
        asked.add(message.id);
        return say(message, message.body instanceof ArrayBuffer ? [message.body] : []);
      case 'cancel':
        if (asked.delete(message.id)) say({ type: 'cancel', id: message.id });
        return;
      case 'go':
        return void show(String(message.path), message.form ? { method: message.form.method, headers: message.form.headers, body: message.form.body } : {});
      case 'modules':
        return void modules((message.paths ?? []).map(String)).then((code) => tell({ type: 'modules', id: message.id, modules: code }));
      case 'shown':
      case 'link':
      case 'notice':
        return say(message);
    }
  });
  say({ type: 'ready' });
}

/** CSS for inside a `<style>`. */
const inStyle = (css: string): string => css.replace(/<(?=\/style)/gi, '\\3c ');

// Only in a sandboxed frame: opened as a page of the site it would have the site's own origin, so it does nothing.
if (self.origin === 'null' && parent !== self) run();
