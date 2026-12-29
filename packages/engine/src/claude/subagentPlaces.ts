import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { nearPlaces, type NearPlaces, type ToolItems } from '@seshboard/protocol';

/** shortcut: the latest subagents only, when a session's older ones turn out to matter keep what was found on disk. */
const MAX_AGENTS = 50;
/** The most subagents whose places are remembered, over all sessions. */
const MAX_KNOWN = 1_000;

/** The tool calls in a subagent's transcript, as the conversation has them. */
function toolItems(text: string): ToolItems {
  const items: Array<{ kind: string; name?: string; input?: unknown }> = [];
  for (const line of text.split('\n')) {
    if (!line.includes('"tool_use"')) continue;
    try {
      const content = (JSON.parse(line) as { message?: { content?: unknown } }).message?.content;
      for (const block of Array.isArray(content) ? content : []) if (block?.type === 'tool_use') items.push({ kind: 'tool', name: block.name, input: block.input });
    } catch {
      // A half-written last line: the next look-up reads it.
    }
  }
  return items;
}

/**
 * Where a Claude Code session's subagents worked (`nearPlaces`), the latest first. The session's own transcript has none of
 * it: a subagent's conversation is in `<session>/subagents/agent-<id>.jsonl`, a workflow's agents' in a folder below that.
 * A file is read again only when it has changed. Read from disk, as `agentUsage.ts` does: through the SDK, up to 50 of them
 * would hold up every other transcript in `ConfigDirLane`.
 */
export class SubagentPlaces {
  private readonly known = new Map<string, { size: number; mtime: number; places: Promise<NearPlaces | null> }>();

  async of(transcriptPath: string | null): Promise<NearPlaces[]> {
    if (!transcriptPath) return [];
    const dir = join(transcriptPath.replace(/\.jsonl$/, ''), 'subagents');
    const names = await readdir(dir, { recursive: true }).catch(() => [] as string[]);
    const files = await Promise.all(
      names
        .filter((name) => /(?:^|[\\/])agent-[^\\/]+\.jsonl$/.test(name))
        .map(async (name) => {
          const path = join(dir, name);
          const info = await stat(path).catch(() => null);
          return info && { path, size: info.size, mtime: info.mtimeMs };
        }),
    );
    const latest = files.filter((file) => file !== null).sort((a, b) => b.mtime - a.mtime).slice(0, MAX_AGENTS);
    const all: NearPlaces[] = [];
    // One at a time: a transcript can be megabytes.
    for (const { path, size, mtime } of latest) {
      let found = this.known.get(path);
      if (!found || found.size !== size || found.mtime !== mtime) {
        // The promise, so look-ups at the same time read it once.
        found = { size, mtime, places: readFile(path, 'utf8').then((text) => nearPlaces(toolItems(text)), () => null) };
        if (this.known.size >= MAX_KNOWN) this.known.clear();
        this.known.set(path, found);
      }
      const places = await found.places;
      if (places) all.push(places);
      // Not readable now: the next look-up tries again.
      else if (this.known.get(path) === found) this.known.delete(path);
    }
    return all;
  }
}
