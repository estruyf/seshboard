import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { plainRepo } from '../../system/testing.ts';
import { agySettingsFile, agyUnsafeSetting, agyUnsafeSettingIn } from './agySettings.ts';

describe('agyUnsafeSetting', () => {
  it('finds nothing in safe settings', () => {
    expect(agyUnsafeSetting('{}')).toBeNull();
    expect(agyUnsafeSetting('{"toolPermission":"request-review","permissions":{"allow":[],"deny":["command(rm *)"]}}')).toBeNull();
    expect(agyUnsafeSetting('{"toolPermission":"strict"}')).toBeNull();
  });

  it('finds a mode that always proceeds', () => {
    expect(agyUnsafeSetting('{"toolPermission":"always-proceed"}')).toBe('Tool Permission is always-proceed');
  });

  it('finds an allow rule for a tool that can change something', () => {
    expect(agyUnsafeSetting('{"permissions":{"allow":["command(echo hi > proof.txt)"]}}')).toBe('the allow rule "command(echo hi > proof.txt)"');
    expect(agyUnsafeSetting('{"permissions":{"allow":["edit(src/**)"]}}')).toBe('the allow rule "edit(src/**)"');
    expect(agyUnsafeSetting('{"permissions":{"allow":["command"]}}')).toBe('the allow rule "command"');
  });

  it('finds a wildcard', () => {
    expect(agyUnsafeSetting('{"permissions":{"allow":["command(*)"]}}')).toBe('the allow rule "command(*)"');
    expect(agyUnsafeSetting('{"permissions":{"allow":["*"]}}')).toBe('the allow rule "*"');
    expect(agyUnsafeSetting('{"permissions":{"allow":["command(git *)"]}}')).toBe('the allow rule "command(git *)"');
  });

  it('lets an allow rule for a read tool only through', () => {
    expect(agyUnsafeSetting('{"permissions":{"allow":["read(src/**)","command(git status)"]}}')).toBeNull();
    // Not where the repository's own config makes git status run a program.
    const risky = plainRepo();
    execFileSync('git', ['config', 'core.fsmonitor', './watch'], { cwd: risky });
    expect(agyUnsafeSetting('{"permissions":{"allow":["command(git status)"]}}', risky)).toBe('the allow rule "command(git status)"');
    expect(agyUnsafeSetting('{"permissions":{"allow":["command(git status)"]}}', plainRepo())).toBeNull();
    // A fetch or a web page can carry the repository out in a URL.
    expect(agyUnsafeSetting('{"permissions":{"allow":["fetch(*)"]}}')).toBe('the allow rule "fetch(*)"');
    expect(agyUnsafeSetting('{"permissions":{"allow":["web"]}}')).toBe('the allow rule "web"');
  });

  it('gives up quietly on a file it cannot read or does not know', () => {
    expect(agyUnsafeSetting('{"toolPermission":')).toBeNull();
    expect(agyUnsafeSetting('[1,2]')).toBeNull();
    expect(agyUnsafeSetting('{"permissions":{"allow":"command(*)"}}')).toBeNull();
    expect(agyUnsafeSetting('{"permissions":{"allow":[1,{"a":2}]}}')).toBeNull();
    expect(agyUnsafeSetting(null)).toBeNull();
  });
});

describe('agyUnsafeSettingIn', () => {
  it("reads the profile's own settings file each time, and finds nothing when it is missing or broken", () => {
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-agy-settings-'));
    expect(agyUnsafeSettingIn(dir)).toBeNull();
    mkdirSync(join(dir, 'antigravity-cli'));
    writeFileSync(agySettingsFile(dir), '{"toolPermission":"always-proceed"}');
    expect(agyUnsafeSettingIn(dir)).toBe('Tool Permission is always-proceed');
    writeFileSync(agySettingsFile(dir), '{"toolPermission":"request-review"}');
    expect(agyUnsafeSettingIn(dir)).toBeNull();
    writeFileSync(agySettingsFile(dir), 'not json');
    expect(agyUnsafeSettingIn(dir)).toBeNull();
  });

  it('does not read a file that is not a regular file, or is too big', () => {
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-agy-settings-'));
    mkdirSync(join(dir, 'antigravity-cli'));
    const unsafe = '{"toolPermission":"always-proceed"}';
    writeFileSync(agySettingsFile(dir), `${unsafe}${' '.repeat(1_100_000)}`);
    expect(agyUnsafeSettingIn(dir)).toBeNull();
    rmSync(agySettingsFile(dir));
    mkdirSync(agySettingsFile(dir));
    expect(agyUnsafeSettingIn(dir)).toBeNull();
  });
});
