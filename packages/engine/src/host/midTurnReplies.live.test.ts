/**
 * Answer while working against the real Claude Code CLI (about a cent of Haiku). The flag and its event are internal to
 * Claude Code, so run this after an update of it or of the SDK. With a UserPromptSubmit hook in your settings Claude Code
 * gives no answers: put `{ "disableAllHooks": true }` in the throwaway repo's .claude/settings.json. Its data folder stays in the system's temp folder.
 * Opt-in: SESHBOARD_LIVE_CWD=/path/to/throwaway/git/repo npx vitest run midTurnReplies.live
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { afterAll, describe, expect, it } from 'vitest';
import { createRpcClient, messagePortTransport, type Contract, type DomLikePort, type MidTurnReply, type SessionHostInfo, type TranscriptMessage } from '@seshboard/protocol';
import { createEngine } from '../engine.ts';

const cwd = process.env.SESHBOARD_LIVE_CWD;
const asDomPort = (port: MessagePort) => port as unknown as DomLikePort;
const until = async (what: string, check: () => boolean, timeoutMs = 90_000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
};

describe.skipIf(!cwd)('live: answers while Claude works', () => {
  if (!cwd) return;
  const dataDir = mkdtempSync(join(tmpdir(), 'seshboard-live-'));
  const engine = createEngine({ dataDir, onLog: (e) => e.level !== 'debug' && console.log(`[engine] ${e.level}: ${e.message}`) });
  engine.setMidTurnReplies(true);
  const { port1, port2 } = new MessageChannel();
  engine.attach(messagePortTransport(asDomPort(port1)));
  const client = createRpcClient<Contract>(messagePortTransport(asDomPort(port2)), { timeoutMs: 120_000 });
  let host: SessionHostInfo | undefined;
  let replies: MidTurnReply[] = [];
  let transcript: TranscriptMessage[] = [];
  client.on('session.host', (h) => (host = h));
  client.on('midTurnReplies.changed', (e) => (replies = e.replies));
  client.on('transcript.updated', (u) => (transcript = u.mode === 'replace' ? u.messages : u.mode === 'splice' ? [...transcript.slice(0, u.at ?? 0), ...u.messages] : [...transcript, ...u.messages]));
  const answerTo = (uuid: string) => replies.find((r) => r.messageUuid === uuid)?.text ?? null;

  afterAll(() => {
    client.dispose();
    engine.close();
    port1.close();
    port2.close();
  });

  it('answers a steer and a queued message while a command runs, and the command goes on', async () => {
    const { sessionId } = await client.call('session.create', {
      cwd,
      model: 'haiku',
      permissionMode: 'bypassPermissions',
      prompt: 'Run exactly this in Bash in the foreground, not in the background: sleep 25. Then reply with the word DONE.',
    });
    await client.call('transcript.watch', { sessionId });
    await until('the command runs', () => host?.step != null);
    await new Promise((r) => setTimeout(r, 1_500));

    const at = Date.now();
    const steer = await client.call('session.send', { sessionId, text: 'How is it going? Which command runs now?', attachments: [], fork: false, mode: 'steer' });
    await until('the steer’s answer', () => answerTo(steer.messageUuid) !== null, 20_000);
    console.log(`steer answered in ${Date.now() - at}ms: ${answerTo(steer.messageUuid)}`);

    const queuedAt = Date.now();
    const queued = await client.call('session.send', { sessionId, text: 'What is the capital of Australia?', attachments: [], fork: false, mode: 'queue' });
    expect(queued.queued).toBe(true);
    await until('the queued message’s answer', () => answerTo(queued.messageUuid) !== null, 20_000);
    console.log(`queued message answered in ${Date.now() - queuedAt}ms: ${answerTo(queued.messageUuid)}`);
    // The command still runs, and the message still waits.
    expect(host!.state).toBe('running');
    expect(host!.step).toBeTruthy();
    expect(host!.queue.map((m) => m.id)).toEqual([queued.messageUuid]);

    await until('both turns end', () => host!.state === 'idle' && transcript.slice(transcript.findIndex((m) => m.uuid === queued.messageUuid)).some((m) => m.role === 'assistant') && transcript.some((m) => m.uuid === queued.messageUuid));
    // In the file under the same uuids, so each answer stays under its message after a reload.
    const { messages } = await client.call('transcript.get', { sessionId });
    const uuids = messages.map((m) => m.uuid);
    expect(uuids).toContain(steer.messageUuid);
    expect(uuids).toContain(queued.messageUuid);
    expect((await client.call('session.midTurnReplies', { sessionId })).replies.map((r) => r.messageUuid)).toEqual([steer.messageUuid, queued.messageUuid]);
    for (const m of messages) for (const b of m.blocks) if (b.type === 'text') console.log(`${m.role}: ${b.text}`);
    await client.call('session.close', { sessionId });
    console.log(`cost $${host?.costUsd}`);
  }, 150_000);
});
