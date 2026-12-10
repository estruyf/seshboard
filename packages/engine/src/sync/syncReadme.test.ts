import { describe, expect, it } from 'vitest';
import { plainFileName } from './itemFormat.ts';
import { README_VERSION, readmeUpdate, readmeVersion, syncReadme } from './syncReadme.ts';

const items = (ids: string[], deleted: string[] = []) => [...ids.map((id) => ({ id, deleted: false })), ...deleted.map((id) => ({ id, deleted: true }))];

/** A sync with a bit of everything, as two computers might list it. */
const FIXTURE_IDS = [
  'claude/personal/settings.json',
  'claude/personal/CLAUDE.md',
  'claude/personal/skills/review',
  'claude/personal/skills/deploy',
  'claude/personal/agents/helper.md',
  'claude/personal/plugins/marketplaces',
  'claude/work/settings.json',
  'copilot/copilot/mcp-config.json',
  'memory/personal/prefs.md',
  'project-memory/github.com%2Facme%2Fapp/branch-rule.md',
  'seshboard/preferences',
  'seshboard/themes',
  'seshboard/action/github.com%2Facme%2Fapp/build',
  'seshboard/bookmark/bm-1',
  'seshboard/bookmark/bm-2',
  'canvas/showcase',
];

describe('the sync README', () => {
  it('is the same text whatever order the items and computers come in', () => {
    const a = syncReadme({ items: items(FIXTURE_IDS), devices: ['MacBook', 'Desk PC', 'vesper'], encrypted: false });
    const b = syncReadme({ items: items([...FIXTURE_IDS].reverse()), devices: ['vesper', 'MacBook', 'Desk PC', 'MacBook'], encrypted: false });
    expect(b).toBe(a);
    // Code-unit order, never the computer's language: upper case before lower case.
    expect(a.indexOf('- Desk PC')).toBeLessThan(a.indexOf('- MacBook'));
    expect(a.indexOf('- MacBook')).toBeLessThan(a.indexOf('- vesper'));
    expect(a).not.toMatch(/\d{4}-\d{2}-\d{2}|last sync/i);
  });

  it('starts with the marker, links Seshboard, warns, and lists each kind with where it goes', () => {
    const text = syncReadme({ items: items(FIXTURE_IDS, ['claude/personal/skills/gone']), devices: ['MacBook'], encrypted: false });
    expect(text.split('\n')[0]).toBe(`<!-- seshboard:sync-readme v${README_VERSION} -->`);
    expect(text).toContain('[Seshboard](https://seshboard.app/)');
    expect(text).toContain('> [!WARNING]');
    expect(text).toContain('### Claude Code, profile `personal`');
    expect(text).toContain('### Claude Code, profile `work`');
    expect(text).toContain('### GitHub Copilot CLI, profile `copilot`');
    expect(text).toContain('| Skills (2): `deploy`, `review` | `items/claude-personal-skills-*.json` | `skills/<name>/` |');
    // One item: its own file.
    expect(text).toContain(`| settings.json | \`items/${plainFileName('claude/personal/settings.json')}.json\` | \`settings.json\` |`);
    expect(text).toContain('| Plugin marketplaces |');
    expect(text).toContain('### Personal memory');
    expect(text).toContain('| `github.com/acme/app` (1): `branch-rule.md` |');
    expect(text).toContain('| Bookmarks (2) | `items/seshboard-bookmark-*.json` | the browser’s bookmarks |');
    expect(text).toContain('### Your canvases');
    expect(text).toContain('## Stop syncing');
    expect(text).toContain('git revert <commit>');
    // A delete marker isn't something that syncs.
    expect(text).not.toContain('gone');
  });

  it('names nothing of an encrypted sync', () => {
    const text = syncReadme({ items: items(FIXTURE_IDS), devices: ['MacBook'], encrypted: true });
    expect(text).toContain('This sync is encrypted');
    expect(text).not.toContain('MacBook');
    expect(text).not.toContain('review');
    expect(text).not.toContain('acme');
  });

  it('keeps names from breaking the Markdown', () => {
    const text = syncReadme({ items: items(['claude/p/skills/a|b`c']), devices: ['<b>Mine</b> | *x*'], encrypted: false });
    expect(text).toContain('`a\\|b c`');
    expect(text).toContain('- \\<b\\>Mine\\</b\\> \\| \\*x\\*');
  });

  it('writes a missing README, updates its own only on a real change, and leaves the person’s own and a newer one', () => {
    const wanted = syncReadme({ items: items(FIXTURE_IDS), devices: ['MacBook'], encrypted: false });
    expect(readmeUpdate(null, wanted)).toEqual({ text: wanted, added: true });
    expect(readmeUpdate(wanted, wanted)).toBeNull();
    const older = wanted.replace('MacBook', 'Old name');
    expect(readmeUpdate(older, wanted)).toEqual({ text: wanted, added: false });
    expect(readmeUpdate('# My notes\n\nThis is my repo.\n', wanted)).toBeNull();
    expect(readmeUpdate(`<!-- seshboard:sync-readme v${README_VERSION + 1} -->\n# Newer\n`, wanted)).toBeNull();
    expect(readmeVersion('<!-- seshboard:sync-readme -->\n')).toBe(0);
    expect(readmeVersion('# Title\n<!-- seshboard:sync-readme v1 -->\n')).toBeNull();
  });
});
