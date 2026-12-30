import { randomUUID } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { toBase64Url, type ComputerAccess } from '@seshboard/protocol';

/**
 * What a paired device is, for its icon in Settings › Remote: a phone's browser, a computer's browser, or Seshboard
 * on another computer (`REMOTE_DESKTOP_ORIGIN`). Told from the socket's origin and user agent when it paired. It never
 * lets a device in, but only a `computer` gets what is for Seshboard on another computer: the updater (`app.update.*`),
 * agents, passing on approvals, session links, pair back and Full access (#551).
 */
export type DeviceKind = 'phone' | 'browser' | 'computer';

/** A phone (or another computer) that was paired, as Settings › Remote lists it. */
export interface RemoteDevice {
  id: string;
  name: string;
  kind: DeviceKind;
  createdAt: number;
  lastSeenAt: number | null;
  /** The engine's address it last connected through; null before its first connection. */
  lastAddress: string | null;
  /** When it last saw the page an agent has open here (#551); null: never. */
  pageSeenAt: number | null;
  /** It is one companion's app on a phone, which gets that companion's chat and nothing else (`appAccess.ts`). Null: any other device. */
  app: DeviceApp | null;
}

export interface DeviceApp {
  companionId: string;
  /** What you called the app: its name on the phone and on its notifications. */
  name: string;
}

/** Any device ever paired with a key, revoked or not, for the log's line about a refused key. */
export interface DeviceRecord {
  name: string;
  kind: DeviceKind;
  createdAt: number;
  revokedAt: number | null;
}

/** A device that hasn't been connected for this long is refused, as if revoked, and leaves the list. */
export const DEVICE_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;
/** How far a connected device's last-seen time may fall behind before a read writes it again. */
const REFRESH_MS = 60 * 60 * 1000;

interface Row {
  id: string;
  name: string;
  kind: string;
  last_address: string | null;
  public_key: string;
  created_at: number;
  last_seen_at: number | null;
  page_seen_at: number | null;
  app_companion: string | null;
  app_name: string | null;
  revoked_at: number | null;
}

/**
 * The paired phones, in `remote_devices`. Only their public keys are kept; a revoked device keeps its row (so its
 * key is refused, and can't be paired again by accident under its old id) but leaves the list.
 */
export class DeviceStore {
  private readonly statements: Record<'list' | 'byKey' | 'insert' | 'touch' | 'rename' | 'access' | 'setAccess' | 'browser' | 'setBrowser' | 'sawPage' | 'revoke' | 'retireKey' | 'appName', StatementSync>;
  /** Whether a device is connected now: it is in use, however long ago it connected. The server sets it. */
  connected: (id: string) => boolean = () => false;

  constructor(
    db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {
    this.statements = {
      list: db.prepare('SELECT * FROM remote_devices WHERE revoked_at IS NULL ORDER BY created_at'),
      byKey: db.prepare('SELECT * FROM remote_devices WHERE public_key = ?'),
      insert: db.prepare('INSERT INTO remote_devices (id, name, kind, public_key, created_at, last_seen_at, app_companion, app_name, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)'),
      touch: db.prepare('UPDATE remote_devices SET last_seen_at = ?, last_address = COALESCE(?, last_address) WHERE id = ? AND revoked_at IS NULL'),
      rename: db.prepare('UPDATE remote_devices SET name = ? WHERE id = ? AND revoked_at IS NULL'),
      access: db.prepare('SELECT access FROM remote_devices WHERE id = ? AND kind = ? AND revoked_at IS NULL'),
      setAccess: db.prepare("UPDATE remote_devices SET access = ?1, browser = CASE WHEN ?1 = 'full' THEN browser ELSE 0 END WHERE id = ?2 AND kind = 'computer' AND revoked_at IS NULL"),
      browser: db.prepare("SELECT 1 FROM remote_devices WHERE id = ? AND browser = 1 AND access = 'full' AND kind = 'computer' AND revoked_at IS NULL"),
      setBrowser: db.prepare("UPDATE remote_devices SET browser = ? WHERE id = ? AND access = 'full' AND kind = 'computer' AND revoked_at IS NULL"),
      sawPage: db.prepare('UPDATE remote_devices SET page_seen_at = ? WHERE id = ? AND revoked_at IS NULL'),
      revoke: db.prepare('UPDATE remote_devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL'),
      appName: db.prepare('UPDATE remote_devices SET app_name = ? WHERE id = ?'),
      retireKey: db.prepare("UPDATE remote_devices SET public_key = public_key || ':revoked:' || id WHERE id = ?"),
    };
  }

  /** Paired devices that can still connect, oldest first. Expired ones are revoked on the way. */
  list(): RemoteDevice[] {
    return (this.statements.list.all() as unknown as Row[]).filter((row) => !this.expire(row)).map(toDevice);
  }

  /**
   * Stores a device after Allow on the Mac. A key that was revoked before can be paired again, as a new device. `app`: the
   * companion's app it was let in as. A key that is paired as anything else is a new device too, so what it may do always
   * follows what you allowed last (the server ends the earlier one first).
   */
  add(name: string, publicKey: Uint8Array, kind: DeviceKind = 'phone', app: DeviceApp | null = null): RemoteDevice {
    const key = toBase64Url(publicKey);
    const existing = this.statements.byKey.get(key) as unknown as Row | undefined;
    const at = this.now();
    // Allowed again for a key it already has: the same row. Its access goes back to Sessions in `RemoteHub` (`onPaired`).
    if (existing && existing.revoked_at === null && !this.expire(existing) && existing.app_companion === (app?.companionId ?? null)) {
      if (app) this.statements.appName.run(app.name, existing.id);
      return { ...toDevice(existing), app };
    }
    if (existing) {
      // The UNIQUE key: a revoked row gives its key up to the new pairing.
      this.statements.revoke.run(at, existing.id);
      this.statements.retireKey.run(existing.id);
    }
    const id = randomUUID();
    this.statements.insert.run(id, name, kind, key, at, at, app?.companionId ?? null, app?.name ?? null);
    return { id, name, kind, createdAt: at, lastSeenAt: at, lastAddress: null, pageSeenAt: null, app };
  }

  /** The device with this key, when it may connect (paired, not revoked, not expired). */
  find(publicKey: Uint8Array): RemoteDevice | null {
    const row = this.statements.byKey.get(toBase64Url(publicKey)) as unknown as Row | undefined;
    if (!row || row.revoked_at !== null || this.expire(row)) return null;
    return toDevice(row);
  }

  /** The device a key belonged to, also when revoked (`find` is what lets it in). */
  lookup(publicKey: Uint8Array): DeviceRecord | null {
    const row = this.statements.byKey.get(toBase64Url(publicKey)) as unknown as Row | undefined;
    return row ? { name: row.name, kind: toDevice(row).kind, createdAt: row.created_at, revokedAt: row.revoked_at } : null;
  }

  /** It connected or disconnected now, through `address` (the engine's public address then; null keeps the one it had). */
  touch(id: string, address: string | null = null): void {
    this.statements.touch.run(this.now(), address, id);
  }

  /** True when the device is paired and now has this name. */
  rename(id: string, name: string): boolean {
    return Number(this.statements.rename.run(name, id).changes) > 0;
  }

  /**
   * What a device may do here (#551), read each time: a connection outlives a change, so it is not on `RemoteDevice`.
   * Anything but a paired computer someone gave Full access is `sessions`.
   */
  access(id: string): ComputerAccess {
    const row = this.statements.access.get(id, 'computer') as { access: string } | undefined;
    return row?.access === 'full' ? 'full' : 'sessions';
  }

  /** True when the device is a paired computer and now has this access. Without Full access it no longer sees the agents' pages either. */
  setAccess(id: string, access: ComputerAccess): boolean {
    return Number(this.statements.setAccess.run(access, id).changes) > 0;
  }

  /** Whether a device sees the pages agents open here (#551), read each time as `access`: only a computer with Full access. */
  browser(id: string): boolean {
    return this.statements.browser.get(id) !== undefined;
  }

  /** True when the device is a paired computer with Full access and now has this. */
  setBrowser(id: string, on: boolean): boolean {
    return Number(this.statements.setBrowser.run(on ? 1 : 0, id).changes) > 0;
  }

  /** It sees a page an agent has open here, now. */
  sawPage(id: string): void {
    this.statements.sawPage.run(this.now(), id);
  }

  /** True when the device was paired and is now revoked. */
  revoke(id: string): boolean {
    return Number(this.statements.revoke.run(this.now(), id).changes) > 0;
  }

  private expire(row: Row): boolean {
    if (row.revoked_at !== null) return false;
    const age = this.now() - (row.last_seen_at ?? row.created_at);
    if (this.connected(row.id)) {
      // Written now and then, not only when it disconnects: a crash must not leave the time it connected.
      if (age >= REFRESH_MS) this.touch(row.id);
      return false;
    }
    if (age < DEVICE_EXPIRY_MS) return false;
    this.statements.revoke.run(this.now(), row.id);
    return true;
  }
}

const toDevice = (row: Row): RemoteDevice => ({ id: row.id, name: row.name, kind: row.kind === 'computer' || row.kind === 'browser' ? row.kind : 'phone', createdAt: row.created_at, lastSeenAt: row.last_seen_at, lastAddress: row.last_address ?? null, pageSeenAt: row.page_seen_at, app: row.app_companion === null ? null : { companionId: row.app_companion, name: row.app_name ?? '' } });
