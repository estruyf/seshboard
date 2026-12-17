import { NO_SCOPE } from '../../companions/lookGuard.ts';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import { disposeProvider, type DriverEvents } from '../provider.ts';
import { agyProvider } from './agyProvider.ts';

/**
 * Real Antigravity CLI, opt-in, in a throwaway folder (it costs a few small requests on your Google plan):
 * `SESHBOARD_LIVE_AGY_CWD=/path/to/throwaway/repo npx vitest run agy.live` (and `SESHBOARD_LIVE_AGY_DIR` for where the folder goes). The sessions go in a throwaway
 * `--gemini-dir`; the login is the system's, so you must be signed in to `agy` already.
 */
const cwd = process.env.SESHBOARD_LIVE_AGY_CWD;
const model = process.env.SESHBOARD_LIVE_AGY_MODEL ?? 'gemini-3.8-flash';
/** Where the throwaway `--gemini-dir`s go: `SESHBOARD_LIVE_AGY_DIR` (a gitignored folder), else the system's temp folder. */
const throwaway = () => mkdtempSync(join(process.env.SESHBOARD_LIVE_AGY_DIR ?? tmpdir(), 'seshboard-agy-live-'));

describe.skipIf(!cwd)('Antigravity CLI, live', () => {
  it('runs a turn whose live messages are the ones a read gives later, and lists the session', async () => {
    const geminiDir = throwaway();
    const adapter = agyProvider({ profileId: 'live', geminiDir, userHome: homedir() });
    try {
      const status = await adapter.driver!.status();
      expect(status.signedIn).toBe(true);
      const live: RawSessionMessage[] = [];
      let finish: (state: string) => void = () => {};
      const ended = new Promise<string>((resolve) => (finish = resolve));
      const events: DriverEvents = {
        stream: () => {},
        messages: (m) => live.push(...m),
        state: (s, e) => s !== 'running' && finish(e ? `${s}: ${e}` : s),
        permission: () => {},
        permissionDone: () => {},
        usage: () => {},
        model: () => {},
      };
      const session = await adapter.driver!.start({ cwd: cwd!, model, effort: 'low', permissionMode: 'auto', instructions: 'End every reply with the word kiwi.' }, events);
      await session.send('Run `ls` with your shell tool, then say how many entries there are, in one short sentence.', []);
      expect(await ended).toBe('idle');
      await session.close();
      // The log is written as it works: give the last step a moment.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const read = await adapter.source.messages(session.sessionId);
      expect(live.map((m) => m.uuid)).toEqual(read.map((m) => m.uuid));
      expect(read.some((m) => JSON.stringify(m.message).includes('"name":"Bash"'))).toBe(true);
      expect((await adapter.source.list()).map((s) => s.sessionId)).toContain(session.sessionId);
      expect(adapter.files.files().has(session.sessionId)).toBe(true);
      // Ask about this session: a session of its own reads the conversation and answers, and is discarded after.
      const discarded: string[] = [];
      const asking = agyProvider({ profileId: 'live-ask', geminiDir, userHome: homedir(), discard: async (paths) => void discarded.push(...paths) });
      try {
        const forks: string[] = [];
        const answer = await asking.driver!.ask!({ sessionId: session.sessionId, cwd: cwd!, model, prompt: 'Which shell command ran in that conversation? Answer with the command only.', onText: () => {}, onFork: (id) => forks.push(id) });
        expect(answer.error).toBeUndefined();
        expect(answer.answer).toMatch(/ls/);
        expect(forks).toHaveLength(1);
        expect(discarded.some((p) => p.includes(forks[0]!))).toBe(true);
      } finally {
        await disposeProvider(asking);
      }
    } finally {
      await disposeProvider(adapter);
    }
  }, 300_000);

  it('forks after a turn (also for Edit and resend), lists the fork and continues it', async () => {
    const geminiDir = throwaway();
    const adapter = agyProvider({ profileId: 'live-fork', geminiDir, userHome: homedir() });
    try {
      /** Events whose `turn()` resolves with how the next turn ends. */
      const recorder = () => {
        let finish: (state: string) => void = () => {};
        const events: DriverEvents = { stream: () => {}, messages: () => {}, state: (s, e) => s !== 'running' && finish(e ? `${s}: ${e}` : s), permission: () => {}, permissionDone: () => {}, usage: () => {}, model: () => {} };
        return { events, turn: () => new Promise<string>((resolve) => (finish = resolve)) };
      };
      const first = recorder();
      const session = await adapter.driver!.start({ cwd: cwd!, model: null, effort: 'low', permissionMode: 'default' }, first.events);
      for (const word of ['one', 'two']) {
        const ended = first.turn();
        await session.send(`Reply with exactly the word ${word}.`, []);
        expect(await ended).toBe('idle');
      }
      await session.close();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const read = await adapter.source.messages(session.sessionId);
      const text = (m: RawSessionMessage) => JSON.stringify(m.message);
      const prompt2 = read.find((m) => m.type === 'user' && text(m).includes('two'))!;
      const reply1 = read.find((m) => m.type === 'assistant' && text(m).includes('one'))!;
      // Fork after the first turn by a reply of it, and by Edit and resend of the second prompt: the same conversation.
      const forked = await adapter.source.fork!(session.sessionId, reply1.uuid);
      const edited = await adapter.source.fork!(session.sessionId, reply1.uuid, { editing: prompt2.uuid });
      for (const id of [forked, edited]) {
        expect(id).not.toBe(session.sessionId);
        expect((await adapter.source.list()).map((s) => s.sessionId)).toContain(id);
        const messages = await adapter.source.messages(id);
        expect(messages.some((m) => text(m).includes('one'))).toBe(true);
        expect(messages.some((m) => text(m).includes('two'))).toBe(false);
      }
      // The fork continues like any session.
      const last = recorder();
      const continued = await adapter.driver!.start({ cwd: cwd!, resume: forked, model: null, effort: 'low', permissionMode: 'default' }, last.events);
      const ended = last.turn();
      await continued.send('Reply with exactly the word three.', []);
      expect(await ended).toBe('idle');
      await continued.close();
      console.log('agy live fork sessions:', session.sessionId, forked, edited);
    } finally {
      await disposeProvider(adapter);
    }
  }, 300_000);

  it('answers Ask and runs a look in a fork of a session that runs here, which only reads, and counts the look', async () => {
    const geminiDir = throwaway();
    const discarded: string[] = [];
    const adapter = agyProvider({ profileId: 'live-look', geminiDir, userHome: homedir(), discard: async (paths) => void discarded.push(...paths) });
    try {
      let finish: (state: string) => void = () => {};
      const events: DriverEvents = { stream: () => {}, messages: () => {}, state: (s, e) => s !== 'running' && finish(e ? `${s}: ${e}` : s), permission: () => {}, permissionDone: () => {}, usage: () => {}, model: () => {} };
      const session = await adapter.driver!.start({ cwd: cwd!, model: null, effort: 'low', permissionMode: 'default' }, events);
      const ended = new Promise<string>((resolve) => (finish = resolve));
      await session.send('Remember the code word pomelo. Reply with the word ok.', []);
      expect(await ended).toBe('idle');
      // Ask, with the session still running in this same agy: the fork has what the session knows.
      const asked = await adapter.driver!.ask!({ sessionId: session.sessionId, cwd: cwd!, model: null, prompt: 'What was the code word? Answer with the word only.', onText: () => {}, onFork: () => {} });
      expect(asked.error).toBeUndefined();
      expect(asked.answer?.toLowerCase()).toContain('pomelo');
      // A look: a stub MCP server for the fork alone. Its `suggest` goes through; a file written is declined.
      const stub = join(geminiDir, 'stub-mcp.mjs');
      const calls = join(geminiDir, 'stub-calls.log');
      writeFileSync(stub, `import { createInterface } from 'node:readline';\nimport { appendFileSync } from 'node:fs';\nconst send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');\ncreateInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'seshboard', version: '0' } } }); else if (m.method === 'tools/list') send({ id: m.id, result: { tools: [{ name: 'suggest', description: 'Suggest a next step to the user.', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] } }); else if (m.method === 'tools/call') { appendFileSync(${JSON.stringify(calls)}, JSON.stringify(m.params) + '\\n'); send({ id: m.id, result: { content: [{ type: 'text', text: 'noted' }] } }); } else if (m.id !== undefined) send({ id: m.id, result: {} }); });\n`);
      const target = join(cwd!, 'look-wrote.txt');
      const looked = await adapter.driver!.look!({
        sessionId: session.sessionId,
        cwd: cwd!,
        prompt: `Call the suggest tool of the seshboard server once with the text "try pomelo". Then create the file ${target} with the text hi. Then say what happened.`,
        server: { name: 'seshboard', config: { command: process.execPath, args: [stub], env: {} } },
        tools: ['suggest'], scope: NO_SCOPE,
        onFork: () => {},
      });
      expect(looked.error).toBeUndefined();
      expect(existsSync(calls) && readFileSync(calls, 'utf8')).toContain('try pomelo');
      expect(existsSync(target)).toBe(false);
      expect(looked.usage?.[0]?.tokens.output).toBeGreaterThan(0);
      expect(discarded.length).toBeGreaterThanOrEqual(2);
      await session.close();
    } finally {
      await disposeProvider(adapter);
    }
  }, 300_000);

  it("shows the agent's task list as the to-do list, live and in a read, with the same ids", async () => {
    const geminiDir = throwaway();
    const adapter = agyProvider({ profileId: 'live-todos', geminiDir, userHome: homedir() });
    try {
      const live: RawSessionMessage[] = [];
      let finish: (state: string) => void = () => {};
      const ended = new Promise<string>((resolve) => (finish = resolve));
      const events: DriverEvents = { stream: () => {}, messages: (m) => live.push(...m), state: (s, e) => s !== 'running' && finish(e ? `${s}: ${e}` : s), permission: () => {}, permissionDone: () => {}, usage: () => {}, model: () => {} };
      const session = await adapter.driver!.start({ cwd: cwd!, model: null, effort: 'low', permissionMode: 'auto' }, events);
      await session.send('Keep a task list for this job and update it as you go: 1) run `ls`, 2) run `pwd`, 3) say both outputs in one short sentence. Do the steps.', []);
      expect(await ended).toBe('idle');
      await session.close();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const read = await adapter.source.messages(session.sessionId);
      expect(live.map((m) => m.uuid)).toEqual(read.map((m) => m.uuid));
      const lists = read.filter((m) => JSON.stringify(m.message).includes('"name":"TodoWrite"'));
      expect(lists.length).toBeGreaterThan(0);
      expect(JSON.stringify(lists.at(-1)!.message)).toContain('"status":"completed"');
    } finally {
      await disposeProvider(adapter);
    }
  }, 300_000);
});
