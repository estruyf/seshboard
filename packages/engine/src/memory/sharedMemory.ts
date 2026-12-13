import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expandHome, joinPath } from '@seshboard/protocol';
import type { AppStateStore } from '../db/appState.ts';
import { blockBody, withBlock, withoutBlock, tildePath, type BlockMarkers } from './personal.ts';
import { unifiedDiff } from './textEdit.ts';

/**
 * The personal memory folder in every tool (docs/device-sync.md, Shared memory for every tool). Claude Code loads it
 * through the import line in each profile's CLAUDE.md (`memoryService.ts`); Codex, Copilot CLI and Antigravity CLI get
 * what this module writes from the folder's MEMORY.md: the index with full paths and where to save a new memory.
 *
 * - Sessions Seshboard starts get it from their driver: Codex's developer instructions (plus the folder as a writable
 *   root of the thread's sandbox), Copilot's appended system message (plus the folder allowed by Seshboard's own answer),
 *   Antigravity's appended system prompt.
 * - Sessions started in a terminal read a file: a marked block in each Codex profile's `AGENTS.md` and each Antigravity
 *   profile's `GEMINI.md` (its global rules), and Seshboard's own `instructions/seshboard-memory.instructions.md` in
 *   each Copilot profile's folder.
 *
 * Each device writes its own, with its own paths; sync never carries any of it (the block is taken out of AGENTS.md on
 * the way out, and the Copilot file is never read).
 */

export const CODEX_MARKERS: BlockMarkers = { start: '<!-- seshboard:memory start -->', end: '<!-- seshboard:memory end -->' };
export const COPILOT_MEMORY_FILE = 'seshboard-memory.instructions.md';
/** Codex's `project_doc_max_bytes` when its config doesn't set it: it stops adding instruction files past this. */
export const CODEX_DOC_MAX_BYTES = 32 * 1024;
/** Antigravity reads at most 24,000 bytes of each rule file (GEMINI.md, AGENTS.md) and cuts the rest. */
export const ANTIGRAVITY_RULE_MAX_BYTES = 24_000;
/** What Claude Code loads of MEMORY.md (`loadOrder.ts`). */
export const CLAUDE_INDEX_LINES = 200;
export const CLAUDE_INDEX_BYTES = 25 * 1024;

export type SharedTool = 'codex' | 'copilot' | 'antigravity';
const KEY: Record<SharedTool, string> = { codex: 'memory.shared.codex', copilot: 'memory.shared.copilot', antigravity: 'memory.shared.antigravity' };
/** The tools that read a marked block in a rules file of their own (the others get a file of Seshboard's). */
const BLOCK_FILE: Partial<Record<SharedTool, string>> = { codex: 'AGENTS.md', antigravity: 'GEMINI.md' };

/** Links in the index as full paths: the personal index writes `~/…`, which Codex, Copilot and Antigravity don't expand. */
export function fullPathIndex(index: string, home: string): string {
  return index.replace(/\]\((~[^)\s]*)\)/g, (_m, path: string) => `](${expandHome(path, home)})`);
}

/** What Codex, Copilot and Antigravity read about the personal folder: where it is, how to add to it, and its index. */
export function memoryInstructions(dir: string, index: string, home: string): string {
  const indexPath = joinPath(dir, 'MEMORY.md');
  const lines = fullPathIndex(index, home).trim();
  return [
    '## Personal memory',
    '',
    `The user's personal memory, shared by every project and every tool, is in \`${dir}\`. The index below has one line per memory: open a file when it matters to the task.`,
    '',
    `To remember something new about the user (a preference, how they like to work, who they are), write a Markdown file in that folder with frontmatter (\`name\`, \`description\`, and \`metadata.type\`: user, feedback, project or reference), and add one line for it to \`${indexPath}\`: \`- [Title](${joinPath(dir, 'name.md')}) — what it is about\`.`,
    '',
    lines || '(No memories yet.)',
  ].join('\n');
}

/** Seshboard's own instructions file for Copilot CLI: for every file, and saying it is written for you. */
export function copilotMemoryFile(text: string): string {
  return `---\napplyTo: "**"\n---\n\n<!-- Written by Seshboard from your personal memory on this device. It changes with the memory; edits here are lost. -->\n\n${text}\n`;
}

/** Codex's `project_doc_max_bytes` in a `config.toml` (its top level), or the default. */
export function codexDocMaxBytes(configToml: string | null): number {
  const match = configToml ? /^\s*project_doc_max_bytes\s*=\s*(\d+)/m.exec(configToml.split(/^\s*\[/m)[0] ?? '') : null;
  return match ? Number(match[1]) : CODEX_DOC_MAX_BYTES;
}

const readText = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

/** A file of its own (not a link) or none: Seshboard never writes through a link. */
const writable = (path: string) => {
  try {
    return lstatSync(path).isFile();
  } catch {
    return !existsSync(path);
  }
};

export interface SharedMemoryOptions {
  appState: AppStateStore;
  /** The personal folder now. */
  personalDir(): string;
  home: string;
  /** Codex's, Copilot's and Antigravity's profiles: their config folders (`CODEX_HOME`, `COPILOT_HOME`, `--gemini-dir`). */
  homes(tool: SharedTool): Array<{ profileId: string; name: string; home: string }>;
  /** Takes Seshboard's Copilot file away (to the Trash, through main), when Copilot stops using the personal memory. */
  trashCopilotFile(path: string, copilotHome: string): Promise<void>;
  /** Takes an empty AGENTS.md or GEMINI.md Seshboard made away (to the Trash, through main), when its block is taken out again. */
  trashRulesFile(path: string, home: string): Promise<void>;
  /** Where a refused Trash is written down, so the other profiles still go on. */
  log?(level: 'warn', message: string): void;
}

/** Where each tool's file is, per profile, and whether it holds the personal memory as it is now. */
export interface SharedFile {
  profileId: string;
  name: string;
  path: string;
  installed: boolean;
  upToDate: boolean;
  /** Another tool that reads this file too (Gemini CLI reads `~/.gemini/GEMINI.md`), else null. */
  alsoReadBy: string | null;
}

export class SharedMemory {
  constructor(private readonly o: SharedMemoryOptions) {}

  enabled(tool: SharedTool): boolean {
    return this.o.appState.get(KEY[tool]) === true;
  }

  /** Not now on Settings › Memory's one-time card: it doesn't offer the tool again on this device. */
  offerDismissed(tool: SharedTool): boolean {
    return this.o.appState.get(`${KEY[tool]}.offerDismissed`) === true;
  }

  dismissOffer(tool: SharedTool): void {
    this.o.appState.set(`${KEY[tool]}.offerDismissed`, true);
  }

  /** The instructions for now, from the personal folder's MEMORY.md. */
  text(): string {
    const dir = this.o.personalDir();
    return memoryInstructions(dir, readText(join(dir, 'MEMORY.md')) ?? '', this.o.home);
  }

  /** What a session Seshboard starts gets: the text, and the folder it may write in; null while the tool is off. */
  forDriver(tool: SharedTool): { text: string; dir: string } | null {
    return this.enabled(tool) ? { text: this.text(), dir: this.o.personalDir() } : null;
  }

  private target(tool: SharedTool, home: string): string {
    const block = BLOCK_FILE[tool];
    return block ? join(home, block) : join(home, 'instructions', COPILOT_MEMORY_FILE);
  }

  /** The rules files Seshboard made (there was none): turning the tool off takes them away again. Pass a path to add or drop it. */
  private created(path?: string, add = true): string[] {
    const list = (this.o.appState.get('memory.shared.created') as string[] | null) ?? [];
    if (path === undefined) return list;
    const next = add ? [...new Set([...list, path])] : list.filter((p) => p !== path);
    if (next.length !== list.length) this.o.appState.set('memory.shared.created', next);
    return next;
  }

  /** The file's text with the memory in it as it is now. */
  private next(tool: SharedTool, before: string | null): string {
    return BLOCK_FILE[tool] ? withBlock(before ?? '', this.text(), CODEX_MARKERS) : copilotMemoryFile(this.text());
  }

  files(tool: SharedTool): SharedFile[] {
    return this.o.homes(tool).map(({ profileId, name, home }) => {
      const path = this.target(tool, home);
      const before = readText(path);
      const installed = BLOCK_FILE[tool] ? before !== null && blockBody(before, CODEX_MARKERS) !== null : before !== null;
      const alsoReadBy = tool === 'antigravity' && path === join(this.o.home, '.gemini', 'GEMINI.md') ? 'Gemini CLI' : null;
      return { profileId, name, path, installed, upToDate: installed && before === this.next(tool, before), alsoReadBy };
    });
  }

  /** What turning it on would change in each file, before anything is written. */
  preview(tool: SharedTool): Array<{ profileId: string; path: string; exists: boolean; diff: string }> {
    return this.o.homes(tool).map(({ profileId, home }) => {
      const path = this.target(tool, home);
      const before = readText(path);
      return { profileId, path, exists: before !== null, diff: unifiedDiff(before ?? '', this.next(tool, before), tildePath(path, this.o.home), before === null) };
    });
  }

  /** Turns a tool's use of the personal memory on (writes its files) or off (takes them out again). */
  async set(tool: SharedTool, on: boolean): Promise<void> {
    this.o.appState.set(KEY[tool], on);
    // Turned on once, its one-time card has done its job: turning it off again later doesn't bring the card back.
    if (on) {
      this.dismissOffer(tool);
      return this.refresh();
    }
    for (const { home } of this.o.homes(tool)) {
      const path = this.target(tool, home);
      const before = readText(path);
      // A file that is gone, has no block or can't be written is not Seshboard's to remove any more: drop its record, or a
      // later off could take an empty file of the user's own.
      if (before === null) {
        this.created(path, false);
        continue;
      }
      try {
        if (BLOCK_FILE[tool]) {
          if (blockBody(before, CODEX_MARKERS) === null || !writable(path)) {
            this.created(path, false);
            continue;
          }
          const rest = withoutBlock(before, CODEX_MARKERS);
          // A file Seshboard made holds nothing else: it goes again. Any other file is given back as it was.
          writeFileSync(path, rest);
          const made = rest === '' && this.created().includes(path);
          this.created(path, false);
          if (made) await this.o.trashRulesFile(path, home);
        } else await this.o.trashCopilotFile(path, home);
      } catch (error) {
        this.o.log?.('warn', `Could not take ${path} away: ${(error as Error).message}`);
      }
    }
  }

  /** Writes what changed for every tool that uses the personal memory (after the index changed). Never throws. */
  refresh(): void {
    for (const tool of ['codex', 'copilot', 'antigravity'] as const) {
      if (!this.enabled(tool)) continue;
      for (const { home } of this.o.homes(tool)) {
        const path = this.target(tool, home);
        try {
          const before = readText(path);
          const after = this.next(tool, before);
          if (after === before || !writable(path)) continue;
          mkdirSync(join(path, '..'), { recursive: true });
          writeFileSync(path, after);
          if (before === null && BLOCK_FILE[tool]) this.created(path);
        } catch {
          // A folder that can't be written: the file is left as it was.
        }
      }
    }
  }

  /**
   * The smallest limit on the index among the tools that use it: Claude Code reads 200 lines or 25 KB of MEMORY.md;
   * Codex stops adding instruction files at `project_doc_max_bytes`, which the rest of its AGENTS.md and the
   * instructions around the index take part of; Antigravity cuts a rule file at 24,000 bytes, the rest of its GEMINI.md and
   * the instructions around the index counting too.
   */
  limit(claudeOn: boolean): { lines: number | null; bytes: number; by: string } | null {
    const limits: Array<{ lines: number | null; bytes: number; by: string }> = [];
    if (claudeOn) limits.push({ lines: CLAUDE_INDEX_LINES, bytes: CLAUDE_INDEX_BYTES, by: 'Claude Code' });
    if (this.enabled('codex')) {
      const dir = this.o.personalDir();
      const index = readText(join(dir, 'MEMORY.md')) ?? '';
      const around = Buffer.byteLength(this.text()) - Buffer.byteLength(fullPathIndex(index, this.o.home).trim());
      for (const { home } of this.o.homes('codex')) {
        const others = Buffer.byteLength(withoutBlock(readText(join(home, 'AGENTS.md')) ?? '', CODEX_MARKERS));
        limits.push({ lines: null, bytes: Math.max(0, codexDocMaxBytes(readText(join(home, 'config.toml'))) - others - around - 100), by: 'Codex' });
      }
    }
    if (this.enabled('antigravity')) {
      const dir = this.o.personalDir();
      const index = readText(join(dir, 'MEMORY.md')) ?? '';
      const around = Buffer.byteLength(this.text()) - Buffer.byteLength(fullPathIndex(index, this.o.home).trim());
      for (const { home } of this.o.homes('antigravity')) {
        // The block goes at the end of GEMINI.md, so past the cap it is what Antigravity cuts first.
        const others = Buffer.byteLength(withoutBlock(readText(join(home, 'GEMINI.md')) ?? '', CODEX_MARKERS));
        limits.push({ lines: null, bytes: Math.max(0, ANTIGRAVITY_RULE_MAX_BYTES - others - around - 100), by: 'Antigravity' });
      }
    }
    return limits.sort((a, b) => a.bytes - b.bytes)[0] ?? null;
  }
}
