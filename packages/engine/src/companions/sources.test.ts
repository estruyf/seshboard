import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findSkill, ghStatusOf, mcpStatus, readSkillFile, scanSkills, serverToolsOf, skillDeps, skillDirs, skillStatus, writeKey } from './sources.ts';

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

const skillAt = (dir: string, folder: string, name: string, extra = '') => {
  mkdirSync(join(dir, folder), { recursive: true });
  writeFileSync(join(dir, folder, 'SKILL.md'), `---\nname: "${name}"\ndescription: ${name} skill.\n---\n${extra}`);
};

describe('skills where Claude Code finds them', () => {
  it('finds the skills synced from claude.ai in each bucket, by their SKILL.md name, as anthropic-skills:<name>', () => {
    const config = temp();
    const bucket = join(config, 'skills', 'synced', 'dd98a3e6-1b10-42a6-892d-8e3ca6cc705e_49f671a3');
    const other = join(config, 'skills', 'synced', '4d388f4d-02b5-4024-9e1c-f1145b7a4c60');
    skillAt(bucket, 'productive-api-personal', 'productive-api-personal', 'Load first.');
    skillAt(bucket, 'docs', 'docs');
    skillAt(bucket, '.staging/half', 'half');
    writeFileSync(join(bucket, 'manifest.json'), JSON.stringify({ lastUpdated: 1, skills: [{ skillId: 'skill_014kxtsobbeARyTk3w9drjLx', name: 'productive-api-personal', source: 'plugin' }, { skillId: 'docs', name: 'docs' }] }));
    writeFileSync(join(bucket, '.last-complete-round'), 'x');
    // A bucket without a manifest: every folder with a SKILL.md.
    skillAt(other, 'pdf', 'pdf');
    skillAt(config, 'skills/own', 'own');
    const skills = scanSkills(skillDirs(config, []), '/home/me');
    expect(skills.map((s) => s.name).sort()).toEqual(['anthropic-skills:docs', 'anthropic-skills:pdf', 'anthropic-skills:productive-api-personal', 'own']);
    expect(findSkill(skills, 'productive-api-personal')?.name).toBe('anthropic-skills:productive-api-personal');
    expect(findSkill(skills, 'anthropic-skills:docs')?.dir).toBe(join(bucket, 'docs'));
  });

  it('names a plugin’s skills <plugin>:<name>, and a SKILL.md’s bare name finds one of its own plugin', () => {
    const config = temp();
    const install = join(config, 'plugins', 'cache', 'worklog');
    skillAt(join(install, 'skills'), 'worklog', 'worklog', 'Builds on timesheet.');
    skillAt(join(install, 'skills'), 'timesheet', 'timesheet');
    skillAt(join(config, 'skills'), 'docs', 'docs');
    mkdirSync(join(config, 'plugins'), { recursive: true });
    writeFileSync(join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'worklog@estruyf': [{ installPath: install }] } }));
    const skills = scanSkills(skillDirs(config, []), '/home/me');
    expect(skills.map((s) => s.name).sort()).toEqual(['docs', 'worklog:timesheet', 'worklog:worklog']);
    expect(skillDeps(skills.find((s) => s.name === 'worklog:worklog')!, skills)).toEqual(['worklog:timesheet']);
    // An old source saved as the bare name still finds its skill.
    expect(findSkill(skills, 'worklog')?.name).toBe('worklog:worklog');
  });

  it('follows a skills folder that is a symbolic link (kept in dotfiles), and a skill folder that is one', () => {
    const dotfiles = temp();
    const config = temp();
    skillAt(join(dotfiles, 'skills'), 'agents-sdk', 'agents-sdk');
    skillAt(join(dotfiles, 'skills', 'synced', 'b1'), 'morning', 'morning');
    skillAt(join(dotfiles, 'elsewhere'), 'linked', 'linked');
    symlinkSync(join(dotfiles, 'elsewhere', 'linked'), join(dotfiles, 'skills', 'linked'), 'dir');
    symlinkSync(join(dotfiles, 'skills'), join(config, 'skills'), 'dir');
    const names = scanSkills(skillDirs(config, []), '/home/me').map((s) => s.name).sort();
    expect(names).toEqual(['agents-sdk', 'anthropic-skills:morning', 'linked']);
  });

  it('finds no skill for a bare name two groups share', () => {
    expect(findSkill([{ name: 'a:docs' }, { name: 'b:docs' }], 'docs')).toBeNull();
    expect(findSkill([{ name: 'a:docs' }], 'nope')).toBeNull();
  });

  it('says Not found for a skill that is not installed here', () => {
    expect(skillStatus(null, () => true, 5)).toMatchObject({ state: 'failed', word: 'Not found' });
  });
});
