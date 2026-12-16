import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseScriptMeta, readWorkflowRuns, toolSummary } from './workflowFiles.ts';

// Laid out the way Claude Code 2.1.330 leaves a session's workflows next to its transcript.
let session: string;
const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

function runFolder(runId: string) {
  const dir = join(session, 'subagents', 'workflows', runId);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writeRunning(runId: string) {
  const dir = runFolder(runId);
  mkdirSync(join(session, 'workflows', 'scripts'), { recursive: true });
  writeFileSync(
    join(session, 'workflows', 'scripts', `review-${runId}.js`),
    "export const meta = {\n  name: 'review',\n  description: 'Review it, then check what\\'s left',\n  phases: [{ title: 'Review' }, { title: \"Check\" }],\n}\n\nawait agent('x')\n",
  );
  writeFileSync(
    join(dir, 'journal.jsonl'),
    jsonl([
      { type: 'launched' },
      { type: 'started', key: 'v2:1', agentId: 'a1', label: 'review:engine', phase: 'Review' },
      { type: 'started', key: 'v2:2', agentId: 'a2', label: 'review:ui', phase: 'Review' },
      { type: 'result', key: 'v2:1', agentId: 'a1', result: 'No problems found.' },
    ]),
  );
  writeFileSync(join(dir, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'workflow-subagent', description: 'review:engine', workflowPhase: 'Review', model: 'opus', pickedEffortModel: 'claude-opus-5-5' }));
  writeFileSync(join(dir, 'agent-a2.meta.json'), JSON.stringify({ agentType: 'workflow-subagent', description: 'review:ui', model: 'haiku' }));
  writeFileSync(
    join(dir, 'agent-a1.jsonl'),
    jsonl([
      { type: 'user', timestamp: '2026-12-01T10:00:00.000Z', message: { role: 'user', content: 'Review the engine.' } },
      { type: 'assistant', timestamp: '2026-12-01T10:03:00.000Z', message: { content: [{ type: 'text', text: 'No problems found.' }] } },
    ]),
  );
  writeFileSync(
    join(dir, 'agent-a2.jsonl'),
    jsonl([
      { type: 'user', timestamp: '2026-12-01T10:00:05.000Z', message: { role: 'user', content: 'Review the UI.' } },
      { type: 'assistant', timestamp: '2026-12-01T10:01:00.000Z', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/repo/apps/ui/src/App.tsx' } }] } },
      { type: 'user', timestamp: '2026-12-01T10:01:01.000Z', message: { content: [{ type: 'tool_result', content: '…' }] } },
    ]),
  );
}

beforeEach(() => {
  session = join(mkdtempSync(join(tmpdir(), 'seshboard-workflows-')), 'session');
  mkdirSync(session);
});
afterEach(() => rmSync(join(session, '..'), { recursive: true, force: true }));

describe('readWorkflowRuns', () => {
  it('reads a running run from its journal, script and agent files', () => {
    writeRunning('wf_abc-123');
    const [run] = readWorkflowRuns(session, true);
    expect(run).toMatchObject({ taskId: 'wf_abc-123', name: 'review', description: "Review it, then check what's left", status: 'running', endedAt: null });
    expect(run!.phases).toEqual([
      { index: 1, title: 'Review' },
      { index: 2, title: 'Check' },
    ]);
    expect(run!.agents.map((a) => [a.label, a.agentId, a.phaseIndex, a.state, a.model])).toEqual([
      ['review:engine', 'a1', 1, 'done', 'claude-opus-5-5'],
      ['review:ui', 'a2', 1, 'progress', 'haiku'],
    ]);
    expect(run!.agents[0]).toMatchObject({ durationMs: 180_000, resultPreview: 'No problems found.', lastToolName: null });
    expect(run!.agents[1]).toMatchObject({ startedAt: Date.parse('2026-12-01T10:00:05.000Z'), lastToolName: 'Read', lastToolSummary: '/repo/apps/ui/src/App.tsx' });
    expect(run!.startedAt).toBe(Date.parse('2026-12-01T10:00:00.000Z'));
  });

  it('calls a run without a summary stopped once Claude Code no longer runs the session', () => {
    writeRunning('wf_abc-123');
    const [run] = readWorkflowRuns(session, false);
    expect(run!.status).toBe('stopped');
    expect(run!.endedAt).not.toBeNull();
  });

  it('takes a phase from the journal when the script has none', () => {
    writeRunning('wf_abc-123');
    writeFileSync(join(session, 'workflows', 'scripts', 'review-wf_abc-123.js'), "export const meta = { name: 'review' }\n");
    const [run] = readWorkflowRuns(session, true);
    expect(run!.phases).toEqual([{ index: 1, title: 'Review' }]);
  });

  it('reads a finished run from its summary', () => {
    mkdirSync(join(session, 'workflows'), { recursive: true });
    writeFileSync(
      join(session, 'workflows', 'wf_done-1.json'),
      JSON.stringify({
        runId: 'wf_done-1',
        taskId: 'w1',
        workflowName: 'probe',
        summary: 'Two phases',
        status: 'completed',
        startTime: 1000,
        durationMs: 5000,
        phases: [{ title: 'Write' }],
        workflowProgress: [
          { type: 'workflow_phase', index: 1, title: 'Write' },
          { type: 'workflow_agent', index: 1, label: 'write:tides', phaseIndex: 1, agentId: 'a1', model: 'claude-haiku-5-5', state: 'done', tokens: 25_625, durationMs: 2857 },
        ],
      }),
    );
    const [run] = readWorkflowRuns(session, true);
    expect(run).toMatchObject({ taskId: 'wf_done-1', name: 'probe', description: 'Two phases', status: 'completed', startedAt: 1000, endedAt: 6000 });
    expect(run!.agents[0]).toMatchObject({ label: 'write:tides', state: 'done', tokens: 25_625 });
  });

  it('lists runs oldest first, and nothing for a session without workflows', () => {
    expect(readWorkflowRuns(session, true)).toEqual([]);
    mkdirSync(join(session, 'workflows'), { recursive: true });
    writeFileSync(join(session, 'workflows', 'wf_b.json'), JSON.stringify({ workflowName: 'second', status: 'completed', startTime: 2000 }));
    writeFileSync(join(session, 'workflows', 'wf_a.json'), JSON.stringify({ workflowName: 'first', status: 'completed', startTime: 1000 }));
    writeFileSync(join(session, 'workflows', 'notes.json'), '{}');
    expect(readWorkflowRuns(session, true).map((r) => r.name)).toEqual(['first', 'second']);
  });

  it('skips a run whose files are broken', () => {
    mkdirSync(join(session, 'workflows'), { recursive: true });
    writeFileSync(join(session, 'workflows', 'wf_bad.json'), '{ not json');
    runFolder('wf_bad');
    expect(readWorkflowRuns(session, true)).toEqual([]);
  });
});

describe('parseScriptMeta', () => {
  it('reads quotes of every kind and escaped ones', () => {
    expect(parseScriptMeta("export const meta = {\n  name: `spec`,\n  description: \"Say \\\"hi\\\"\",\n  phases: [{ title: 'A' }, { title: `B` }],\n}\n")).toEqual({ name: 'spec', description: 'Say "hi"', phases: ['A', 'B'] });
  });

  it('gives nothing for a script without meta', () => {
    expect(parseScriptMeta('await agent("x")')).toEqual({ name: null, description: null, phases: [] });
  });
});

describe('toolSummary', () => {
  it('names the command, the file or the pattern', () => {
    expect(toolSummary({ command: 'npx  vitest\nrun' })).toBe('npx vitest run');
    expect(toolSummary({ pattern: 'askApproval', path: 'src' })).toBe('askApproval');
    expect(toolSummary(null)).toBeNull();
  });
});
