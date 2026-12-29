import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { plainRepo } from '../../system/testing.ts';
import { agySettingsFile, agyUnsafeSetting, agyUnsafeSettingIn } from './agySettings.ts';

describe('agyUnsafeSetting', () => {
  it('finds nothing in safe settings', async () => {
    expect(await agyUnsafeSetting('{}')).toBeNull();
    expect(await agyUnsafeSetting('{"toolPermission":"request-review","permissions":{"allow":[],"deny":["command(rm *)"]}}')).toBeNull();
    expect(await agyUnsafeSetting('{"toolPermission":"strict"}')).toBeNull();
  });

  it('finds a mode that always proceeds', async () => {
    expect(await agyUnsafeSetting('{"toolPermission":"always-proceed"}')).toBe('Tool Permission is always-proceed');
  });

  it('finds an allow rule for a tool that can change something', async () => {
    expect(await agyUnsafeSetting('{"permissions":{"allow":["command(echo hi > proof.txt)"]}}')).toBe('the allow rule "command(echo hi > proof.txt)"');
    expect(await agyUnsafeSetting('{"permissions":{"allow":["edit(src/**)"]}}')).toBe('the allow rule "edit(src/**)"');
    expect(await agyUnsafeSetting('{"permissions":{"allow":["command"]}}')).toBe('the allow rule "command"');
  });

  it('finds a wildcard', async () => {
    expect(await agyUnsafeSetting('{"permissions":{"allow":["command(*)"]}}')).toBe('the allow rule "command(*)"');
    expect(await agyUnsafeSetting('{"permissions":{"allow":["*"]}}')).toBe('the allow rule "*"');
    expect(await agyUnsafeSetting('{"permissions":{"allow":["command(git *)"]}}')).toBe('the allow rule "command(git *)"');
  });

  it('lets an allow rule for a read tool only through', async () => {
    expect(await agyUnsafeSetting('{"permissions":{"allow":["read(src/**)","command(git status)"]}}')).toBeNull();
    // Not where the repository's own config makes git status run a program.
    const risky = plainRepo();
    execFileSync('git', ['config', 'core.fsmonitor', './watch'], { cwd: risky });
    expect(await agyUnsafeSetting('{"permissions":{"allow":["command(git status)"]}}', risky)).toBe('the allow rule "command(git status)"');
    expect(await agyUnsafeSetting('{"permissions":{"allow":["command(git status)"]}}', plainRepo())).toBeNull();
    // A fetch or a web page can carry the repository out in a URL.
    expect(await agyUnsafeSetting('{"permissions":{"allow":["fetch(*)"]}}')).toBe('the allow rule "fetch(*)"');
    expect(await agyUnsafeSetting('{"permissions":{"allow":["web"]}}')).toBe('the allow rule "web"');
  });

  it('gives up quietly on a file it cannot read or does not know', async () => {
    expect(await agyUnsafeSetting('{"toolPermission":')).toBeNull();
    expect(await agyUnsafeSetting('[1,2]')).toBeNull();
    expect(await agyUnsafeSetting('{"permissions":{"allow":"command(*)"}}')).toBeNull();
    expect(await agyUnsafeSetting('{"permissions":{"allow":[1,{"a":2}]}}')).toBeNull();
    expect(await agyUnsafeSetting(null)).toBeNull();
  });
});

describe('agyUnsafeSettingIn', () => {
  it("reads the profile's own settings file each time, and finds nothing when it is missing or broken", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-agy-settings-'));
    expect(await agyUnsafeSettingIn(dir)).toBeNull();
    mkdirSync(join(dir, 'antigravity-cli'));
    writeFileSync(agySettingsFile(dir), '{"toolPermission":"always-proceed"}');
    expect(await agyUnsafeSettingIn(dir)).toBe('Tool Permission is always-proceed');
    writeFileSync(agySettingsFile(dir), '{"toolPermission":"request-review"}');
    expect(await agyUnsafeSettingIn(dir)).toBeNull();
    writeFileSync(agySettingsFile(dir), 'not json');
    expect(await agyUnsafeSettingIn(dir)).toBeNull();
  });

  it('does not read a file that is not a regular file, or is too big', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-agy-settings-'));
    mkdirSync(join(dir, 'antigravity-cli'));
    const unsafe = '{"toolPermission":"always-proceed"}';
    writeFileSync(agySettingsFile(dir), `${unsafe}${' '.repeat(1_100_000)}`);
    expect(await agyUnsafeSettingIn(dir)).toBeNull();
    rmSync(agySettingsFile(dir));
    mkdirSync(agySettingsFile(dir));
    expect(await agyUnsafeSettingIn(dir)).toBeNull();
  });
});
