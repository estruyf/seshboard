import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createAppStateStore } from '../db/appState.ts';
import { openCacheDatabase, type CacheDatabase } from '../db/database.ts';
import { ANTIGRAVITY_RULE_MAX_BYTES, CODEX_DOC_MAX_BYTES, CODEX_MARKERS, codexDocMaxBytes, COPILOT_MEMORY_FILE, fullPathIndex, memoryInstructions, SharedMemory } from './sharedMemory.ts';

const dirs: string[] = [];
const caches: CacheDatabase[] = [];
afterEach(() => {
  caches.splice(0).forEach((c) => c.close());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});
const temp = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-shared-')));
  dirs.push(dir);
  return dir;
};

function setup() {
  const home = temp();
  const personal = join(home, 'memory');
  mkdirSync(personal, { recursive: true });
  writeFileSync(join(personal, 'MEMORY.md'), '- [Prefs](~/memory/prefs.md) — how I like answers\n');
  const codex = join(home, '.codex');
  const copilot = join(home, '.copilot');
  const gemini = join(home, '.gemini');
  const vibe = join(home, '.vibe');
  mkdirSync(vibe, { recursive: true });
  writeFileSync(join(vibe, 'AGENTS.md'), '# My Vibe rules\n');
  mkdirSync(gemini, { recursive: true });
  writeFileSync(join(gemini, 'GEMINI.md'), '# My Antigravity rules\n');
  mkdirSync(codex, { recursive: true });
  writeFileSync(join(codex, 'AGENTS.md'), '# My Codex rules\n');
  const cache = openCacheDatabase(join(home, 'cache.sqlite'));
  caches.push(cache);
  const trashed: string[] = [];
  const shared = new SharedMemory({
    appState: createAppStateStore(cache.db),
    personalDir: () => personal,
    home,
    homes: (tool) => [{ profileId: tool, name: tool, home: tool === 'codex' ? codex : tool === 'antigravity' ? gemini : tool === 'vibe' ? vibe : copilot }],
    trashCopilotFile: async (path) => void (trashed.push(path), rmSync(path)),
  });
  return { home, personal, codex, copilot, gemini, vibe, shared, trashed };
}

describe('shared memory', () => {
  it('writes the index with full paths and where to save a new memory', () => {
    expect(fullPathIndex('- [A](~/m/a.md) — x', '/Users/me')).toBe('- [A](/Users/me/m/a.md) — x');
    expect(fullPathIndex('- [A](~/m/a.md)', 'C:\\Users\\me')).toBe('- [A](C:\\Users\\me\\m\\a.md)');
    const text = memoryInstructions('/Users/me/memory', '- [A](~/memory/a.md) — x\n', '/Users/me');
    expect(text).toContain('- [A](/Users/me/memory/a.md) — x');
    expect(text).toContain('`/Users/me/memory/MEMORY.md`');
    expect(memoryInstructions('/m', '', '/h')).toContain('(No memories yet.)');
  });

  it('reads Codex’s project_doc_max_bytes, at the top level only', () => {
    expect(codexDocMaxBytes(null)).toBe(CODEX_DOC_MAX_BYTES);
    expect(codexDocMaxBytes('model = "x"\nproject_doc_max_bytes = 65536\n')).toBe(65536);
    expect(codexDocMaxBytes('[profiles.a]\nproject_doc_max_bytes = 1\n')).toBe(CODEX_DOC_MAX_BYTES);
  });

  it('gives Codex a block in AGENTS.md, keeps it current, and takes it out again leaving the file as it was', async () => {
    const t = setup();
    expect(t.shared.forDriver('codex')).toBeNull();
    expect(t.shared.preview('codex')[0]!.diff).toContain('+<!-- seshboard:memory start -->');
    await t.shared.set('codex', true);
    const agents = () => readFileSync(join(t.codex, 'AGENTS.md'), 'utf8');
    expect(agents()).toContain('# My Codex rules\n\n' + CODEX_MARKERS.start);
    expect(agents()).toContain(`(${join(t.home, 'memory', 'prefs.md')})`);
    expect(t.shared.files('codex')[0]).toMatchObject({ installed: true, upToDate: true });
    expect(t.shared.forDriver('codex')).toMatchObject({ dir: t.personal });
    // A new memory: the block follows.
    writeFileSync(join(t.personal, 'MEMORY.md'), '- [Prefs](~/memory/prefs.md) — how I like answers\n- [Team](~/memory/team.md) — who is who\n');
    expect(t.shared.files('codex')[0]!.upToDate).toBe(false);
    t.shared.refresh();
    expect(agents()).toContain('team.md');
    await t.shared.set('codex', false);
    expect(agents()).toBe('# My Codex rules\n');
  });

  it('gives Antigravity a block in GEMINI.md, for its sessions too, and takes it out again leaving the file as it was', async () => {
    const t = setup();
    expect(t.shared.forDriver('antigravity')).toBeNull();
    await t.shared.set('antigravity', true);
    const rules = () => readFileSync(join(t.gemini, 'GEMINI.md'), 'utf8');
    expect(rules()).toContain('# My Antigravity rules\n\n' + CODEX_MARKERS.start);
    expect(t.shared.files('antigravity')[0]).toMatchObject({ installed: true, upToDate: true });
    expect(t.shared.forDriver('antigravity')).toMatchObject({ dir: t.personal });
    await t.shared.set('antigravity', false);
    expect(rules()).toBe('# My Antigravity rules\n');
    expect(t.shared.forDriver('antigravity')).toBeNull();
  });

  it('gives Copilot a file of its own, and takes it to the Trash when it stops', async () => {
    const t = setup();
    await t.shared.set('copilot', true);
    const file = join(t.copilot, 'instructions', COPILOT_MEMORY_FILE);
    expect(readFileSync(file, 'utf8')).toMatch(/^---\napplyTo: "\*\*"\n---/);
    await t.shared.set('copilot', false);
    expect(t.trashed).toEqual([file]);
    expect(existsSync(file)).toBe(false);
  });

  it('remembers Not now on the one-time offer, and writes nothing for it', () => {
    const t = setup();
    expect(t.shared.offerDismissed('codex')).toBe(false);
    t.shared.dismissOffer('codex');
    expect(t.shared.offerDismissed('codex')).toBe(true);
    expect(t.shared.offerDismissed('copilot')).toBe(false);
    expect(t.shared.enabled('codex')).toBe(false);
    expect(readFileSync(join(t.codex, 'AGENTS.md'), 'utf8')).toBe('# My Codex rules\n');
  });

  it('says the smallest limit among the tools that use it', async () => {
    const t = setup();
    expect(t.shared.limit(false)).toBeNull();
    expect(t.shared.limit(true)).toEqual({ lines: 200, bytes: 25 * 1024, by: 'Claude Code' });
    writeFileSync(join(t.codex, 'config.toml'), 'project_doc_max_bytes = 4096\n');
    await t.shared.set('codex', true);
    const limit = t.shared.limit(true)!;
    expect(limit.by).toBe('Codex');
    expect(limit.lines).toBeNull();
    expect(limit.bytes).toBeLessThan(4096);
  });

  it("takes agy's cap as 24,000 bytes, not 24 KiB", () => {
    expect(ANTIGRAVITY_RULE_MAX_BYTES).toBe(24_000);
  });

  it('gives AGENTS.md and GEMINI.md back byte for byte when turned off: no final newline, blank lines at the end, CRLF', async () => {
    const t = setup();
    for (const [tool, dir, file] of [['codex', t.codex, 'AGENTS.md'], ['antigravity', t.gemini, 'GEMINI.md'], ['vibe', t.vibe, 'AGENTS.md']] as const) {
      for (const original of ['no final newline', 'one newline\n', 'blank lines at the end\n\n\n', 'crlf\r\nlines\r\n', '\n', 'a\n  \n']) {
        writeFileSync(join(dir, file), original);
        await t.shared.set(tool, true);
        expect(readFileSync(join(dir, file), 'utf8')).toContain('<!-- seshboard:memory start -->');
        await t.shared.set(tool, false);
        expect(readFileSync(join(dir, file), 'utf8')).toBe(original);
      }
    }
  });

  it("gives Vibe a block in its AGENTS.md and the folder for its sessions, and takes it out leaving the file as it was", async () => {
    const t = setup();
    expect(t.shared.forDriver('vibe')).toBeNull();
    await t.shared.set('vibe', true);
    expect(readFileSync(join(t.vibe, 'AGENTS.md'), 'utf8')).toContain('# My Vibe rules\n\n' + CODEX_MARKERS.start);
    expect(t.shared.files('vibe')[0]).toMatchObject({ installed: true, upToDate: true });
    expect(t.shared.forDriver('vibe')).toMatchObject({ dir: t.personal });
    await t.shared.set('vibe', false);
    expect(readFileSync(join(t.vibe, 'AGENTS.md'), 'utf8')).toBe('# My Vibe rules\n');
    expect(t.shared.forDriver('vibe')).toBeNull();
    expect(t.trashed).toEqual([]);
  });

  it('leaves a rules file it made empty when its block comes out, and never trashes it', async () => {
    const t = setup();
    rmSync(join(t.codex, 'AGENTS.md'));
    await t.shared.set('codex', true);
    await t.shared.set('codex', false);
    expect(readFileSync(join(t.codex, 'AGENTS.md'), 'utf8')).toBe('');
    expect(t.trashed).toEqual([]);
    // A file you wrote in since stays, with what you wrote.
    rmSync(join(t.codex, 'AGENTS.md'));
    await t.shared.set('codex', true);
    writeFileSync(join(t.codex, 'AGENTS.md'), `mine\n\n${readFileSync(join(t.codex, 'AGENTS.md'), 'utf8')}`);
    await t.shared.set('codex', false);
    expect(readFileSync(join(t.codex, 'AGENTS.md'), 'utf8')).toBe('mine\n');
  });

  it("says Gemini CLI reads the file too only for the profile whose folder is ~/.gemini", () => {
    const t = setup();
    expect(t.shared.files('antigravity')[0]!.alsoReadBy).toBe('Gemini CLI');
    expect(t.shared.files('codex')[0]!.alsoReadBy).toBeNull();
  });

  it("counts Antigravity's 24 KB cut of a rule file, less the rest of its GEMINI.md, where the block goes last", async () => {
    const t = setup();
    writeFileSync(join(t.gemini, 'GEMINI.md'), `# Rules\n${'x'.repeat(20 * 1024)}\n`);
    await t.shared.set('antigravity', true);
    const limit = t.shared.limit(true)!;
    expect(limit.by).toBe('Antigravity');
    expect(limit.lines).toBeNull();
    expect(limit.bytes).toBeLessThan(4 * 1024);
    expect(limit.bytes).toBeGreaterThan(0);
  });
});
