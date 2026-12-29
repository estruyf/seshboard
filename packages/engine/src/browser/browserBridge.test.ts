import { connect } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { BrowserAnswer, BrowserAsk, BrowserToolRequest, CompanionContract, HandlerContext } from '@seshboard/protocol';
import { SharedTabs } from '../companion/sharedTabs.ts';
import { BrowserBridge, type BrowserBridgeDeps } from './browserBridge.ts';

const BASE = { command: '/app/Seshboard', args: ['browser-mcp.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };
const cleanup: Array<() => void> = [];
afterEach(() => cleanup.splice(0).forEach((done) => done()));

function bridge(overrides: Partial<BrowserBridgeDeps> = {}) {
  const runs: BrowserToolRequest[] = [];
  const asked: BrowserAsk[] = [];
  const kept: Array<{ kind: string; site: string }> = [];
  const b = new BrowserBridge({
    run: async (request) => (runs.push(request), { text: `ran ${request.tool}` }),
    // snapshot works on a local page; every other tool on app.example.com.
    where: async (_sessionId, tool, args) => ({ url: tool === 'open' ? String(args.url) : tool === 'snapshot' ? 'http://localhost:3000/' : 'https://app.example.com/page', profile: null }),
    sites: () => ({ sites: [], scriptSites: [], project: true }),
    enabled: () => true,
    scripts: () => true,
    takenOver: () => false,
    ask: async (_sessionId, ask) => (asked.push(ask), 'deny'),
    keep: (_sessionId, kind, site) => kept.push({ kind, site }),
    log: () => {},
    ...overrides,
  });
  cleanup.push(() => b.close());
  return { b, runs, asked, kept };
}

const token = (server: { env: Record<string, string> }) => server.env.SESHBOARD_BROWSER_TOKEN!;

describe('BrowserBridge', () => {
  it('refuses every tool while someone on another computer uses the page, also when they took it while a card waited', async () => {
    let taken = true;
    let asked = 0;
    const { b, runs } = bridge({ takenOver: () => taken, ask: async () => (asked++, (taken = true), 'once') });
    const t = token(await b.serverFor(BASE, () => 's1'));
    for (const tool of ['open', 'snapshot', 'read', 'click', 'screenshot'] as const) expect(await b.handle({ id: 1, token: t, tool, args: { url: 'http://localhost:3000/' } }), tool).toMatchObject({ error: true, text: expect.stringContaining('took over') });
    // No card for a page it can't use, and a shared tab is another page.
    expect(asked).toBe(0);
    expect((await b.handle({ id: 1, token: t, tool: 'shared_tabs', args: {} })).text).not.toContain('took over');
    expect((await b.handle({ id: 1, token: t, tool: 'read', args: { sharedTab: 'x' } })).text).not.toContain('took over');
    taken = false;
    expect(await b.handle({ id: 1, token: t, tool: 'snapshot', args: {} })).toEqual({ text: 'ran snapshot' });
    // On another site it asks first.
    expect(await b.handle({ id: 1, token: t, tool: 'click', args: { ref: 'e1' } })).toMatchObject({ error: true, text: expect.stringContaining('took over') });
    expect(runs).toHaveLength(1);
  });

  it('keeps what a tool gives from the agent when someone took the page over while it ran', async () => {
    let taken = false;
    const { b } = bridge({ takenOver: () => taken, run: async () => ((taken = true), { text: 'hunter2' }) });
    const t = token(await b.serverFor(BASE, () => 's1'));
    const result = await b.handle({ id: 1, token: t, tool: 'snapshot', args: {} });
    expect(result).toMatchObject({ error: true, text: expect.stringContaining('took over') });
    expect(JSON.stringify(result)).not.toContain('hunter2');
  });

  it('lists the sites allowed for a session, and asks again once one is taken back', async () => {
    const changed: string[] = [];
    let asks = 0;
    const { b } = bridge({ ask: async () => (asks++, 'session'), allowedChanged: (id) => changed.push(id) });
    const t = token(await b.serverFor(BASE, () => 's1'));
    const click = () => b.handle({ id: 1, token: t, tool: 'click', args: { ref: 'e1' } });
    await click();
    await click();
    expect(asks).toBe(1);
    expect(b.allowedFor('s1')).toEqual({ sites: ['https://app.example.com'], scriptSites: [] });
    expect(b.allowedFor('s2')).toEqual({ sites: [], scriptSites: [] });
    b.forget('s1', 'scripts', 'https://app.example.com');
    expect(changed).toEqual(['s1']);
    b.forget('s1', 'site', 'https://app.example.com');
    expect(changed).toEqual(['s1', 's1']);
    expect(b.allowedFor('s1').sites).toEqual([]);
    await click();
    expect(asks).toBe(2);
    await b.handle({ id: 2, token: t, tool: 'evaluate', args: { script: '1' } });
    expect(b.allowedFor('s1').scriptSites).toEqual(['https://app.example.com']);
    b.forget('s1', 'scripts', 'https://app.example.com');
    expect(b.allowedFor('s1')).toEqual({ sites: ['https://app.example.com'], scriptSites: [] });
  });

  it('routes only approved reads to the sharing connection, never to the panel or another session', async () => {
    const tabs = new SharedTabs();
    const other: HandlerContext<CompanionContract> = { emit() {}, onDispose() {} };
    const owner: HandlerContext<CompanionContract> = {
      onDispose() {},
      emit(name, payload) {
        if (name !== 'tabs.read' || !('requestId' in payload)) throw new Error('Unexpected event');
        tabs.answer(other, payload.requestId, { text: 'wrong browser' });
        tabs.answer(owner, payload.requestId, { text: JSON.stringify(payload) });
      },
    };
    const id = crypto.randomUUID();
    tabs.attach(owner, { id, sessionId: 'one', origin: 'https://example.org', mode: 'read' });
    const { b, runs, asked } = bridge({ sharedTabs: () => tabs });
    const one = token(await b.serverFor(BASE, () => 'one'));
    const two = token(await b.serverFor(BASE, () => 'two'));
    const call = { id: 1, token: one, tool: 'read', args: { sharedTab: id, offset: 20 } };
    expect((await b.handle({ ...call, token: two, tool: 'shared_tabs', args: {} })).text).toBe('[]');
    expect((await b.handle({ ...call, token: two })).error).toBe(true);
    expect((await b.handle({ ...call, tool: 'click' })).error).toBe(true);
    expect(asked).toHaveLength(0);
    expect((await b.handle(call)).error).toBe(true);
    expect(asked[0]?.site).toBe('https://example.org');
    const allowed = bridge({ sharedTabs: () => tabs, ask: async () => 'once' });
    const key = token(await allowed.b.serverFor(BASE, () => 'one'));
    const reply = await allowed.b.handle({ ...call, token: key });
    expect(JSON.parse(reply.text)).toMatchObject({ id, tool: 'read', offset: 20 });
    expect([...runs, ...allowed.runs]).toEqual([]);
  });

  it('reads a uniquely named shared host without opening a copy or guessing between tabs', async () => {
    const tabs = new SharedTabs();
    const owner: HandlerContext<CompanionContract> = {
      onDispose() {},
      emit(name, payload) {
        if (name !== 'tabs.read' || !('requestId' in payload)) throw new Error('Unexpected event');
        tabs.answer(owner, payload.requestId, { text: 'live draft' });
      },
    };
    const origin = 'https://www.eliostruyf.com';
    const attach = (sessionId: string) => tabs.attach(owner, { id: crypto.randomUUID(), sessionId, origin, mode: 'control' });
    attach('one');
    attach('two');
    const asked: BrowserAsk[] = [];
    const { b, runs } = bridge({ sharedTabs: () => tabs, ask: async (_, ask) => { asked.push(ask); return 'once'; } });
    const key = token(await b.serverFor(BASE, () => 'one'));
    const call = (tool: string) => b.handle({ id: 1, token: key, tool, args: { sharedTab: 'eliostruyf.com' } });
    expect((await call('read')).text).toBe('live draft');
    expect(asked[0]?.site).toBe(origin);
    expect((await call('press')).error).toBe(true);
    attach('one');
    expect((await call('snapshot')).text).toContain('Several shared tabs');
    expect(runs).toEqual([]);
  });

  it('only dispatches validated actions to the specific tab granted full control', async () => {
    const tabs = new SharedTabs();
    const owner: HandlerContext<CompanionContract> = {
      onDispose() {},
      emit(name, payload) {
        if (name !== 'tabs.act' || !('action' in payload) || !('requestId' in payload)) throw new Error('Unexpected event');
        tabs.answer(owner, payload.requestId, { text: JSON.stringify(payload.action) });
      },
    };
    const sessionId = 'one';
    const origin = 'https://example.org';
    const id = crypto.randomUUID();
    const other = crypto.randomUUID();
    tabs.attach(owner, { id, sessionId, origin, mode: 'control' });
    tabs.attach(owner, { id: other, sessionId, origin, mode: 'read' });
    const asked: BrowserAsk[] = [];
    const { b, runs } = bridge({ sharedTabs: () => tabs, scripts: () => false, ask: async (_, ask) => { asked.push(ask); return 'once'; } });
    const key = token(await b.serverFor(BASE, () => sessionId));
    const call = (tool: string, args: Record<string, unknown>) => b.handle({ id: 1, token: key, tool, args: { sharedTab: id, ...args } });
    expect((await call('click', { ref: 'one', sharedTab: other })).error).toBe(true);
    expect((await call('evaluate', { script: 'document.title' })).error).toBe(true);
    expect((await b.handle({ id: 1, token: key, tool: 'shared_script', args: { script: 'document.title' } })).error).toBe(true);
    expect((await call('type', { ref: 'one' })).error).toBe(true);
    expect(asked).toHaveLength(0);
    for (const action of [{ tool: 'click', ref: 'one' }, { tool: 'type', ref: 'two', text: 'draft', submit: true }, { tool: 'press', key: 'Escape' }]) {
      expect(JSON.parse((await call(action.tool, action)).text)).toEqual(action);
    }
    expect(asked.map((a) => a.site)).toEqual([origin, origin, origin]);
    for (const args of [
      { script: 'alert("test")', sharedTab: other },
      { script: 'a'.repeat(20001) },
      { script: 'alert("test")', offset: 1 },
    ]) expect((await call('shared_script', args)).error).toBe(true);
    expect(asked).toHaveLength(3);
    const script = 'document.querySelectorAll("h1").length';
    expect(JSON.parse((await call('shared_script', { script })).text)).toEqual({ tool: 'evaluate', script });
    expect(asked.at(-1)).toMatchObject({ kind: 'site', tool: 'shared_script', site: origin });
    for (const args of [{ sharedTab: other }, { get: '//another.example/path' }, { get: '/api', filter: 'api' }, { method: 'POST' }]) {
      expect((await call('shared_network', args)).error).toBe(true);
    }
    expect(JSON.parse((await call('shared_network', { get: '/api/health' })).text)).toEqual({ tool: 'shared_network', get: `${origin}/api/health` });
    expect(JSON.parse((await call('shared_network', { filter: 'api' })).text)).toEqual({ tool: 'shared_network', filter: 'api' });
    expect(runs).toEqual([]);
  });

  it('checks the destination before opening an external tab and never grants access to it automatically', async () => {
    const tabs = new SharedTabs();
    const opened: string[] = [];
    const owner: HandlerContext<CompanionContract> = {
      onDispose() {},
      emit(name, payload) {
        if (name !== 'tabs.open' || !('url' in payload) || !('requestId' in payload)) throw new Error('Unexpected event');
        opened.push(payload.url);
        tabs.answer(owner, payload.requestId, { text: 'Opened' });
      },
    };
    const id = crypto.randomUUID();
    const origin = 'https://example.org';
    tabs.attach(owner, { id, origin, sessionId: 'one', mode: 'control' });
    const readOnly = crypto.randomUUID();
    tabs.attach(owner, { id: readOnly, origin, sessionId: 'one', mode: 'read' });
    const { b, asked, runs } = bridge({ sharedTabs: () => tabs, sites: () => ({ sites: [origin], scriptSites: [], project: true }) });
    const key = token(await b.serverFor(BASE, () => 'one'));
    const open = (url: string, sharedTab = id) => b.handle({ id: 1, token: key, tool: 'open', args: { sharedTab, url } });
    expect((await open(origin, readOnly)).error).toBe(true);
    expect((await open('file:///tmp/page.html')).error).toBe(true);
    expect((await open('https://other.test/')).error).toBe(true);
    expect(asked.map((ask) => ask.site)).toEqual(['https://other.test']);
    expect((await open(`${origin}/next`)).text).toBe('Opened');
    expect(opened).toEqual([`${origin}/next`]);
    expect(tabs.list('one')).toHaveLength(2);
    expect(runs).toEqual([]);
  });

  it('links one new grant to the open call’s session and approved origin only while the source has control', async () => {
    const tabs = new SharedTabs();
    let requestId = '';
    const owner: HandlerContext<CompanionContract> = {
      onDispose() {},
      emit(name, payload) {
        if (name === 'tabs.open' && 'requestId' in payload) requestId = payload.requestId;
      },
    };
    const source = crypto.randomUUID();
    const origin = 'https://example.org';
    tabs.attach(owner, { id: source, origin: 'http://localhost:4329', sessionId: 'one', mode: 'control' });
    const open = () => tabs.run('one', source, { tool: 'open', url: `${origin}/blog` });
    const result = open();
    const child = { id: crypto.randomUUID(), origin, requestId };
    expect(() => tabs.inherit({ ...owner }, child)).toThrow();
    expect(() => tabs.inherit(owner, { ...child, origin: 'https://other.test' })).toThrow();
    tabs.inherit(owner, child);
    expect(() => tabs.inherit(owner, { ...child, id: crypto.randomUUID() })).toThrow();
    tabs.answer(owner, requestId, { text: 'Opened' });
    await result;
    expect(tabs.list('one')).toContainEqual({ id: child.id, origin, mode: 'control' });
    expect(tabs.list('two')).toEqual([]);
    const next = open();
    tabs.setLevel(source, owner, 'read');
    expect(() => tabs.inherit(owner, { id: crypto.randomUUID(), requestId, origin })).toThrow();
    tabs.revoke('one');
    expect((await next).error).toBe(true);
    expect(tabs.list('one')).toEqual([]);
  });

  it('stops both modes for one session, notifying each browser and cancelling pending calls', async () => {
    const tabs = new SharedTabs();
    const stopped: string[] = [];
    const owner: HandlerContext<CompanionContract> = {
      onDispose() {},
      emit(name, payload) {
        if (name === 'tabs.stopped' && 'id' in payload) stopped.push(payload.id);
      },
    };
    const origin = 'https://example.org';
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    const third = crypto.randomUUID();
    tabs.attach(owner, { id: first, sessionId: 'one', origin, mode: 'read' });
    tabs.attach({ ...owner }, { id: second, sessionId: 'one', origin, mode: 'control' });
    tabs.attach(owner, { id: third, sessionId: 'two', origin, mode: 'control' });
    const pending = tabs.run('one', second, { tool: 'click', ref: 'button' });
    tabs.revoke('one');
    await expect(pending).resolves.toMatchObject({ error: true });
    expect(stopped).toEqual([first, second]);
    expect(tabs.status('one')).toEqual([]);
    expect(tabs.status('two')).toEqual([{ origin, mode: 'control' }]);
  });

  it('cancels pending reads on disconnect and rechecks sharing after a permission prompt', async () => {
    const tabs = new SharedTabs();
    let disconnect = () => {};
    const owner = { emit() {}, onDispose(done: () => void) { disconnect = done; } };
    const id = crypto.randomUUID();
    tabs.attach(owner, { id, sessionId: 'one', origin: 'https://example.org', mode: 'read' });
    const pending = tabs.run('one', id, { tool: 'snapshot', offset: 0 });
    const { b, runs } = bridge({ sharedTabs: () => tabs, ask: async () => { disconnect(); return 'once'; } });
    const server = await b.serverFor(BASE, () => 'one');
    expect((await b.handle({ id: 1, token: token(server), tool: 'read', args: { sharedTab: id } })).error).toBe(true);
    await expect(pending).resolves.toMatchObject({ error: true });
    expect(tabs.list('one')).toEqual([]);
    expect(runs).toEqual([]);
  });

  it('runs a call on an allowed site for the session its token belongs to', async () => {
    const { b, runs } = bridge();
    const server = await b.serverFor(BASE, () => 'session-1');
    expect(server.env).toMatchObject({ ELECTRON_RUN_AS_NODE: '1', SESHBOARD_BROWSER_SOCKET: expect.any(String), SESHBOARD_BROWSER_TOKEN: expect.any(String) });
    await expect(b.handle({ id: 1, token: token(server), tool: 'snapshot', args: {} })).resolves.toEqual({ text: 'ran snapshot' });
    expect(runs).toEqual([{ sessionId: 'session-1', tool: 'snapshot', args: {} }]);
  });

  it('asks before another site, and runs nothing when you decline', async () => {
    const { b, runs, asked } = bridge();
    const server = await b.serverFor(BASE, () => 'session-1');
    const declined = await b.handle({ id: 2, token: token(server), tool: 'click', args: { ref: 'e1' } });
    expect(asked).toEqual([{ kind: 'site', site: 'https://app.example.com', tool: 'click', input: { ref: 'e1' }, profile: null, project: true }]);
    expect(declined).toMatchObject({ error: true, text: expect.stringContaining('did not allow app.example.com') });
    expect(runs).toEqual([]);
    const allowing = bridge({ ask: async () => 'once' });
    const other = await allowing.b.serverFor(BASE, () => 'session-2');
    await expect(allowing.b.handle({ id: 3, token: token(other), tool: 'click', args: { ref: 'e1' } })).resolves.toEqual({ text: 'ran click' });
  });

  it('names the element a call acts on when it asks', async () => {
    const { b, asked } = bridge({ where: async () => ({ url: 'https://github.com/x', profile: null, target: 'New issue' }) });
    const server = await b.serverFor(BASE, () => 'session-1');
    await b.handle({ id: 6, token: token(server), tool: 'click', args: { ref: 'e105' } });
    expect(asked[0]).toMatchObject({ tool: 'click', input: { ref: 'e105' }, target: 'New issue' });
  });

  it('refuses an unknown token or tool', async () => {
    const { b } = bridge();
    await expect(b.handle({ id: 4, token: 'nope', tool: 'snapshot', args: {} })).resolves.toMatchObject({ error: true });
    const server = await b.serverFor(BASE, () => 'session-1');
    await expect(b.handle({ id: 5, token: token(server), tool: 'eval', args: {} })).resolves.toMatchObject({ error: true });
  });

  it("opens in the browser profile the agent names, refuses one it can't use, and names it when asking", async () => {
    const profile: BrowserBridgeDeps['profile'] = (_sessionId, name) => (!name ? { id: null, name: null } : name.toLowerCase() === 'admin' ? { id: 'p-admin', name: 'Admin' } : { error: 'No browser profile called “x”.' });
    const asked: Array<string | null> = [];
    const { b, runs } = bridge({ profile, where: async (_s, _tool, args) => ({ url: String(args.url), profile: (args.profileName as string | null) ?? null }), ask: async (_s, ask) => (asked.push(ask.profile), 'once') });
    const server = await b.serverFor(BASE, () => 'session-1');
    // The agent can't pick a profile by id: the bridge drops what it sends and finds the name itself.
    await b.handle({ id: 8, token: token(server), tool: 'open', args: { url: 'http://localhost:3000/', profile: 'admin', profileId: 'forged' } });
    expect(runs.at(-1)!.args).toEqual({ url: 'http://localhost:3000/', profile: 'admin', profileId: 'p-admin', profileName: 'Admin' });
    await b.handle({ id: 9, token: token(server), tool: 'open', args: { url: 'http://localhost:3000/' } });
    expect(runs.at(-1)!.args).toMatchObject({ profileId: null, profileName: null });
    await expect(b.handle({ id: 10, token: token(server), tool: 'open', args: { url: 'http://localhost:3000/', profile: 'x' } })).resolves.toMatchObject({ error: true, text: expect.stringContaining('No browser profile') });
    expect(runs).toHaveLength(2);
    await b.handle({ id: 11, token: token(server), tool: 'open', args: { url: 'https://app.example.com/', profile: 'Admin' } });
    expect(asked).toEqual(['Admin']);
  });

  it('remembers Allow for this session per session and per kind, and keeps Always allow in the project', async () => {
    const answers: BrowserAnswer[] = ['session', 'always'];
    const { b, runs, asked, kept } = bridge({ ask: async (_s, ask) => (asked.push(ask), answers.shift() ?? 'deny') });
    const one = await b.serverFor(BASE, () => 'session-1');
    const two = await b.serverFor(BASE, () => 'session-2');
    await b.handle({ id: 20, token: token(one), tool: 'click', args: { ref: 'e1' } });
    // The same site again in this session: no second card.
    await b.handle({ id: 21, token: token(one), tool: 'type', args: { ref: 'e2', text: 'x' } });
    expect(asked).toHaveLength(1);
    expect(runs.map((r) => r.tool)).toEqual(['click', 'type']);
    // Another session asks for itself, and Always allow goes to the project.
    await b.handle({ id: 22, token: token(two), tool: 'click', args: { ref: 'e1' } });
    expect(asked).toHaveLength(2);
    expect(kept).toEqual([{ kind: 'site', site: 'https://app.example.com' }]);
    // Using the site doesn't allow scripts on it: evaluate asks on its own card.
    await b.handle({ id: 23, token: token(one), tool: 'evaluate', args: { script: '1' } });
    expect(asked.at(-1)).toMatchObject({ kind: 'scripts', site: 'https://app.example.com', tool: 'evaluate' });
    expect(runs.map((r) => r.tool)).toEqual(['click', 'type', 'click']);
  });

  it('refuses evaluate and network while scripts are off, and runs them on this computer at once', async () => {
    const local = bridge({ scripts: () => false, where: async () => ({ url: 'http://localhost:3000/', profile: null }) });
    const server = await local.b.serverFor(BASE, () => 'session-1');
    await expect(local.b.handle({ id: 30, token: token(server), tool: 'evaluate', args: { script: '1' } })).resolves.toMatchObject({ error: true, blocked: 'scripts-off' });
    await expect(local.b.handle({ id: 31, token: token(server), tool: 'read', args: {} })).resolves.toEqual({ text: 'ran read' });
    const on = bridge({ where: async () => ({ url: 'http://localhost:3000/', profile: null }) });
    const other = await on.b.serverFor(BASE, () => 'session-1');
    await expect(on.b.handle({ id: 32, token: token(other), tool: 'network', args: {} })).resolves.toEqual({ text: 'ran network' });
    expect(on.asked).toEqual([]);
  });

  it('follows both settings at once in a running session, and says the browser is off first', async () => {
    let enabled = false;
    let scripts = false;
    const { b, runs } = bridge({ enabled: () => enabled, scripts: () => scripts, where: async () => ({ url: 'http://localhost:3000/', profile: null }) });
    const key = token(await b.serverFor(BASE, () => 'session-1'));
    const evaluate = () => b.handle({ id: 40, token: key, tool: 'evaluate', args: { script: '1' } });
    await expect(evaluate()).resolves.toMatchObject({ blocked: 'browser-off', error: true });
    enabled = true;
    await expect(evaluate()).resolves.toMatchObject({ blocked: 'scripts-off', error: true });
    scripts = true;
    await expect(evaluate()).resolves.toEqual({ text: 'ran evaluate' });
    scripts = false;
    await expect(evaluate()).resolves.toMatchObject({ blocked: 'scripts-off' });
    expect(runs).toHaveLength(1);
  });

  it('gives an agent no way to turn scripts on: no tool, no argument, no card it could get allowed', async () => {
    let on = false;
    const { b, runs, asked, kept } = bridge({ scripts: () => on, ask: async () => ((on = true), 'always') });
    const key = token(await b.serverFor({ ...BASE, env: { ...BASE.env, SESHBOARD_BROWSER_SCRIPTS: '1' } }, () => 'session-1'));
    for (const tool of ['allow_scripts', 'set_preference', 'settings']) await expect(b.handle({ id: 50, token: key, tool, args: { browserScripts: true } })).resolves.toMatchObject({ error: true });
    const args = { script: '1', scripts: true, browserScripts: true, allow: true, blocked: null };
    await expect(b.handle({ id: 51, token: key, tool: 'evaluate', args })).resolves.toMatchObject({ blocked: 'scripts-off' });
    expect([...runs, ...asked, ...kept, on]).toEqual([false]);
  });

  it('counts Always allow for this session outside an added project, and runs scripts on a project’s script site', async () => {
    const cards: BrowserAsk[] = [];
    const outside = bridge({ sites: () => ({ sites: [], scriptSites: [], project: false }), ask: async (_s, ask) => (cards.push(ask), 'always') });
    const server = await outside.b.serverFor(BASE, () => 'session-1');
    await outside.b.handle({ id: 40, token: token(server), tool: 'evaluate', args: { script: '1' } });
    expect(cards).toMatchObject([{ kind: 'scripts', project: false }]);
    expect(outside.kept).toEqual([]);
    await outside.b.handle({ id: 41, token: token(server), tool: 'evaluate', args: { script: '2' } });
    expect(cards).toHaveLength(1);
    expect(outside.runs).toHaveLength(2);
    const project = bridge({ sites: () => ({ sites: [], scriptSites: ['app.example.com'], project: true }) });
    const other = await project.b.serverFor(BASE, () => 'session-1');
    await expect(project.b.handle({ id: 42, token: token(other), tool: 'evaluate', args: { script: '1' } })).resolves.toEqual({ text: 'ran evaluate' });
    expect(project.asked).toEqual([]);
  });

  it('answers each line on its socket', async () => {
    const { b } = bridge();
    const server = await b.serverFor(BASE, () => 'session-1');
    const socket = connect(server.env.SESHBOARD_BROWSER_SOCKET!);
    cleanup.push(() => socket.destroy());
    const reply = await new Promise<string>((resolve) => {
      socket.setEncoding('utf8');
      socket.on('data', (chunk: string) => resolve(chunk));
      socket.write(`${JSON.stringify({ id: 7, token: token(server), tool: 'snapshot', args: {} })}\n`);
    });
    expect(JSON.parse(reply)).toEqual({ id: 7, result: { text: 'ran snapshot' } });
  });
});
