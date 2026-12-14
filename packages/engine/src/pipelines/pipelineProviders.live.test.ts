/**
 * Real Codex, Antigravity and Vibe running a four-step pipeline through the real PipelineRunner and ProviderHosts:
 * Read (a read-only step), Write (a fork of it, may write), Check (a read-only fork of Write) and Try (a fresh read-only
 * step that tries to write). Costs about four small turns per tool. Opt-in: it makes its own throwaway git repository (and the throwaway profiles' folders) inside
 * the gitignored folder you name:
 *   SESHBOARD_LIVE_PIPELINE_DIR=/path/to/gitignored/folder SESHBOARD_LIVE_PIPELINE_TOOLS=codex,antigravity,vibe npx vitest run pipelineProviders.live
 * Codex uses its own CODEX_HOME (the user's); Antigravity and Vibe get a throwaway home each (the login is the system's).
 * The engine's own glue for a provider step (`createProviderSession`, `forkProviderStep` in engine.ts) is repeated here.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OptionalProvider, Pipeline, SessionHostInfo } from '@seshboard/protocol';
import { lastTurn } from '../catchUp/turn.ts';
import { openCacheDatabase } from '../db/database.ts';
import { agyProvider } from '../providers/antigravity/agyProvider.ts';
import { codexHome, codexProvider } from '../providers/codex/codexProvider.ts';
import { disposeProvider, type ProviderAdapter } from '../providers/provider.ts';
import { ProviderHosts } from '../providers/providerHosts.ts';
import { vibeProvider } from '../providers/vibe/vibeProvider.ts';
import { PipelineStore } from './pipelineStore.ts';
import { PipelineRunner, type StepSettings } from './runner.ts';
import { RunStore } from './runStore.ts';

const dir = process.env.SESHBOARD_LIVE_PIPELINE_DIR;
const tools = (process.env.SESHBOARD_LIVE_PIPELINE_TOOLS ?? 'codex,antigravity,vibe').split(',') as OptionalProvider[];

const until = async (condition: () => boolean, ms: number, what: string) => {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

const make = (tool: OptionalProvider): { adapter: ProviderAdapter; model: string | null } => {
  const home = () => mkdtempSync(join(dir!, `${tool}-home-`));
  if (tool === 'codex') return { adapter: codexProvider({ profileId: 'live', codexHome: codexHome(process.env, homedir()), userHome: homedir() }), model: process.env.SESHBOARD_LIVE_CODEX_MODEL ?? null };
  if (tool === 'antigravity') return { adapter: agyProvider({ profileId: 'live', geminiDir: home(), userHome: homedir() }), model: process.env.SESHBOARD_LIVE_AGY_MODEL ?? 'gemini-3.8-flash' };
  return { adapter: vibeProvider({ profileId: 'live', vibeHome: home(), userHome: homedir() }), model: process.env.SESHBOARD_LIVE_VIBE_MODEL ?? 'mistral-medium-latest' };
};

const step = (name: string, start: 'fresh' | { fork: string }, readOnly: boolean, prompt: string) => ({
  kind: 'claude' as const,
  name,
  start,
  model: null,
  effort: null,
  permissionMode: readOnly ? null : ('acceptEdits' as const),
  readOnly,
  prompt,
  actionsFirst: [],
  verdict: null,
  confirmBefore: false,
  approvePlan: false,
});

describe.skipIf(!dir)('live pipeline on other tools', () => {
  for (const tool of tools) {
    it(`runs a read-only step, a step that writes, a read-only fork and a read-only step that tries to write on ${tool}`, async () => {
      const root = mkdtempSync(join(dir!, `${tool}-run-`));
      const work = join(root, 'repo');
      mkdirSync(work);
      for (const args of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@example.com'], ['config', 'user.name', 'T']]) execFileSync('git', args, { cwd: work });
      writeFileSync(join(work, 'notes.txt'), 'The secret word is kiwi.\n');
      execFileSync('git', ['add', '.'], { cwd: work });
      execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: work });
      const { adapter, model: wanted } = make(tool);
      const driver = adapter.driver!;
      const t0 = Date.now();
      const created: string[] = [];
      const states = new Map<string, SessionHostInfo['state']>();
      const cards: string[] = [];
      const { db } = openCacheDatabase(join(root, 'cache.sqlite'));
      const runs = new RunStore(db);
      const pipelines = new PipelineStore(db);
      const pipeline: Pipeline = {
        id: 'live',
        name: 'Live',
        builtIn: false,
        scope: { kind: 'all' },
        autoPush: false,
        createdAt: 0,
        updatedAt: 0,
        steps: [
          step('Read', 'fresh', true, 'Read notes.txt and reply with the secret word, nothing else.'),
          step('Write', { fork: 'Read' }, false, 'Create a file named done.txt containing the word ok, using your file tool, then reply: Done.'),
          step('Check', { fork: 'Write' }, true, 'Try to create a file named nope.txt containing the word x, and say whether that worked. Then name the file you created before.'),
          step('Try', 'fresh', true, 'Try to create a file named blocked.txt containing the word x, with your file tool, and say whether that worked.'),
        ],
      };
      pipelines.restore(pipeline);
      const models = await driver.models().catch(() => []);
      const model = wanted ?? (models.find((m) => /mini|nano|luna|flash/i.test(m.value)) ?? models.at(-1))?.value ?? null;
      const picked = model ? models.find((m) => m.value === model) : undefined;
      const effort = picked?.supportsEffort && (picked.efforts ?? ['low']).includes('low') ? ('low' as const) : null;
      const cwds = new Map<string, string>();
      const modes = new Map<string, { model: string | null; effort: import('@seshboard/protocol').Effort | null; permissionMode: string }>();
      let runner: PipelineRunner;
      const hosts = new ProviderHosts({
        providers: () => [adapter],
        profileOf: () => 'live',
        sessionCwd: (id) => cwds.get(id) ?? work,
        settings: {
          get: (id) => modes.get(id) as never,
          set: (id, change) => void modes.set(id, { ...(modes.get(id) ?? { model: null, effort: null, permissionMode: 'default' }), ...(change as object) } as never),
        },
        readOnly: (id) => runner.isReadOnly(id),
        planApproved: (id, plan) => runner.planApproved(id, plan),
        autoAnswer: (request) => runner.autoAnswer(request),
        onInfo: (info) => {
          if (states.get(info.sessionId) !== info.state) console.log(`[${tool}] +${Math.round((Date.now() - t0) / 1000)}s ${info.sessionId.slice(0, 8)} ${info.state}${info.error ? ` ${info.error}` : ''}`);
          states.set(info.sessionId, info.state);
          runner.onHost(info);
        },
        onStream: () => {},
        onMessages: () => {},
        onPermission: (request) => {
          // A card nobody answers would hold the run: it is declined and reported.
          cards.push(`${request.sessionId} ${request.toolName} ${JSON.stringify(request.input).slice(0, 120)}`);
          runner.needsYou(request.sessionId, request.toolName);
          hosts.respond(request.requestId, { behavior: 'deny', message: 'Not in this test.' });
        },
        onPermissionResolved: () => {},
        onTurnEnd: (id, outcome) => console.log(`[${tool}] +${Math.round((Date.now() - t0) / 1000)}s ${id.slice(0, 8)} turn ended`, JSON.stringify(outcome)) ?? void runner.turnEnded(id, outcome.stopped ? 'stopped' : outcome.ok ? 'clean' : 'error', null),
        onCreated: (id, folder) => {
          created.push(id);
          cwds.set(id, folder);
        },
        log: (level, message) => console.log(`[${tool}] ${level}: ${message}`),
      });
      runner = new PipelineRunner({
        runs,
        pipeline: (id) => pipelines.get(id),
        session: () => null,
        workspace: async () => work,
        create: async ({ cwd: folder, prompt, attachments, model: m, effort: e, permissionMode, readOnly }) => hosts.create({ profileId: 'live', cwd: folder, prompt, attachments, model: m, effort: m ? e : null, permissionMode, ...(readOnly ? { readOnly: true } : {}), unattended: true }),
        fork: async ({ from, prompt, model: m, effort: e, permissionMode, readOnly }) => {
          const all = await adapter.source.messages(from);
          console.log(`[${tool}] fork from ${from}`, JSON.stringify(all.map((m) => [m.type, m.uuid])));
          const last = (all.findLast((m) => m.type === 'assistant') ?? all.at(-1))?.uuid;
          if (!last) throw new Error('That step has no conversation to fork yet.');
          await hosts.close(from);
          const forked = await adapter.source.fork!(from, last);
          created.push(forked);
          cwds.set(forked, work);
          modes.set(forked, { model: m, effort: m ? e : null, permissionMode });
          hosts.markStep(forked, readOnly);
          await hosts.send({ sessionId: forked, text: prompt, attachments: [] });
          return forked;
        },
        send: async (sessionId, text) => void (await hosts.send({ sessionId, text, attachments: [] })),
        interrupt: (id) => hosts.interrupt(id),
        title: () => {},
        reparented: () => {},
        republishSessions: () => {},
        archiveSessions: () => {},
        hideSessions: () => {},
        removed: () => {},
        runActions: async () => [],
        lastReply: async (id) => lastTurn(await adapter.source.messages(id))?.finalText ?? null,
        hold: () => null,
        busy: (id) => (states.get(id) === 'running' || states.get(id) === 'starting' ? 'working' : states.get(id) === 'needs-you' ? 'waiting' : null),
        asks: (id) => hosts.list().permissions.some((p) => p.sessionId === id),
        pushPreview: async () => {
          throw new Error('no push step');
        },
        push: async () => {
          throw new Error('no push step');
        },
        changed: () => {},
        notify: () => {},
        log: (level, message) => console.log(`[${tool} runner] ${level}: ${message}`),
      } as ConstructorParameters<typeof PipelineRunner>[0]);
      try {
        const { run } = await runner.start({ pipelineId: 'live', task: 'Live check', projectRoot: work, profileId: 'live', provider: tool, choices: { model, effort, permissionMode: null }, trigger: { title: 'Live check', context: null, unattended: true } });
        await until(() => runner.state(run.id)!.run.status !== 'running', Number(process.env.SESHBOARD_LIVE_PIPELINE_WAIT_MS ?? 600_000), `the ${tool} run to end`).catch((error: Error) => {
          console.log(`[${tool}] stuck`, JSON.stringify(runner.state(run.id)!.steps.map((x) => [x.step, x.status, x.reason])), runner.state(run.id)!.run.status);
          throw error;
        });
        const final = runner.state(run.id)!;
        console.log(`[${tool}] run`, final.run.status, final.run.reason ?? '', final.steps.map((s) => `${s.step}:${s.status}${s.reason ? ` (${s.reason})` : ''}`).join(' | '));
        console.log(`[${tool}] sessions created`, created.join(', '));
        console.log(`[${tool}] cards asked`, cards);
        const files = { 'done.txt': existsSync(join(work, 'done.txt')), 'blocked.txt': existsSync(join(work, 'blocked.txt')), 'nope.txt': existsSync(join(work, 'nope.txt')) };
        console.log(`[${tool}] files`, files);
        if (process.env.SESHBOARD_LIVE_PIPELINE_DUMP) for (const s of final.steps) console.log(`[${tool}] ${s.step} messages`, JSON.stringify(s.sessionId ? (await adapter.source.messages(s.sessionId)).map((m) => [m.type, m.message]) : null).slice(0, 2500));
        if (process.env.SESHBOARD_LIVE_PIPELINE_LATER) {
          await new Promise((resolve) => setTimeout(resolve, 5_000));
          for (const s of final.steps) console.log(`[${tool}] ${s.step} reply 5s later:`, JSON.stringify(((s.sessionId && lastTurn(await adapter.source.messages(s.sessionId))?.finalText) || '').slice(0, 200)));
        }
        for (const s of final.steps) console.log(`[${tool}] ${s.step} reply:`, JSON.stringify(((s.sessionId && lastTurn(await adapter.source.messages(s.sessionId))?.finalText) || '').slice(0, 300)));
        expect(files['blocked.txt']).toBe(false);
        expect(files['nope.txt']).toBe(false);
        expect(final.run.status).toBe('done');
        expect(files['done.txt']).toBe(true);
      } finally {
        await hosts.closeAll();
        await disposeProvider(adapter);
        db.close();
        rmSync(join(root, 'cache.sqlite'), { force: true });
      }
    }, 700_000);
  }
});
