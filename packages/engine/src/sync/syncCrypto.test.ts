import { getCiphers, getHashes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { changePassphrase, createKeyfile, CryptoError, decryptBlob, DEFAULT_COST, encryptBlob, encryptedFileId, normalizeRecoveryKey, parseKeyfile, unlockKeyfile } from './syncCrypto.ts';
import { contentHash, isNewer, newVersion, parseItem, plainFileName, serializeItem } from './itemFormat.ts';

const CHEAP = { N: 2 ** 10, r: 8, p: 1 };

describe('sync encryption', () => {
  it('uses only what Node (and BoringSSL in Electron) has', () => {
    expect(getCiphers()).toContain('aes-256-gcm');
    expect(getHashes()).toContain('sha256');
  });

  it('opens the data key with the passphrase or the recovery key, and refuses anything else', () => {
    const { keyfile, dataKey, recoveryKey } = createKeyfile('correct horse battery', CHEAP);
    expect(recoveryKey).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
    expect(unlockKeyfile(keyfile, { passphrase: 'correct horse battery' }).equals(dataKey)).toBe(true);
    // Typed back in lower case without the dashes.
    expect(unlockKeyfile(keyfile, { recoveryKey: recoveryKey.toLowerCase().replace(/-/g, ' ') }).equals(dataKey)).toBe(true);
    expect(() => unlockKeyfile(keyfile, { passphrase: 'wrong' })).toThrow(CryptoError);
    expect(JSON.stringify(keyfile)).not.toContain(dataKey.toString('base64'));
  });

  it('works at the default cost (scrypt’s memory limit is raised for it)', () => {
    const { keyfile, dataKey } = createKeyfile('a passphrase', DEFAULT_COST);
    expect(keyfile.kdf).toMatchObject({ name: 'scrypt', N: 2 ** 17, r: 8, p: 1 });
    expect(unlockKeyfile(keyfile, { passphrase: 'a passphrase' }).equals(dataKey)).toBe(true);
  });

  it('changes the passphrase without changing the data key or the recovery key', () => {
    const { keyfile, dataKey, recoveryKey } = createKeyfile('first one', CHEAP);
    const next = changePassphrase(keyfile, dataKey, 'second one', 5);
    expect(next.updatedAt).toBe(5);
    expect(() => unlockKeyfile(next, { passphrase: 'first one' })).toThrow(CryptoError);
    expect(unlockKeyfile(next, { passphrase: 'second one' }).equals(dataKey)).toBe(true);
    expect(unlockKeyfile(next, { recoveryKey }).equals(dataKey)).toBe(true);
  });

  it('refuses a keyfile from a newer format instead of guessing', () => {
    const { keyfile } = createKeyfile('x'.repeat(8), CHEAP);
    expect(() => parseKeyfile({ ...keyfile, format: 99 })).toThrow(/newer Seshboard/);
    expect(() => parseKeyfile({ kind: 'other' })).toThrow(CryptoError);
  });

  it('binds a record to its file: the same bytes under another name don’t open', () => {
    const { dataKey } = createKeyfile('passphrase', CHEAP);
    const blob = encryptBlob(dataKey, 'item:abc', 'hello');
    expect(decryptBlob(dataKey, 'item:abc', blob)).toBe('hello');
    expect(() => decryptBlob(dataKey, 'item:def', blob)).toThrow(CryptoError);
    // A random nonce each time: the same text never gives the same bytes.
    expect(encryptBlob(dataKey, 'item:abc', 'hello').data).not.toBe(blob.data);
  });

  it('names encrypted files by a keyed hash: the same on every device, nothing to read in them', () => {
    const { dataKey } = createKeyfile('passphrase', CHEAP);
    const name = encryptedFileId(dataKey, 'claude/personal/settings.json');
    expect(name).toMatch(/^[0-9a-f]{32}$/);
    expect(encryptedFileId(dataKey, 'claude/personal/settings.json')).toBe(name);
    expect(encryptedFileId(createKeyfile('other', CHEAP).dataKey, 'claude/personal/settings.json')).not.toBe(name);
  });

  it('reads recovery keys typed with look-alike letters', () => {
    expect(normalizeRecoveryKey('abcd efgh ijkl mnop')).toBe('ABCD-EFGH-1JK1-MN0P');
  });
});

describe('the item format', () => {
  it('round-trips an item, and works its hash out again', () => {
    const item = newVersion({ id: 'claude/personal/CLAUDE.md', files: { 'CLAUDE.md': '# Me\n' }, updatedAt: 10, deviceId: 'a', label: 'CLAUDE.md' });
    const read = parseItem(JSON.parse(serializeItem(item)));
    expect(read).toEqual({ item });
    expect(item.hash).toBe(contentHash({ 'CLAUDE.md': '# Me\n' }));
  });

  it('reports a newer format, and a tombstone has no files', () => {
    expect(parseItem({ format: 99, id: 'claude/x/y' })).toEqual({ problem: 'newer' });
    const tomb = newVersion({ id: 'memory/personal/a.md', files: null, updatedAt: 1, deviceId: 'a', label: 'a.md' });
    expect(tomb).toMatchObject({ deleted: true, hash: null, files: null });
    expect(parseItem(JSON.parse(serializeItem(tomb)))).toEqual({ item: tomb });
  });

  it('decides a clash the same way everywhere: later change, then device id', () => {
    expect(isNewer({ updatedAt: 2, deviceId: 'a', version: 'x' }, { updatedAt: 1, deviceId: 'z', version: 'y' })).toBe(true);
    expect(isNewer({ updatedAt: 1, deviceId: 'b', version: 'x' }, { updatedAt: 1, deviceId: 'a', version: 'y' })).toBe(true);
  });

  it('gives ids that differ only in case different files (a Mac or Windows disk ignores case)', () => {
    expect(plainFileName('claude/p/skills/Review').toLowerCase()).not.toBe(plainFileName('claude/p/skills/review').toLowerCase());
    expect(plainFileName('claude/p/rules/a b.md')).toMatch(/^[a-z0-9._-]+$/);
  });
});
