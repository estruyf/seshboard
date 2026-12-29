import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fakeVibeServer } from './vibeFakes.ts';
import { vibeHome, vibeProvider, VIBE_INSTALL, VIBE_RESUME, type VibeProviderOptions } from './vibeProvider.ts';
import { vibeSessionsDir } from './vibeFiles.ts';
import type { VibeBinary } from './vibeBinary.ts';
import type { ProviderAdapter, DriverEvents, DriverSession } from '../provider.ts';

const INSTALL = 'Install Mistral Vibe to see its sessions here (`uv tool install mistral-vibe`).';

const A = 'vibe-session-a';

const binary = (over: Partial<VibeBinary> = {}): VibeBinary => ({ path: '/demo/bin/vibe', version: '3.2.0', appServer: '/demo/bin/vibe-app-server', ...over });

/** A profile on a made-up default home, so the profile folder is Vibe's own default. */
const ownProvider = (home: string, options: Partial<VibeProviderOptions> = {}): ProviderAdapter =>
  vibeProvider({
    profileId: 'p1',
    vibeHome: home,
    userHome: home,
    shellEnv: async () => ({}),
    binary: async () => binary(),
    // The handlers are typed loosely: the fake's own type only knows the read methods of `Methods`.
    createAppServer: (serverOptions) => fakeVibeServer({ 'session/list': () => ({ items: [], nextCursor: null }), ...recordEnv(serverOptions) } as never),
    ...options,
  });

/** Records the environment the app-server would run with, for the tests to check `VIBE_HOME` against. */
const recordEnv = (serverOptions: { env: () => Promise<Record<string, string | undefined>> }) => ({
  'setup/status': async () => {
    envSeen = await serverOptions.env();
    return { hasApiKey: true, activeCredentialSource: 'os_keyring', activeModel: 'mistral-large-latest' };
  },
});

let envSeen: Record<string, string | undefined> = {};

describe('vibeHome', () => {
  it('is $VIBE_HOME, else ~/.vibe', () => {
    expect(vibeHome({ VIBE_HOME: '/elsewhere/vibe' }, '/home/me')).toBe('/elsewhere/vibe');
    expect(vibeHome({}, '/home/me')).toBe(join('/home/me', '.vibe'));
  });
});

describe('vibeProvider after an update', () => {
  it('stops the reading server of the old version when the CLI is found again as another one, and asks a new one', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-provider-'));
    try {
      const servers: Array<ReturnType<typeof fakeVibeServer>> = [];
      let installed = '2.25.0';
      const adapter = ownProvider(home, {
        binary: async () => binary({ version: installed }),
        createAppServer: (serverOptions) => {
          const server = fakeVibeServer({ ...recordEnv(serverOptions) } as never);
          // The reading servers only: the account is read through a session's own connection (which declares callbacks).
          if (!serverOptions.capabilities) servers.push(server);
          return server;
        },
      });
      expect(await adapter.driver!.status()).toMatchObject({ version: '2.25.0' });
      expect(servers).toHaveLength(1);
      installed = '2.26.0';
      expect(await adapter.driver!.status()).toMatchObject({ version: '2.26.0', problem: null });
      expect(servers[0]!.disposed).toBe(1);
      expect(servers).toHaveLength(2);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('vibeProvider', () => {
  it('has the resume command, the Sign in command, a driver, and its sessions watched in logs/session/unified', () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-provider-'));
    try {
      const provider = ownProvider(home);
      expect(provider.id).toBe('vibe');
      expect(provider.profileId).toBe('p1');
      expect(provider.home).toBe(home);
      expect(provider.folder).toBe(vibeSessionsDir(home));
      expect(provider.resumeCommand).toBe(VIBE_RESUME);
      // Settings › Profiles' Sign in button runs this in the profile's terminal.
      expect(provider.signInCommand).toBe('vibe --setup');
      // Sessions start and continue here (vibeDriver.ts); the reading server and the driver's are separate.
      expect(provider.driver).toBeDefined();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("leaves VIBE_HOME unset on the default folder, and sets it on the profile's own", async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-provider-'));
    try {
      // The profile on `~/.vibe` is Vibe's own default folder.
      const own = vibeProvider({
        profileId: 'p1',
        vibeHome: join(home, '.vibe'),
        userHome: home,
        shellEnv: async () => ({}),
        binary: async () => binary(),
        createAppServer: (serverOptions) => fakeVibeServer({ 'setup/status': recordEnv(serverOptions)['setup/status'] }),
      });
      await own.status!();
      expect(envSeen.VIBE_HOME).toBeUndefined();
      // A profile of another folder runs Vibe against it.
      const other = vibeProvider({
        profileId: 'p2',
        vibeHome: join(home, 'profiles', 'work'),
        userHome: home,
        shellEnv: async () => ({}),
        binary: async () => binary(),
        createAppServer: (serverOptions) => fakeVibeServer({ 'setup/status': recordEnv(serverOptions)['setup/status'] }),
      });
      expect(other.homeEnv).toEqual({ VIBE_HOME: join(home, 'profiles', 'work') });
      envSeen = {};
      await other.status!();
      expect(envSeen.VIBE_HOME).toBe(join(home, 'profiles', 'work'));
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('says whether Vibe is installed and signed in, without ever seeing the key', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-provider-'));
    try {
      const provider = ownProvider(home);
      const status = await provider.status!();
      expect(status).toMatchObject({ binary: '/demo/bin/vibe', version: '3.2.0', signedIn: true, account: 'os_keyring', problem: null });
      // Not installed: how to install it.
      const missing = vibeProvider({ profileId: 'p1', vibeHome: home, userHome: home, shellEnv: async () => ({}), binary: async () => null });
      expect(await missing.status!()).toMatchObject({ binary: null, signedIn: false, problem: INSTALL });
      // Installed, without the app-server beside it: nothing can be read.
      const noServer = vibeProvider({ profileId: 'p1', vibeHome: home, userHome: home, shellEnv: async () => ({}), binary: async () => binary({ appServer: null }) });
      expect((await noServer.status!()).problem).toContain('vibe-app-server');
      // Signed out: how to sign in, still without the key.
      const signedOut = vibeProvider({
        profileId: 'p1',
        vibeHome: home,
        userHome: home,
        shellEnv: async () => ({}),
        binary: async () => binary(),
        createAppServer: () => fakeVibeServer({ 'setup/status': () => ({ hasApiKey: false, activeCredentialSource: null, activeModel: 'mistral-large-latest' }) as never }),
      });
      const out = await signedOut.status!();
      expect(out.signedIn).toBe(false);
      expect(out.problem).toMatch(/sign in/i);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('lists and reads its sessions through the app-server, and stops it in dispose', async () => {
    let calls = 0;
    const home = mkdtempSync(join(tmpdir(), 'vibe-provider-'));
    try {
      const provider = ownProvider(home, {
        createAppServer: () =>
          fakeVibeServer({
            'session/list': () => {
              calls++;
              return { items: [{ id: A, title: 'One', preview: 'First', cwd: home, createdAt: 1, updatedAt: 2, model: 'm', parentSessionId: null, rootSessionId: A, archivedAt: null, tokenUsage: null }], nextCursor: null };
            },
          }),
      });
      expect(await provider.source.list()).toMatchObject([{ sessionId: A, provider: 'vibe' }]);
      expect(calls).toBe(1);
      expect(await provider.source.info(A)).toMatchObject({ summary: 'One' });
      await provider.dispose?.();
      expect(calls).toBe(1);
      // After dispose nothing starts the server again: the cached list answers, without a throw.
      expect(await provider.source.list()).toHaveLength(1);
      expect(calls).toBe(1);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('never throws from a list: a server that fails keeps the list empty and logs once', async () => {
    const log = vi.fn();
    const home = mkdtempSync(join(tmpdir(), 'vibe-provider-'));
    try {
      const provider = vibeProvider({
        profileId: 'p1',
        vibeHome: home,
        userHome: home,
        shellEnv: async () => ({}),
        binary: async () => binary(),
        createAppServer: () => fakeVibeServer({}),
        log,
      });
      expect(await provider.source.list()).toEqual([]);
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('vibeProvider files', () => {
  it('maps a change under a session folder to that session, and scans the journals', () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-files-'));
    try {
      const provider = ownProvider(home);
      const journal = join(home, 'logs', 'session', 'unified', A, 'journal');
      mkdirSync(journal, { recursive: true });
      writeFileSync(join(journal, '0001.jsonl'), '{}\n');
      expect(provider.files.sessionOf(`${A}${'\\'}journal${'\\'}0001.jsonl`)).toMatchObject({ sessionId: A });
      expect(provider.files.sessionOf(`${A}/journal/0001.jsonl`)).toMatchObject({ sessionId: A });
      expect(provider.files.sessionOf('notes.txt')).toBeNull();
      expect(provider.files.files()).toEqual(new Map([[A, join(journal, '0001.jsonl')]]));
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('hands delete the session folder, and says a session running here is in use', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-delete-'));
    const provider = ownProvider(home, {
      createAppServer: (serverOptions) =>
        fakeVibeServer({
          'session/list': () => ({ items: [], nextCursor: null }),
          'session/start': () => ({ state: { session: { id: A, title: null, preview: null, cwd: '/work', createdAt: 1, updatedAt: 2, model: 'mistral-large-latest', parentSessionId: null, rootSessionId: A, archivedAt: null, tokenUsage: null }, history: [], turns: [] } }),
          'session/stop': () => ({ closed: true }),
        } as never),
    });
    try {
      // Nothing on disk yet, then the folder as Vibe writes it.
      expect(provider.trashPaths?.(A)).toEqual([]);
      mkdirSync(join(vibeSessionsDir(home), A, 'journal'), { recursive: true });
      expect(provider.trashPaths?.(A)).toEqual([join(vibeSessionsDir(home), A)]);
      // Not a session's name: nothing, whatever sits there.
      expect(provider.trashPaths?.('../..')).toEqual([]);
      expect(await provider.inUse?.(A)).toBe(false);
      const events: DriverEvents = { stream: () => {}, messages: () => {}, state: () => {}, permission: () => {}, permissionDone: () => {}, usage: () => {}, model: () => {} };
      const session: DriverSession = await provider.driver!.start({ cwd: '/work', model: 'mistral-large-latest', permissionMode: 'default' }, events);
      expect(await provider.inUse?.(A)).toBe(true);
      await session.close();
      expect((await provider.inUse?.(A)) ?? false).toBe(false);
    } finally {
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('vibeProvider requests of a session', () => {
  it("passes a request's own timeout on to its app-server (a compaction answers only when it is done)", async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-timeout-'));
    const servers: ReturnType<typeof fakeVibeServer>[] = [];
    const provider = ownProvider(home, {
      createAppServer: () => {
        const server = fakeVibeServer({
          'session/list': () => ({ items: [], nextCursor: null }),
          'session/start': () => ({ state: { session: { id: A, title: null, preview: null, cwd: '/work', createdAt: 1, updatedAt: 2, model: 'mistral-large-latest', parentSessionId: null, rootSessionId: A, archivedAt: null, tokenUsage: null }, history: [], turns: [] } }),
          'session/context/read': () => ({ breakdown: { contextWindow: 0, usedTokens: 0, measured: false } }),
          'session/compact': () => ({}),
          'session/stop': () => ({ closed: true }),
        } as never);
        servers.push(server);
        return server;
      },
    });
    try {
      const events: DriverEvents = { stream: () => {}, messages: () => {}, state: () => {}, permission: () => {}, permissionDone: () => {}, usage: () => {}, model: () => {} };
      const session = await provider.driver!.start({ cwd: '/work', model: 'mistral-large-latest', permissionMode: 'default' }, events);
      await session.send('/compact', []);
      const compact = servers.flatMap((server) => server.calls).find((call) => call.method === 'session/compact');
      expect(compact?.options).toEqual({ timeoutMs: 300_000 });
      await session.close();
    } finally {
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('vibeProvider sessions open elsewhere', () => {
  const B = 'vibe-session-b';
  const C = 'vibe-session-c';
  const elsewhere = (held: Array<{ sessionId: string; leaseHolder: { processId: number } | null }>, status: Record<string, string>, strays: string[] = []) => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-live-'));
    // A journal written just now: a Vibe in use, so its server is asked.
    mkdirSync(join(vibeSessionsDir(home), A, 'journal'), { recursive: true });
    writeFileSync(join(vibeSessionsDir(home), A, 'journal', '0001.jsonl'), '{}\n');
    let asked = 0;
    const provider = ownProvider(home, {
      createAppServer: () =>
        fakeVibeServer({
          'session/lease/subscribe': () => {
            asked++;
            return { held };
          },
          'session/list': (params: { sessionIds?: string[] }) => ({ items: [...(params.sessionIds ?? []), ...strays].map((id) => ({ ...session(id), status: { type: status[id] ?? 'idle' } })), nextCursor: null }),
        } as never),
    });
    return { provider, home, asked: () => asked };
  };
  const session = (id: string) => ({ id, title: null, preview: null, cwd: '/work', createdAt: 1, updatedAt: 5, model: null, parentSessionId: null, rootSessionId: id, archivedAt: null, tokenUsage: null });

  it('shows the sessions another process holds as working, waiting for you or between turns, with the holder\'s pid', async () => {
    const { provider, home } = elsewhere(
      [
        { sessionId: A, leaseHolder: { processId: 700 } },
        { sessionId: B, leaseHolder: { processId: 701 } },
        { sessionId: C, leaseHolder: { processId: 702 } },
        // The reading server's own process (pid 4242 in the fake): not another app's.
        { sessionId: 'own', leaseHolder: { processId: 4242 } },
      ],
      { [A]: 'running', [B]: 'blocked', [C]: 'idle' },
    );
    try {
      const live = await provider.live!([A, B, C, 'own', 'unheld']);
      expect(live.map((l) => [l.sessionId, l.pid, l.status]).sort()).toEqual([[A, 700, 'running'], [B, 701, 'needs-you'], [C, 702, 'idle']]);
      expect(await provider.inUse?.(C)).toBe(true);
      expect(await provider.inUse?.('unheld')).toBe(false);
    } finally {
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('lists only what a process holds, even from a server that ignores the ids it was asked for', async () => {
    const { provider, home } = elsewhere([{ sessionId: A, leaseHolder: { processId: 700 } }], { [A]: 'running' }, ['stray']);
    try {
      expect((await provider.live!([A, 'stray'])).map((l) => l.sessionId)).toEqual([A]);
    } finally {
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('asks again only every few seconds, and starts nothing while no session of it was written lately', async () => {
    const { provider, home, asked } = elsewhere([{ sessionId: A, leaseHolder: { processId: 700 } }], { [A]: 'running' });
    try {
      await provider.live!([A]);
      await provider.live!([A]);
      expect(asked()).toBe(1);
      // A session whose journal is not there: nothing written lately, and the server is not running (no pid).
      const quiet = ownProvider(mkdtempSync(join(tmpdir(), 'vibe-live-quiet-')), { createAppServer: () => ({ ...fakeVibeServer({} as never), pid: () => null }) });
      expect(await quiet.live!(['gone'])).toEqual([]);
      await quiet.dispose?.();
    } finally {
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('vibeProvider account', () => {
  const account = { account: { status: 'ready', plan: { kind: 'chat', name: 'FREE', title: 'Free' }, budget: { usagePercentage: 12.5, resetAt: '2027-01-01T00:00:00Z', paygEnabled: false } } };
  const identity = { identity: { id: 'i1', email: 'ada@example.com', firstName: 'Ada', lastName: 'Lovelace' } };

  const withAccount = (home: string, fail = '', extra: Partial<VibeProviderOptions> = {}, readerEnds?: () => Promise<void>) => {
    const calls: Array<{ method: string; params: unknown }> = [];
    const provider = ownProvider(home, {
      ...extra,
      createAppServer: (serverOptions) => {
        const server = fakeVibeServer({
          ...recordEnv(serverOptions),
          'session/start': () => (fail ? Promise.reject(new Error(fail)) : { state: { session: { id: 'acct-1' } } }),
          'account/read': () => account,
          'identity/read': () => identity,
          'session/stop': () => ({ closed: true }),
        } as never);
        const request = server.request.bind(server);
        server.request = ((method: string, params: unknown) => (calls.push({ method, params }), (request as (m: string, p: unknown) => Promise<unknown>)(method, params))) as never;
        // The server that read the account, by what it was asked: the reading one of the lists ends as it always does.
        const dispose = server.dispose.bind(server);
        if (readerEnds) server.dispose = () => (server.calls.some((c) => c.method === 'account/read') ? readerEnds() : dispose());
        return server;
      },
    });
    return { provider, calls };
  };

  it('says who it is signed in as and the plan, and has the monthly budget as plan usage, from one session opened and stopped', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-account-'));
    const { provider, calls } = withAccount(home);
    try {
      expect(await provider.driver!.status(true)).toMatchObject({ signedIn: true, account: 'Ada Lovelace (Free)', login: 'ada@example.com' });
      const usage = await provider.driver!.planUsage!(false, undefined, true);
      expect(usage.error).toBeNull();
      expect(usage.usage!.limits).toMatchObject([{ kind: 'window', scope: 'Monthly', percent: 12.5 }]);
      // Kept: one session for both, opened in the profile's own folder (no project), and stopped.
      expect(calls.filter((c) => c.method === 'session/start')).toEqual([{ method: 'session/start', params: { agentConfig: { cwd: home }, sessionOnly: true } }]);
      expect(calls.filter((c) => c.method === 'session/stop')).toHaveLength(1);
    } finally {
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('reads nothing by itself: only a view that is open, or Refresh, starts the session, and the last read answers with its age', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-account-open-'));
    const { provider, calls } = withAccount(home);
    const starts = () => calls.filter((c) => c.method === 'session/start').length;
    try {
      // Nothing open: no read, no session, whatever asks (a band, Home, the status check, a trigger's guard).
      expect(await provider.driver!.planUsage!(false)).toEqual({ usage: null, error: null });
      expect(await provider.driver!.planUsage!(false, 10 * 60_000)).toEqual({ usage: null, error: null });
      expect(await provider.driver!.status()).toMatchObject({ signedIn: true, account: 'os_keyring' });
      expect(starts()).toBe(0);
      // The Usage view opens: one read.
      const opened = await provider.driver!.planUsage!(false, undefined, true);
      expect(opened.usage!.limits).toMatchObject([{ scope: 'Monthly', percent: 12.5 }]);
      expect(starts()).toBe(1);
      // Closed again: the last read answers, with the time it was made, and nothing reads.
      const later = await provider.driver!.planUsage!(false);
      expect(later.usage!.fetchedAt).toBe(opened.usage!.fetchedAt);
      // Opened again a moment later: the same read, so the same time.
      const clock = vi.spyOn(Date, 'now').mockReturnValue(opened.usage!.fetchedAt + 1_000);
      const reopened = await provider.driver!.planUsage!(false, undefined, true).finally(() => clock.mockRestore());
      expect(reopened.usage!.fetchedAt).toBe(opened.usage!.fetchedAt);
      expect(await provider.driver!.status()).toMatchObject({ account: 'Ada Lovelace (Free)' });
      expect(starts()).toBe(1);
      // Refresh reads at once.
      await provider.driver!.planUsage!(true, 0);
      expect(starts()).toBe(2);
    } finally {
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("names the account read's throwaway session as ephemeral, and reads again only when the caller's age says so", async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-account-eph-'));
    const named: string[] = [];
    const { provider, calls } = withAccount(home, '', { ephemeral: { add: (id) => void named.push(id), delete: () => {} } });
    try {
      await provider.driver!.planUsage!(true, 10 * 60_000);
      await provider.driver!.planUsage!(true, 10 * 60_000);
      expect(named).toEqual(['acct-1']);
      expect(calls.filter((c) => c.method === 'session/start')).toHaveLength(1);
      // A caller that takes nothing older than 0 ms reads again.
      await provider.driver!.planUsage!(true, 0);
      expect(calls.filter((c) => c.method === 'session/start')).toHaveLength(2);
    } finally {
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('keeps the last name when a later read fails, until it is signed out', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-account-last-'));
    let signedIn = true;
    let start = () => Promise.resolve({ state: { session: { id: 'acct-1' } } });
    let online = true;
    let who = identity;
    const provider = ownProvider(home, {
      createAppServer: () =>
        fakeVibeServer({
          'setup/status': () => ({ hasApiKey: signedIn, activeCredentialSource: signedIn ? 'os_keyring' : null }),
          'session/start': () => start(),
          'account/read': () => (online ? account : { account: { status: 'unavailable' } }),
          'identity/read': () => (online ? who : { identity: null }),
          'session/stop': () => ({ closed: true }),
        } as never),
    });
    const named = { signedIn: true, account: 'Ada Lovelace (Free)', login: 'ada@example.com' };
    try {
      expect(await provider.driver!.status(true)).toMatchObject(named);
      const started = start;
      // Past the age at which Settings reads again.
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
      try {
        // Offline, Vibe can answer with nothing instead of an error: also the time after.
        online = false;
        expect(await provider.driver!.status(true)).toMatchObject(named);
        expect(await provider.driver!.status(true)).toMatchObject(named);
        online = true;
        start = () => Promise.reject(new Error('offline'));
        expect(await provider.driver!.status(true)).toMatchObject(named);
      } finally {
        clock.mockRestore();
      }
      signedIn = false;
      expect(await provider.driver!.status(true)).toMatchObject({ signedIn: false });
      // Signed in again, as anyone: not the name from before.
      signedIn = true;
      expect(await provider.driver!.status(true)).toMatchObject({ signedIn: true, account: 'os_keyring', login: null });
      // A read that still ran at the sign out isn't kept, nor joined by the next.
      let answer!: () => void;
      const gate = new Promise<void>((resolve) => (answer = resolve));
      const slow = vi.fn(async () => (await gate, started()));
      start = slow;
      const before = provider.driver!.status(true);
      await vi.waitFor(() => expect(slow).toHaveBeenCalled());
      signedIn = false;
      await provider.driver!.status();
      signedIn = true;
      start = started;
      who = { identity: { id: 'i2', email: 'grace@example.com', firstName: 'Grace', lastName: 'Hopper' } };
      const next = { account: 'Grace Hopper (Free)', login: 'grace@example.com' };
      expect(await provider.driver!.status(true)).toMatchObject(next);
      who = identity;
      answer();
      await before;
      expect(await provider.driver!.status()).toMatchObject(next);
    } finally {
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  /** A provider whose account read waits for `gate` and answers what `says` has then. */
  const answering = (home: string, says: { account: unknown; identity: unknown }, gate: () => Promise<void> = async () => {}) => {
    const start = vi.fn(async () => (await gate(), { state: { session: { id: 'acct-1' } } }));
    const provider = ownProvider(home, {
      createAppServer: () =>
        fakeVibeServer({
          'setup/status': () => ({ hasApiKey: true, activeCredentialSource: 'os_keyring' }),
          'session/start': start,
          'account/read': () => says.account,
          'identity/read': () => says.identity,
          'session/stop': () => ({ closed: true }),
        } as never),
    });
    return { provider, start };
  };

  it('says when the account is still being read, and asking again waits for that same read', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-account-slow-'));
    let answer!: () => void;
    let gate = new Promise<void>((resolve) => (answer = resolve));
    const { provider, start } = answering(home, { account, identity }, () => gate);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const first = provider.driver!.status(true);
      await vi.waitFor(() => expect(start).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(2_500);
      expect(await first).toMatchObject({ signedIn: true, account: null, problem: null, accountPending: true });
      const again = provider.driver!.status(true);
      answer();
      const status = await again;
      expect(status).toMatchObject({ account: 'Ada Lovelace (Free)', login: 'ada@example.com' });
      expect(status).not.toHaveProperty('accountPending');
      expect(start).toHaveBeenCalledTimes(1);
      // A later read that is slow too: the name known stays meanwhile.
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
      gate = new Promise(() => {});
      const later = provider.driver!.status(true);
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
      await vi.advanceTimersByTimeAsync(2_500);
      clock.mockRestore();
      expect(await later).toMatchObject({ account: 'Ada Lovelace (Free)', login: 'ada@example.com', accountPending: true });
    } finally {
      vi.useRealTimers();
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it.each(['unauthorized', 'missing_key'])('says so when the key is refused (%s), without holding back a start, and asks again each time', async (refusal) => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-account-refused-'));
    const says: { account: unknown; identity: unknown } = { account, identity };
    const { provider } = answering(home, says);
    try {
      expect(await provider.driver!.status(true)).toMatchObject({ account: 'Ada Lovelace (Free)', problem: null });
      Object.assign(says, { account: { account: { status: refusal } }, identity: null });
      // Refresh reads again at once, as Settings does after 5 minutes.
      expect(await provider.driver!.planUsage!(true, 0)).toEqual({ usage: null, error: 'Not signed in to Mistral Vibe' });
      expect(await provider.driver!.status(true)).toMatchObject({ signedIn: true, account: null, login: null, problem: expect.stringContaining("doesn't accept") });
      expect(await provider.driver!.status()).toMatchObject({ signedIn: true, account: 'os_keyring', problem: null });
      // Signed in again: seen at once.
      Object.assign(says, { account, identity });
      expect(await provider.driver!.status(true)).toMatchObject({ account: 'Ada Lovelace (Free)', problem: null });
    } finally {
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('keeps saying the key is refused while a later read fails or says nothing, until the key is accepted', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-account-still-refused-'));
    const says: { account: unknown; identity: unknown } = { account: { account: { status: 'unauthorized' } }, identity: null };
    let gate = () => Promise.resolve();
    const { provider } = answering(home, says, () => gate());
    const refused = { signedIn: true, account: null, problem: expect.stringContaining("doesn't accept") };
    try {
      expect(await provider.driver!.status(true)).toMatchObject(refused);
      gate = () => Promise.reject(new Error('offline'));
      expect(await provider.driver!.status(true)).toMatchObject(refused);
      gate = () => Promise.resolve();
      Object.assign(says, { account: { account: { status: 'unavailable' } } });
      expect(await provider.driver!.status(true)).toMatchObject(refused);
      // Slow, right after signing in again: refused so far, and Settings asks again for the name.
      Object.assign(says, { account, identity });
      let answer!: () => void;
      const slow = new Promise<void>((resolve) => (answer = resolve));
      const asked = vi.fn(() => slow);
      gate = asked;
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const first = provider.driver!.status(true);
      await vi.waitFor(() => expect(asked).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(2_500);
      expect(await first).toMatchObject({ ...refused, accountPending: true });
      answer();
      expect(await provider.driver!.status(true)).toMatchObject({ account: 'Ada Lovelace (Free)', problem: null });
    } finally {
      vi.useRealTimers();
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("lets go of a refused key when Vibe still has no name 5 minutes later, as with another provider's model", async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-account-other-'));
    const says: { account: unknown; identity: unknown } = { account: { account: { status: 'unauthorized' } }, identity: null };
    const { provider, start } = answering(home, says);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await provider.driver!.status(true);
      Object.assign(says, { account: { account: { status: 'unavailable' } } });
      clock.mockReturnValue(now + 4 * 60_000);
      expect(await provider.driver!.status(true)).toMatchObject({ account: null, problem: expect.stringContaining("doesn't accept") });
      clock.mockReturnValue(now + 5 * 60_000);
      expect(await provider.driver!.status(true)).toMatchObject({ account: 'os_keyring', problem: null });
      // Kept from here, as any other answer.
      expect(start).toHaveBeenCalledTimes(3);
      await provider.driver!.status(true);
      expect(start).toHaveBeenCalledTimes(3);
    } finally {
      clock.mockRestore();
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('keeps an answer without a name for as long as any other', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-account-nameless-'));
    const { provider, start } = answering(home, { account: { account: { status: 'unavailable' } }, identity: null });
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await provider.driver!.status(true);
      clock.mockReturnValue(now + 6 * 60_000);
      expect(await provider.driver!.status(true)).toMatchObject({ account: 'os_keyring', problem: null });
      expect(start).toHaveBeenCalledTimes(2);
      await provider.driver!.status(true);
      expect(start).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('answers without waiting for the process that read the account to end', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-account-dispose-'));
    let ended!: () => void;
    const { provider } = withAccount(home, '', {}, () => new Promise<void>((resolve) => (ended = resolve)));
    try {
      expect(await provider.driver!.status(true)).toMatchObject({ account: 'Ada Lovelace (Free)' });
    } finally {
      ended();
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it.each([
    "Can't read MISTRAL_API_KEY from the system keyring for mistral provider (locked). Unlock the system keyring or approve its prompt, or set the MISTRAL_API_KEY environment variable",
    'Vibe app-server stopped: error while assigning worker',
  ])('keeps the name and the numbers when the session does not start for another reason: the key can be fine (%s)', async (message) => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-account-locked-'));
    let gate = () => Promise.resolve();
    const { provider } = answering(home, { account, identity }, () => gate());
    try {
      expect(await provider.driver!.status(true)).toMatchObject({ account: 'Ada Lovelace (Free)' });
      gate = () => Promise.reject(new Error(message));
      expect(await provider.driver!.planUsage!(true, 0)).toMatchObject({ usage: { limits: [{ percent: 12.5 }] }, error: message });
      expect(await provider.driver!.status(true)).toMatchObject({ account: 'Ada Lovelace (Free)', problem: null });
    } finally {
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it.each(['Missing MISTRAL_API_KEY environment variable for mistral provider', 'Your Mistral sign-in has expired. Run `vibe --setup` to sign in again'])('says the key is refused when Vibe has no login to start the session with (%s), and says why there is no plan usage', async (message) => {
    const home = mkdtempSync(join(tmpdir(), 'vibe-account-fail-'));
    const { provider } = withAccount(home, message);
    try {
      expect(await provider.driver!.status(true)).toMatchObject({ signedIn: true, account: null, login: null, problem: expect.stringContaining("doesn't accept") });
      expect(await provider.driver!.planUsage!(true)).toEqual({ usage: null, error: 'Not signed in to Mistral Vibe' });
    } finally {
      await provider.dispose?.();
      rmSync(home, { recursive: true, force: true });
    }
  });
});
