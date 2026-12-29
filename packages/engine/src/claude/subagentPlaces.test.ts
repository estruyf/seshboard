import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SubagentPlaces } from './subagentPlaces.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sb-agent-places-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const call = (name: string, input: unknown) => `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Now' }, { type: 'tool_use', id: 't', name, input }] } })}\n`;
/** Writes a subagent's transcript, last changed at `at` (seconds). */
function agent(name: string, at: number, text: string): string {
  const path = join(dir, 's1', 'subagents', name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  utimesSync(path, at, at);
  return path;
}

describe('SubagentPlaces', () => {
  it('has where each subagent worked, the latest first, a workflow’s agents too', async () => {
    agent('agent-a.jsonl', 100, call('Edit', { file_path: '/api/a.ts' }) + call('Bash', { command: 'cd /api && ls' }));
    agent('agent-b.jsonl', 300, call('Read', { file_path: '/web/b.ts' }));
    agent(join('workflows', 'run1', 'agent-c.jsonl'), 200, call('Write', { file_path: '/docs/c.md' }));
    agent('agent-a.meta.json', 400, '{"toolUseId":"t"}');
    agent('journal.jsonl', 400, call('Read', { file_path: '/not/an/agent.ts' }));
    expect(await new SubagentPlaces().of(join(dir, 's1.jsonl'))).toEqual([
      { files: ['/web/b.ts'], folders: [] },
      { files: ['/docs/c.md'], folders: [] },
      { files: ['/api/a.ts'], folders: ['/api'] },
    ]);
  });

  it('reads a file again once it has changed, and leaves out a half-written line', async () => {
    const places = new SubagentPlaces();
    const transcript = join(dir, 's1.jsonl');
    const path = agent('agent-a.jsonl', 100, `${call('Read', { file_path: '/a.ts' })}{"type":"assistant","message":{"content":[{"type":"tool_use","na`);
    const [first] = await places.of(transcript);
    expect(first).toEqual({ files: ['/a.ts'], folders: [] });
    expect((await places.of(transcript))[0]).toBe(first);
    writeFileSync(path, call('Read', { file_path: '/a.ts' }));
    appendFileSync(path, call('Read', { file_path: '/b.ts' }));
    expect(await places.of(transcript)).toEqual([{ files: ['/b.ts', '/a.ts'], folders: [] }]);
  });

  it('has none for a session without subagents or without a transcript', async () => {
    expect(await new SubagentPlaces().of(join(dir, 'none.jsonl'))).toEqual([]);
    expect(await new SubagentPlaces().of(null)).toEqual([]);
  });
});
