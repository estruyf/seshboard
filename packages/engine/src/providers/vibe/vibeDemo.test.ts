import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { demoVibe, VIBE_DEMO_REFUSAL, VIBE_DEMO_SESSIONS, vibeDemoJournalLine } from './vibeDemo.ts';
import { vibeProvider } from './vibeProvider.ts';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A demo home's `.vibe` with the journal files the demo writes (`writeVibeDemo`). */
function vibeHome(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'vibe-demo-')));
  dirs.push(dir);
  for (const item of VIBE_DEMO_SESSIONS) {
    const journal = join(dir, 'logs', 'session', 'unified', item.id, 'journal');
    mkdirSync(journal, { recursive: true });
    writeFileSync(join(journal, '0001.jsonl'), vibeDemoJournalLine(item, '/demo/acme-store', new Date()));
  }
  return dir;
}

describe('the demo Vibe', () => {
  it('lists the sessions with a journal file, signed in, and reads their conversations with tool calls', async () => {
    const dir = vibeHome();
    const adapter = vibeProvider({ profileId: 'vibe', vibeHome: dir, userHome: dir, shellEnv: async () => ({}), ...demoVibe() });
    const listed = await adapter.source.list();
    expect(listed.map((s) => s.sessionId).sort()).toEqual(VIBE_DEMO_SESSIONS.map((t) => t.id).sort());
    expect(listed.every((s) => s.provider === 'vibe' && s.cwd === '/demo/acme-store' && s.origin === 'cli')).toBe(true);
    expect(await adapter.status!()).toMatchObject({ binary: '/demo/bin/vibe', signedIn: true, account: 'os_keyring', problem: null });
    expect([...adapter.files.files().keys()].sort()).toEqual(VIBE_DEMO_SESSIONS.map((t) => t.id).sort());
    const messages = await adapter.source.messages(VIBE_DEMO_SESSIONS[0]!.id);
    const blocks = messages.flatMap((m) => {
      const content = (m.message as { content?: unknown } | undefined)?.content;
      return Array.isArray(content) ? (content as Array<{ type?: string; name?: string }>) : [];
    });
    const tools = blocks.filter((b) => b.type === 'tool_use').map((b) => b.name);
    expect(tools).toContain('Read');
    expect(tools).toContain('Edit');
    // The session's own model stands on its replies.
    expect(messages.some((m) => m.type === 'assistant' && (m.message as { model?: string }).model === VIBE_DEMO_SESSIONS[0]!.model)).toBe(true);
  });

  it('leaves out a session whose journal file is gone', async () => {
    const dir = vibeHome();
    rmSync(join(dir, 'logs', 'session', 'unified', VIBE_DEMO_SESSIONS[1]!.id), { recursive: true, force: true });
    const adapter = vibeProvider({ profileId: 'vibe', vibeHome: dir, userHome: dir, shellEnv: async () => ({}), ...demoVibe() });
    expect((await adapter.source.list()).map((s) => s.sessionId)).toEqual([VIBE_DEMO_SESSIONS[0]!.id]);
  });

  it('refuses to start or continue a session: the demo never reaches a real Vibe', async () => {
    const dir = vibeHome();
    const { createAppServer, binary } = demoVibe();
    const server = createAppServer({ binary, env: async () => ({ VIBE_HOME: dir }) });
    // A method the demo has no read for (starting one) refuses; reading answers.
    await expect(server.request('session/start' as 'setup/status', {} as never)).rejects.toThrow(VIBE_DEMO_REFUSAL);
    await expect(server.request('setup/status', {})).resolves.toMatchObject({ hasApiKey: true, activeCredentialSource: 'os_keyring' });
    await server.dispose();
  });
});
