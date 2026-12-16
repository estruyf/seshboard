import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * Encryption of the sync location (docs/device-sync.md, Encryption), with Node's own crypto only. Every primitive here
 * is in BoringSSL, which Electron's Node is built on: scrypt, AES-256-GCM and HMAC-SHA256.
 *
 * - A random 256-bit data key encrypts every item (AES-256-GCM, a random 96-bit nonce per write).
 * - The data key is kept in `keyfile.json`, wrapped twice: by a key scrypt derives from the passphrase, and by one it
 *   derives from the recovery key (shown once at setup). Change passphrase wraps the same key again.
 * - File names are a keyed hash of the item id (HMAC with a key derived from the data key): they look random, give
 *   nothing away, and are the same on every device, so two devices writing one item write one file.
 */

export const KEYFILE_FORMAT = 1;
/** The format of an encrypted blob (`{ v, nonce, data, tag }`). */
export const BLOB_FORMAT = 1;

/** scrypt's cost. The keyfile records it, so a later build can raise it and still open older keyfiles. */
export interface ScryptCost {
  N: number;
  r: number;
  p: number;
}
/** 2^17 × 8: about 128 MB and a fraction of a second, OWASP's recommendation for scrypt. */
export const DEFAULT_COST: ScryptCost = { N: 2 ** 17, r: 8, p: 1 };

interface Wrap {
  salt: string;
  nonce: string;
  data: string;
  tag: string;
}

export interface Keyfile {
  kind: 'seshboard-sync-keyfile';
  format: number;
  kdf: { name: 'scrypt' } & ScryptCost;
  /** When the passphrase was last set, so two devices changing it at once settle on the later one. */
  updatedAt: number;
  passphrase: Wrap;
  recovery: Wrap;
}

export interface EncryptedBlob {
  v: number;
  nonce: string;
  data: string;
  tag: string;
}

export class CryptoError extends Error {
  constructor(
    readonly reason: 'wrong-secret' | 'damaged' | 'newer',
    message: string,
  ) {
    super(message);
  }
}

const b64 = (buffer: Buffer) => buffer.toString('base64');
const unb64 = (text: string) => Buffer.from(text, 'base64');

function derive(secret: string, salt: Buffer, cost: ScryptCost): Buffer {
  // maxmem must cover 128 × N × r bytes, which the default (32 MB) doesn't at the default cost.
  return scryptSync(secret.normalize('NFKC'), salt, 32, { N: cost.N, r: cost.r, p: cost.p, maxmem: 2 * 128 * cost.N * cost.r + 1024 * 1024 });
}

const AAD_WRAP = Buffer.from('seshboard-sync:data-key');

function wrap(dataKey: Buffer, secret: string, cost: ScryptCost): Wrap {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', derive(secret, salt, cost), nonce);
  cipher.setAAD(AAD_WRAP);
  const data = Buffer.concat([cipher.update(dataKey), cipher.final()]);
  return { salt: b64(salt), nonce: b64(nonce), data: b64(data), tag: b64(cipher.getAuthTag()) };
}

function unwrap(w: Wrap, secret: string, cost: ScryptCost): Buffer {
  try {
    const decipher = createDecipheriv('aes-256-gcm', derive(secret, unb64(w.salt), cost), unb64(w.nonce));
    decipher.setAAD(AAD_WRAP);
    decipher.setAuthTag(unb64(w.tag));
    const key = Buffer.concat([decipher.update(unb64(w.data)), decipher.final()]);
    if (key.length !== 32) throw new Error('bad length');
    return key;
  } catch {
    throw new CryptoError('wrong-secret', 'That passphrase or recovery key doesn’t open this sync.');
  }
}

/** Crockford's base32 (no I, L, O, U): easy to read back and to type. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A recovery key: 160 random bits as 32 base32 characters in groups of four (`ABCD-EFGH-…`). */
export function newRecoveryKey(): string {
  const bytes = randomBytes(20);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out.match(/.{4}/g)!.join('-');
}

/** A recovery key as typed: case, spaces and dashes don't matter, and O, I and L read as 0, 1 and 1. */
export function normalizeRecoveryKey(text: string): string {
  const clean = text
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return clean.match(/.{1,4}/g)?.join('-') ?? '';
}

/** A new data key and its keyfile, wrapped by the passphrase and by a new recovery key (returned once, to show). */
export function createKeyfile(passphrase: string, cost: ScryptCost = DEFAULT_COST, now = Date.now()): { keyfile: Keyfile; dataKey: Buffer; recoveryKey: string } {
  const dataKey = randomBytes(32);
  const recoveryKey = newRecoveryKey();
  return {
    dataKey,
    recoveryKey,
    keyfile: { kind: 'seshboard-sync-keyfile', format: KEYFILE_FORMAT, kdf: { name: 'scrypt', ...cost }, updatedAt: now, passphrase: wrap(dataKey, passphrase, cost), recovery: wrap(dataKey, recoveryKey, cost) },
  };
}

/** Checks a keyfile read from the sync location; throws when it is newer than this build or not a keyfile. */
export function parseKeyfile(raw: unknown): Keyfile {
  const k = raw as Partial<Keyfile> | null;
  if (!k || k.kind !== 'seshboard-sync-keyfile' || typeof k.format !== 'number') throw new CryptoError('damaged', 'keyfile.json isn’t a Seshboard keyfile.');
  if (k.format > KEYFILE_FORMAT) throw new CryptoError('newer', 'This sync was set up by a newer Seshboard. Update Seshboard to open it.');
  const isWrap = (w: unknown): w is Wrap => !!w && typeof w === 'object' && ['salt', 'nonce', 'data', 'tag'].every((f) => typeof (w as Record<string, unknown>)[f] === 'string');
  const kdf = k.kdf;
  if (!kdf || kdf.name !== 'scrypt' || ![kdf.N, kdf.r, kdf.p].every((n) => Number.isInteger(n) && n > 0) || !isWrap(k.passphrase) || !isWrap(k.recovery)) {
    throw new CryptoError('damaged', 'keyfile.json is damaged.');
  }
  return { ...(k as Keyfile), updatedAt: typeof k.updatedAt === 'number' ? k.updatedAt : 0 };
}

/** The data key, from the passphrase or the recovery key. */
export function unlockKeyfile(keyfile: Keyfile, secret: { passphrase: string } | { recoveryKey: string }): Buffer {
  const cost = { N: keyfile.kdf.N, r: keyfile.kdf.r, p: keyfile.kdf.p };
  return 'passphrase' in secret ? unwrap(keyfile.passphrase, secret.passphrase, cost) : unwrap(keyfile.recovery, normalizeRecoveryKey(secret.recoveryKey), cost);
}

/** The keyfile with the same data key wrapped by a new recovery key (the old one stops working), and that key, to show once. */
export function changeRecoveryKey(keyfile: Keyfile, dataKey: Buffer, now = Date.now()): { keyfile: Keyfile; recoveryKey: string } {
  const cost = { N: keyfile.kdf.N, r: keyfile.kdf.r, p: keyfile.kdf.p };
  const recoveryKey = newRecoveryKey();
  return { recoveryKey, keyfile: { ...keyfile, updatedAt: now, recovery: wrap(dataKey, recoveryKey, cost) } };
}

/** The keyfile with the same data key wrapped by a new passphrase; the recovery key stays as it was. */
export function changePassphrase(keyfile: Keyfile, dataKey: Buffer, next: string, now = Date.now()): Keyfile {
  const cost = { N: keyfile.kdf.N, r: keyfile.kdf.r, p: keyfile.kdf.p };
  return { ...keyfile, updatedAt: now, passphrase: wrap(dataKey, next, cost) };
}

/** A key for one use, derived from the data key, so the file-name key and the item key are never the same bytes. */
const subkey = (dataKey: Buffer, use: string) => createHmac('sha256', dataKey).update(`seshboard-sync:${use}`).digest();

/** An item's file name when encrypted: a keyed hash of its id (32 hex characters). */
export function encryptedFileId(dataKey: Buffer, itemId: string): string {
  return createHmac('sha256', subkey(dataKey, 'file-names')).update(itemId).digest('hex').slice(0, 32);
}

/** `plaintext` sealed with the data key; `aad` (the file's id) is bound to it, so a file can't be passed off as another. */
export function encryptBlob(dataKey: Buffer, aad: string, plaintext: string): EncryptedBlob {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', subkey(dataKey, 'items'), nonce);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { v: BLOB_FORMAT, nonce: b64(nonce), data: b64(data), tag: b64(cipher.getAuthTag()) };
}

export function decryptBlob(dataKey: Buffer, aad: string, blob: unknown): string {
  const b = blob as Partial<EncryptedBlob> | null;
  if (!b || typeof b.v !== 'number' || typeof b.nonce !== 'string' || typeof b.data !== 'string' || typeof b.tag !== 'string') throw new CryptoError('damaged', 'Not an encrypted record.');
  if (b.v > BLOB_FORMAT) throw new CryptoError('newer', 'Written by a newer Seshboard.');
  try {
    const decipher = createDecipheriv('aes-256-gcm', subkey(dataKey, 'items'), unb64(b.nonce));
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(unb64(b.tag));
    return Buffer.concat([decipher.update(unb64(b.data)), decipher.final()]).toString('utf8');
  } catch {
    throw new CryptoError('damaged', 'This record doesn’t open with the sync’s key.');
  }
}

/** Whether two data keys are the same (a keyfile changed on another device still holds ours). */
export const sameKey = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
