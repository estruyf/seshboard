import { describe, expect, it } from 'vitest';
import { importMapResolver, inlineCss, inScript, INVALID, jsonInScript, mediaIn, ownPath, readEvents, rewriteLocation } from './rewrite.ts';
import { rewriteModule } from './modules.ts';

const ORIGIN = 'http://127.0.0.1:51234';

describe('ownPath', () => {
  it('reads an address from the page it is on', () => {
    expect(ownPath('app.js', '/pages/week', ORIGIN)).toBe('/pages/app.js');
    expect(ownPath('/api/week?of=3#top', '/pages/week', ORIGIN)).toBe('/api/week?of=3#top');
    expect(ownPath(`${ORIGIN}/a`, '/', ORIGIN)).toBe('/a');
    expect(ownPath('http://localhost:51234/a', '/', ORIGIN)).toBe('/a');
  });

  it('knows what is not the canvas: another port, another site, another kind of address', () => {
    for (const url of ['http://127.0.0.1:22/', 'http://localhost:51235/a', 'https://127.0.0.1:51234/', 'https://example.com/a', '//example.com/a', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'http://[']) expect(ownPath(url, '/', ORIGIN), url).toBeNull();
  });
});

describe('rewriteLocation', () => {
  it('changes the page’s location, and nothing else that is named so', () => {
    expect(rewriteLocation('const q = location.search;')).toBe('const q = __sbLocation(location).search;');
    expect(rewriteLocation('window.location.href = "/a"')).toBe('__sbLocation(window.location).href = "/a"');
    expect(rewriteLocation('window.location = "/a"')).toBe('__sbHost.location = "/a"');
    for (const same of ['ride.location.search', 'const location = 3', 'myLocation.href', '"location.href"', 'x.location = 1']) expect(rewriteLocation(same), same).toBe(same);
  });
});

describe('inlineCss', () => {
  const files = {
    file: async (path: string) => (path === '/gone.png' ? null : `data:,${path}`),
    sheet: async (path: string) => ({ '/css/base.css': 'a{background:url(dot.svg)}', '/css/loop.css': '@import "loop.css";b{}' })[path] ?? null,
  };
  it('puts in what the sheet loads, seen from the sheet that names it', async () => {
    expect(await inlineCss('@import "css/base.css" screen;p{background:url("../x.png")}', '/app/', ORIGIN, { ...files, sheet: async (path) => (path === '/app/css/base.css' ? 'a{background:url(dot.svg)}' : null) })).toBe('@media screen {a{background:url("data:,/app/css/dot.svg")}}p{background:url("data:,/x.png")}');
  });
  it('leaves data, fragments and other sites, and empties what is not there', async () => {
    expect(await inlineCss('a{b:url(data:,x);c:url(#g);d:url(https://e.com/x)}', '/', ORIGIN, files)).toBe('a{b:url(data:,x);c:url(#g);d:url(https://e.com/x)}');
    expect(await inlineCss('a{b:url(gone.png)}', '/', ORIGIN, files)).toBe('a{b:url("data:,")}');
  });
  it('ends when a sheet imports itself', async () => {
    expect(await inlineCss('@import "/css/loop.css";', '/', ORIGIN, files)).toContain('b{}');
  });
});

describe('rewriteModule', () => {
  const resolve = importMapResolver([{ imports: { chart: './lib/chart.js', 'lib/': '/lib/', far: 'https://cdn.jsdelivr.net/npm/x' } }], '/', ORIGIN);
  it('names every module of the canvas by an address that is mapped, and lists them', () => {
    const { code, imports } = rewriteModule('import c from "chart"; import "./a.js"; import f from "far"; export * from "lib/b.js"; import("./late.js"); import(name); import.meta.url;', '/pages/app.js', ORIGIN, resolve);
    expect(imports).toEqual(['/lib/chart.js', '/pages/a.js', '/lib/b.js', '/pages/late.js']);
    expect(code).toContain(`from "${INVALID}/lib/chart.js"`);
    expect(code).toContain('from "https://cdn.jsdelivr.net/npm/x"');
    expect(code).toContain('__sbImport("/pages/app.js",name)');
    expect(code).toContain(`({url:"${ORIGIN}/pages/app.js"})`);
  });
  it('leaves a name nobody maps, so the browser says so', () => {
    expect(rewriteModule('import x from "react";', '/a.js', ORIGIN, resolve)).toEqual({ code: 'import x from "react";', imports: [] });
  });
});

it('nothing put in a script ends it', () => {
  expect(inScript('"</script><!--"')).not.toMatch(/<\/script|<!--/);
  expect(jsonInScript({ a: '</script>' })).not.toContain('<');
});

it('a media query answers for the app’s mode', () => {
  expect(mediaIn('(prefers-color-scheme: dark) and (min-width: 3px)', true)).toBe('(min-width: 0px) and (min-width: 3px)');
  expect(mediaIn('(prefers-color-scheme: light)', true)).toBe('(max-width: 0px)');
});

it('reads live events across pieces', () => {
  const got: Array<{ type: string; data: string }> = [];
  const on = (e: { type: string; data: string }) => void got.push({ type: e.type, data: e.data });
  const rest = readEvents('event: ride\ndata: 1\ndata: 2\n\n: ping\n\ndata: ha', on);
  expect(readEvents(`${rest}lf\n\n`, on)).toBe('');
  expect(got.filter((e) => e.data)).toEqual([{ type: 'ride', data: '1\n2' }, { type: 'message', data: 'half' }]);
});
