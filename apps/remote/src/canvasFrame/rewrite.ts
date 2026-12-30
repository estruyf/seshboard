/*
 * What a canvas's page needs changed to run in the phone's frame (docs/canvases.md, On a phone), as pure functions. The
 * page runs where nothing it asks for has an address: every file of its canvas comes through the computer's
 * connection, so what names one has to be found and swapped for its content.
 */

/** The address the page thinks it is at. The name can't exist (RFC 2606), so a request that slips through reaches nobody. */
export const INVALID = 'http://canvas.invalid';

/**
 * The path on the canvas that `url` means, seen from `base` (a path there), or null when it is somewhere else. `origin`
 * is the canvas's address on its computer, which a page may name in full.
 */
export function ownPath(url: string, base: string, origin: string): string | null {
  let to: URL;
  let home: URL;
  try {
    to = new URL(url.trim(), `${INVALID}${base}`);
    home = new URL(origin);
  } catch {
    return null;
  }
  const loopback = (host: string) => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(host);
  const own = to.origin === INVALID || to.origin === home.origin || (to.protocol === home.protocol && to.port === home.port && loopback(to.hostname) && loopback(home.hostname));
  return own ? `${to.pathname}${to.search}${to.hash}` : null;
}

/** The same without what follows `#`, which is never sent. */
export const withoutHash = (path: string): string => path.replace(/#.*$/s, '');

const PROPERTIES = 'href|origin|protocol|host|hostname|port|pathname|search|hash|assign|replace|reload|toString|searchParams';

/**
 * Lets a script read and change its address: `location` itself can't be replaced in a browser, so `location.search`
 * becomes `__sbLocation(location).search`, which answers for the page's own and leaves anything else named `location`
 * alone. Only where a known property follows, or where it is a whole value (`= location;`).
 */
export function rewriteLocation(code: string): string {
  if (!code.includes('location')) return code;
  return code
    .replace(new RegExp(`(?<![\\w$.'"\`-])((?:(?:window|document|self|globalThis)\\s*\\.\\s*)?location)(?=\\s*(?:\\?\\.|\\.)\\s*(?:${PROPERTIES})\\b)`, 'g'), '__sbLocation($1)')
    .replace(/(?<!__sbLocation)([=(,]\s*)((?:window|document|self|globalThis)\s*\.\s*location)(?=\s*[;,)\n}])/g, '$1__sbLocation($2)')
    .replace(/(=\s*)(location)(?=\s*[;\n])/g, '$1__sbLocation($2)')
    .replace(/(?<![\w$.'"`-])(?:window|document|self|globalThis)\s*\.\s*location(\s*=(?!=))/g, '__sbHost.location$1');
}

/** Resolves a specifier: an own module's path, or an address elsewhere; null for a name nobody maps. */
export type ResolveModule = (specifier: string, from: string) => { path: string } | { url: string } | null;

/** A page's import map, with what it maps to the canvas's own modules. */
export function importMapResolver(maps: ReadonlyArray<{ imports?: Record<string, unknown> }>, base: string, origin: string): ResolveModule {
  const entries: Array<[string, string]> = maps.flatMap((map) => Object.entries(map.imports ?? {}).flatMap(([key, to]) => (typeof to === 'string' ? [[key, to] as [string, string]] : [])));
  // The longest match first, as a browser picks it.
  entries.sort(([a], [b]) => b.length - a.length);
  const at = (url: string, from: string): { path: string } | { url: string } | null => {
    const own = ownPath(url, from, origin);
    if (own !== null) return { path: withoutHash(own) };
    return /^https?:/.test(url) ? { url } : null;
  };
  return (specifier, from) => {
    for (const [key, to] of entries) {
      if (specifier === key) return at(to, base);
      if (key.endsWith('/') && specifier.startsWith(key)) return at(to + specifier.slice(key.length), base);
    }
    return /^(?:\.{0,2}\/|https?:|\/)/.test(specifier) ? at(specifier, from) : null;
  };
}

const CSS_REFERENCE =
  /\/\*[\s\S]*?\*\/|@import\s+(?:url\(\s*)?(?:"(?<i1>[^"]+)"|'(?<i2>[^']+)'|(?<i3>[^"')\s;]+))\s*\)?(?<media>[^;]*);|url\(\s*(?:"(?<u1>(?:\\.|[^"\\])*)"|'(?<u2>(?:\\.|[^'\\])*)'|(?<u3>(?:\\.|[^"')\\\s])*))\s*\)/gi;

export interface CssFiles {
  /** A file's `data:` or `blob:` address; null when it can't be had. */
  file(path: string): Promise<string | null>;
  /** An imported sheet's text. */
  sheet(path: string): Promise<string | null>;
}

/**
 * A style sheet with what it loads from the canvas put in. An import from elsewhere stays, and goes first: a browser
 * only takes one there.
 */
export async function inlineCss(css: string, base: string, origin: string, files: CssFiles): Promise<string> {
  const elsewhere: string[] = [];
  const text = await inline(css, base, origin, files, elsewhere, 0);
  return [...elsewhere, text].join('\n');
}

async function inline(css: string, base: string, origin: string, files: CssFiles, elsewhere: string[], depth: number): Promise<string> {
  if (!/url\(|@import/i.test(css)) return css;
  const parts: Array<string | Promise<string>> = [];
  let at = 0;
  for (const match of css.matchAll(CSS_REFERENCE)) {
    const { i1, i2, i3, media = '', u1, u2, u3 } = match.groups!;
    parts.push(css.slice(at, match.index));
    at = match.index + match[0].length;
    const imported = i1 ?? i2 ?? i3;
    if (imported !== undefined) {
      const path = ownPath(imported, base, origin);
      if (path === null) elsewhere.push(match[0]);
      else if (depth < 8) parts.push(files.sheet(withoutHash(path)).then(async (text) => (text === null ? '' : wrapped(await inline(text, withoutHash(path), origin, files, elsewhere, depth + 1), media.trim()))));
      continue;
    }
    const wanted = (u1 ?? u2 ?? u3)?.replace(/\\(.)/g, '$1');
    const path = !wanted || wanted.startsWith('#') || /^(?:data|blob):/i.test(wanted) ? null : ownPath(wanted, base, origin);
    // One that isn't there is an empty file, not another try at an address that can't answer.
    parts.push(path === null ? match[0] : files.file(withoutHash(path)).then((to) => (to === null ? 'url("data:,")' : `url("${to}${/#.*$/.exec(path)?.[0] ?? ''}")`)));
  }
  parts.push(css.slice(at));
  return (await Promise.all(parts)).join('');
}

/** An imported sheet under what its `@import` said: `layer(base) supports(…) screen`. */
function wrapped(css: string, conditions: string): string {
  const layer = /(?:^|\s)layer(?:\(([^)]*)\))?/i.exec(conditions);
  const supports = /(?:^|\s)supports\((.*?)\)(?=\s|$)/i.exec(conditions);
  const media = conditions.replace(layer?.[0] ?? '', '').replace(supports?.[0] ?? '', '').trim();
  let out = css;
  if (layer) out = `@layer ${layer[1] ?? ''} {${out}}`;
  if (supports) out = `@supports (${supports[1]}) {${out}}`;
  return media ? `@media ${media} {${out}}` : out;
}

/** A media query as it reads in this mode: the phone's own light or dark can differ from the app's. */
export const mediaIn = (query: string, dark: boolean): string =>
  query.replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi, (_all, scheme: string) => ((scheme.toLowerCase() === 'dark') === dark ? '(min-width: 0px)' : '(max-width: 0px)'));

/** Text for inside a `<script>`: nothing in it ends the element early. */
export const inScript = (code: string): string => code.replace(/<(?=\/script|!--)/gi, '\\x3c');

/** JSON for inside a `<script>`. */
export const jsonInScript = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c');

/** The lines of a live answer (`text/event-stream`), as they come in. Returns what is left for the next piece. */
export function readEvents(buffer: string, on: (event: { type: string; data: string; id: string | null; retry: number | null }) => void): string {
  const text = buffer.replace(/\r\n?/g, '\n');
  const blocks = text.split('\n\n');
  const rest = blocks.pop()!;
  for (const block of blocks) {
    const event = { type: 'message', data: [] as string[], id: null as string | null, retry: null as number | null };
    for (const line of block.split('\n')) {
      const colon = line.indexOf(':');
      if (colon === 0) continue;
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'data') event.data.push(value);
      else if (field === 'event') event.type = value || 'message';
      else if (field === 'id') event.id = value;
      else if (field === 'retry' && /^\d+$/.test(value)) event.retry = Number(value);
    }
    on({ ...event, data: event.data.join('\n') });
  }
  return rest;
}
