import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ghStatusOf, mcpStatus, readSkillFile, scanSkills, serverToolsOf, skillDeps, skillStatus, writeKey } from './sources.ts';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'sb-sources-'));
  dirs.push(d);
  return d;
};

const API = `---\nname: productive-api\ndescription: Base skill for Productive.io. Load first.\n---\n\nReads its key from ~/Claude/productive/productive.json:\n\n\`\`\`json\n{ "api_token": "…", "org": 1 }\n\`\`\`\n`;
const BACKLOG = '---\nname: productive-backlog\ndescription: The backlog. Builds on productive-api.\n---\nUse /productive-api for the key.';

describe('skills', () => {
  it('reads a SKILL.md: name, description, key file and field', () => {
    const skill = readSkillFile(API, 'x', '/home/me');
    expect(skill).toMatchObject({ name: 'productive-api', description: 'Base skill for Productive.io. Load first.', keyPath: join('/home/me', 'Claude', 'productive', 'productive.json'), keyField: 'api_token', keychain: null });
    expect(readSkillFile('security find-generic-password -a me -s productive-key -w', 'k', '/h').keychain).toBe('productive-key');
  });
  it('scans a folder of skills, and finds what one builds on', () => {
    const dir = temp();
    for (const [name, text] of [['productive-api', API], ['productive-backlog', BACKLOG]] as const) {
      mkdirSync(join(dir, name));
      writeFileSync(join(dir, name, 'SKILL.md'), text);
    }
    writeFileSync(join(dir, 'productive-api', 'README.md'), '# Where to find the key');
    const skills = scanSkills([dir, join(dir, 'missing')], '/home/me');
    expect(skills.map((s) => s.name).sort()).toEqual(['productive-api', 'productive-backlog']);
    expect(skills.find((s) => s.name === 'productive-api')!.readme).toBe(join(dir, 'productive-api', 'README.md'));
    expect(skillDeps(skills.find((s) => s.name === 'productive-backlog')!, skills)).toEqual(['productive-api']);
    expect(skillDeps(skills.find((s) => s.name === 'productive-api')!, skills)).toEqual([]);
  });
  it('tests a skill by its key file', () => {
    expect(skillStatus({ keyPath: '/k.json' }, () => false, 5)).toMatchObject({ state: 'key-missing', word: 'Key missing' });
    expect(skillStatus({ keyPath: '/k.json' }, () => true, 5)).toMatchObject({ state: 'ok', detail: 'key found' });
    expect(skillStatus({ keyPath: null }, () => false, 5).state).toBe('ok');
    expect(skillStatus(null, () => true, 5).state).toBe('failed');
  });
});

describe('MCP servers and GitHub', () => {
  it('reads a connector’s state and groups its tools', () => {
    expect(mcpStatus({ status: 'needs-auth', error: null }, 1)).toMatchObject({ state: 'signed-out', word: 'Signed out' });
    expect(mcpStatus({ status: 'connected', error: null }, 1).state).toBe('ok');
    expect(mcpStatus(null, 1).state).toBe('failed');
    expect(serverToolsOf([{ name: 'list', readOnly: true }, { name: 'send' }]).map((t) => t.group)).toEqual(['read', 'act']);
  });
  it('reads gh auth status', () => {
    expect(ghStatusOf({ code: 0, stdout: '', stderr: 'github.com\n  ✓ Logged in to github.com account estruyf (keyring)' }, 1)).toMatchObject({ state: 'ok', detail: 'connected as estruyf' });
    expect(ghStatusOf({ code: 1, stdout: '', stderr: 'You are not logged in' }, 1).state).toBe('signed-out');
  });
});

describe('writeKey', () => {
  it('writes the key into the skill’s JSON file at its field, keeps the rest, and only you can read it', () => {
    const dir = temp();
    const file = join(dir, 'productive', 'productive.json');
    writeKey(file, 'api_token', 'first');
    mkdirSync(join(dir, 'x'), { recursive: true });
    writeFileSync(file, JSON.stringify({ api_token: 'old', org: 7 }));
    writeKey(file, 'api_token', 'secret-key');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ api_token: 'secret-key', org: 7 });
    // Windows has no file modes (the file sits in the user's own folder).
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
  });
  it('writes an env line, replacing the old one', () => {
    const file = join(temp(), '.env');
    writeFileSync(file, 'OTHER=1\nAPI_KEY=old\n');
    writeKey(file, 'API_KEY', 'new');
    expect(readFileSync(file, 'utf8')).toBe('OTHER=1\nAPI_KEY=new\n');
  });
});
