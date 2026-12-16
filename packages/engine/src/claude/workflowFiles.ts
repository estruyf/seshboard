import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { WorkflowAgent, WorkflowRun } from '@seshboard/protocol';
import { parseWorkflowProgress } from '../host/workflowRuns.ts';

/**
 * A session's workflow runs as Claude Code leaves them on disk, for a session Seshboard doesn't run (started in a
 * terminal): the run's summary (`workflows/<runId>.json`, written when it ends) or, while it runs, its journal
 * (`subagents/workflows/<runId>/journal.jsonl`: an agent started, an agent's result), its script's `meta` and each
 * agent's own files. None of these formats is documented: whatever is missing or changed is left out, never thrown.
 */

const RUN_ID = /^wf_[A-Za-z0-9_-]{1,80}$/;
/** How much of the end of an agent's transcript is read for its last tool and its end. */
const TAIL_BYTES = 64 * 1024;
const HEAD_BYTES = 8 * 1024;

type Loose = Record<string, unknown>;

const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

function readJson(path: string): Loose | null {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    return value && typeof value === 'object' ? (value as Loose) : null;
  } catch {
    return null;
  }
}

/** The complete JSON lines of a part of a file (a cut first or last line is dropped). */
function readLines(path: string, from: 'head' | 'tail', bytes: number): Loose[] {
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    const size = fstatSync(fd).size;
    const length = Math.min(size, bytes);
    const start = from === 'head' ? 0 : size - length;
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, start);
    const lines = buffer.toString('utf8').split('\n');
    if (from === 'tail' && start > 0) lines.shift();
    if (from === 'head' && length < size) lines.pop();
    return lines.flatMap((line) => {
      try {
        const value = JSON.parse(line) as unknown;
        return value && typeof value === 'object' ? [value as Loose] : [];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

const time = (entry: Loose | undefined): number | null => {
  const at = entry ? Date.parse(String(entry.timestamp ?? '')) : NaN;
  return Number.isFinite(at) ? at : null;
};

/** A tool call in a line or two: the command, the file or the pattern it was given. */
export function toolSummary(input: unknown): string | null {
  if (!input || typeof input !== 'object') return null;
  const i = input as Loose;
  const value = str(i.command) ?? str(i.file_path) ?? str(i.pattern) ?? str(i.path) ?? str(i.url) ?? str(i.query) ?? Object.values(i).map(str).find((v) => v !== null) ?? null;
  if (!value) return null;
  const line = value.replace(/\s+/g, ' ').trim();
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

interface AgentFacts {
  startedAt: number | null;
  endedAt: number | null;
  lastToolName: string | null;
  lastToolSummary: string | null;
}

/** Facts of an agent's transcript, kept until the file changes: a running workflow is read every few seconds. */
const factsCache = new Map<string, { size: number; mtimeMs: number; facts: AgentFacts }>();
const FACTS_CACHE = 500;

function agentFacts(path: string): AgentFacts {
  const none: AgentFacts = { startedAt: null, endedAt: null, lastToolName: null, lastToolSummary: null };
  let stat;
  try {
    stat = statSync(path);
  } catch {
    return none;
  }
  const cached = factsCache.get(path);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.facts;
  const head = readLines(path, 'head', HEAD_BYTES);
  const tail = readLines(path, 'tail', TAIL_BYTES);
  const facts: AgentFacts = { ...none, startedAt: time(head.find((e) => time(e) !== null)), endedAt: time([...tail].reverse().find((e) => time(e) !== null)) };
  for (const entry of [...tail].reverse()) {
    const content = (entry.message as Loose | undefined)?.content;
    if (entry.type !== 'assistant' || !Array.isArray(content)) continue;
    const call = [...content].reverse().find((b) => b && typeof b === 'object' && (b as Loose).type === 'tool_use') as Loose | undefined;
    if (!call) continue;
    facts.lastToolName = str(call.name);
    facts.lastToolSummary = toolSummary(call.input);
    break;
  }
  factsCache.delete(path);
  factsCache.set(path, { size: stat.size, mtimeMs: stat.mtimeMs, facts });
  if (factsCache.size > FACTS_CACHE) factsCache.delete(factsCache.keys().next().value!);
  return facts;
}

/** A string literal's text, for the quotes a script's `meta` uses. */
const LITERAL = String.raw`(['"\x60])((?:\\.|(?!\1)[^\\])*)\1`;
const unescape = (text: string) => text.replace(/\\(.)/g, '$1');

/** The `meta` of a workflow script: name, description and phase titles. Claude Code requires it to be a plain literal. */
export function parseScriptMeta(script: string): { name: string | null; description: string | null; phases: string[] } {
  const meta = /export\s+const\s+meta\s*=\s*\{([\s\S]*?)\n\s*\}/.exec(script)?.[1] ?? /export\s+const\s+meta\s*=\s*\{([\s\S]*?)\}\s*$/m.exec(script)?.[1] ?? '';
  const field = (key: string) => {
    const match = new RegExp(String.raw`\b${key}\s*:\s*${LITERAL}`).exec(meta);
    return match ? unescape(match[2]!) : null;
  };
  const block = /\bphases\s*:\s*\[([\s\S]*?)\]/.exec(meta)?.[1] ?? '';
  const phases = [...block.matchAll(new RegExp(String.raw`\btitle\s*:\s*${LITERAL}`, 'g'))].map((m) => unescape(m[2]!));
  return { name: field('name'), description: field('description'), phases };
}

/** A finished run, from the summary Claude Code writes when it ends. */
function runFromSummary(runId: string, summary: Loose): WorkflowRun {
  const progress = parseWorkflowProgress(summary.workflowProgress) ?? { phases: [], agents: [] };
  const titles = Array.isArray(summary.phases) ? summary.phases.map((p) => str((p as Loose | null)?.title)).filter((t): t is string => t !== null) : [];
  const stamp = Date.parse(String(summary.timestamp ?? ''));
  const startedAt = num(summary.startTime) ?? (Number.isFinite(stamp) ? stamp - (num(summary.durationMs) ?? 0) : 0);
  const status = summary.status === 'failed' ? 'failed' : summary.status === 'killed' || summary.status === 'stopped' ? 'stopped' : 'completed';
  return {
    taskId: runId,
    toolUseId: null,
    name: str(summary.workflowName),
    description: str(summary.summary) ?? '',
    status,
    startedAt,
    endedAt: startedAt + (num(summary.durationMs) ?? 0),
    phases: progress.phases.length ? progress.phases : titles.map((title, i) => ({ index: i + 1, title })),
    agents: progress.agents,
    omitted: 0,
    error: str(summary.error),
  };
}

/** A run still going (or cut off), from its journal, its script and its agents' files. */
function runFromJournal(runId: string, sessionDir: string, live: boolean): WorkflowRun | null {
  const dir = join(sessionDir, 'subagents', 'workflows', runId);
  const journal = join(dir, 'journal.jsonl');
  if (!existsSync(journal)) return null;
  const scripts = join(sessionDir, 'workflows', 'scripts');
  const scriptFile = existsSync(scripts) ? readdirSync(scripts).find((f) => f.endsWith(`-${runId}.js`) || f === `${runId}.js`) : undefined;
  const meta = scriptFile ? parseScriptMeta(readFileSync(join(scripts, scriptFile), 'utf8')) : { name: null, description: null, phases: [] };
  const titles = [...meta.phases];
  const started = new Map<string, { label: string; phase: string | null }>();
  const results = new Map<string, string>();
  for (const line of readLines(journal, 'head', 8 * 1024 * 1024)) {
    const agentId = str(line.agentId);
    if (!agentId) continue;
    if (line.type === 'started') {
      const phase = str(line.phase);
      if (phase && !titles.includes(phase)) titles.push(phase);
      started.set(agentId, { label: str(line.label) ?? agentId, phase });
    } else if (line.type === 'result') {
      results.set(agentId, typeof line.result === 'string' ? line.result : '');
    }
  }
  const agents: WorkflowAgent[] = [...started].map(([agentId, { label, phase }], i) => {
    const metaFile = readJson(join(dir, `agent-${agentId}.meta.json`));
    const facts = agentFacts(join(dir, `agent-${agentId}.jsonl`));
    const done = results.has(agentId);
    const result = results.get(agentId) ?? null;
    return {
      index: i + 1,
      label,
      phaseIndex: phase ? titles.indexOf(phase) + 1 : null,
      agentId,
      model: str(metaFile?.pickedEffortModel) ?? str(metaFile?.model),
      state: done ? 'done' : 'progress',
      queuedAt: null,
      startedAt: facts.startedAt,
      attempt: null,
      lastToolName: done ? null : facts.lastToolName,
      lastToolSummary: done ? null : facts.lastToolSummary,
      tokens: null,
      toolCalls: null,
      durationMs: done && facts.startedAt !== null && facts.endedAt !== null ? facts.endedAt - facts.startedAt : null,
      promptPreview: null,
      resultPreview: result ? result.slice(0, 600) : null,
      error: null,
    };
  });
  let startedAt = Math.min(...agents.map((a) => a.startedAt ?? Infinity));
  if (!Number.isFinite(startedAt)) {
    try {
      startedAt = statSync(journal).birthtimeMs || statSync(journal).mtimeMs;
    } catch {
      startedAt = 0;
    }
  }
  return {
    taskId: runId,
    toolUseId: null,
    name: meta.name,
    description: meta.description ?? '',
    // Without a summary the run ended only if Claude Code stopped: nothing writes to it any more.
    status: live ? 'running' : 'stopped',
    startedAt,
    endedAt: live ? null : Math.max(startedAt, ...agents.map((a) => (a.startedAt ?? 0) + (a.durationMs ?? 0))),
    phases: titles.map((title, i) => ({ index: i + 1, title })),
    agents,
    omitted: 0,
    error: null,
  };
}

/**
 * Every workflow run of a session, oldest first, from its folder next to the transcript (`<session>.jsonl` without the
 * extension). `live`: Claude Code still runs the session, so a run without a summary is still going.
 */
export function readWorkflowRuns(sessionDir: string, live: boolean): WorkflowRun[] {
  const ids = new Set<string>();
  const list = (dir: string) => (existsSync(dir) ? readdirSync(dir) : []);
  for (const name of list(join(sessionDir, 'subagents', 'workflows'))) if (RUN_ID.test(name)) ids.add(name);
  for (const name of list(join(sessionDir, 'workflows'))) if (name.endsWith('.json') && RUN_ID.test(name.slice(0, -5))) ids.add(name.slice(0, -5));
  const runs: WorkflowRun[] = [];
  for (const runId of ids) {
    const summary = readJson(join(sessionDir, 'workflows', `${runId}.json`));
    const run = summary ? runFromSummary(runId, summary) : runFromJournal(runId, sessionDir, live);
    if (run) runs.push(run);
  }
  return runs.sort((a, b) => a.startedAt - b.startedAt);
}
