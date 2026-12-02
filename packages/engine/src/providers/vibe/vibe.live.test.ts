import { mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import { disposeProvider, type DriverEvents } from '../provider.ts';
import { vibeProvider } from './vibeProvider.ts';

/**
 * Real Vibe, opt-in, in a throwaway folder (it costs a few small requests on your Mistral account):
 * `SESHBOARD_LIVE_VIBE_CWD=/path/to/throwaway/repo npx vitest run vibe.live`. The sessions go in a throwaway
 * `VIBE_HOME` (a made-up profile, so your own are never touched); the login is the system's, so you must have run
 * `vibe --setup` already.
 */
const cwd = process.env.SESHBOARD_LIVE_VIBE_CWD;
const model = process.env.SESHBOARD_LIVE_VIBE_MODEL ?? 'mistral-medium-latest';

describe.skipIf(!cwd)('Mistral Vibe, live', () => {
  it('runs a turn whose live messages are the ones a read gives later, and lists the session', async () => {
    const home = mkdtempSync(join(tmpdir(), 'seshboard-vibe-live-'));
    const adapter = vibeProvider({ profileId: 'live', vibeHome: home, userHome: homedir() });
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
      const session = await adapter.driver!.start({ cwd: cwd!, model, effort: 'low', permissionMode: 'default', instructions: 'End every reply with the word kiwi.' }, events);
      await session.send('Run `ls` with your shell tool, then say how many entries there are, in one short sentence.', []);
      expect(await ended).toBe('idle');
      await session.close();
      // The journal is written as it works: give the last step a moment.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const read = await adapter.source.messages(session.sessionId);
      // The live messages are the ones the read gives, in the same order, under the same ids.
      expect(live.map((m) => m.uuid)).toEqual(read.map((m) => m.uuid));
      expect(read.some((m) => JSON.stringify(m.message).includes('"name":"Bash"'))).toBe(true);
      expect((await adapter.source.list()).map((s) => s.sessionId)).toContain(session.sessionId);
      expect(adapter.files.files().has(session.sessionId)).toBe(true);

      // Rename names the session in Vibe's own list.
      await session.rename!('Live rename check');
      const renamed = (await adapter.source.list()).find((s) => s.sessionId === session.sessionId);
      expect(renamed?.customTitle).toBe('Live rename check');

      // A fork copies the session at one of its messages, keeping that message's whole turn, and the copy is listed.
      const picked = read.find((m) => m.type === 'user');
      expect(picked).toBeDefined();
      const forkId = await adapter.source.fork!(session.sessionId, picked!.uuid, {});
      expect(forkId).toBeTruthy();
      expect(forkId).not.toBe(session.sessionId);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect((await adapter.source.list()).map((s) => s.sessionId)).toContain(forkId);
      // The copy holds the conversation up to the turn it kept: the same first prompt, nothing after it yet.
      const forked = await adapter.source.messages(forkId);
      expect(forked.some((m) => m.type === 'user')).toBe(true);
      expect(forked.length).toBeLessThanOrEqual(read.length);

      // A rewind says what it would restore, then drops the message and everything after and restores the files.
      const last = forked.findLast((m) => m.type === 'user');
      expect(last).toBeDefined();
      const what = await session.rewind!(last!.uuid, true);
      expect(what.canRewind).toBe(true);
      const done = await session.rewind!(last!.uuid, false);
      expect(done.canRewind).toBe(true);
      expect(done.error).toBeNull();
      // The fork's last turn is gone: its read is shorter than the original's.
      const after = await adapter.source.messages(forkId);
      expect(after.length).toBeLessThan(read.length);
    } finally {
      await disposeProvider(adapter);
    }
  }, 300_000);
});
