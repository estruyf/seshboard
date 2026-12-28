import { randomUUID } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { COMPUTER_COLORS, COMPUTER_NOTIFY, COMPUTER_STARTED_MAX, fromBase64Url, toBase64Url, type ComputerColor, type ComputerNotify, ProjectIcon, type RemoteProjectIcon } from '@seshboard/protocol';

/** The most project icons kept of one computer, and the most characters of them together: every window reads them all. */
export const COMPUTER_ICONS_MAX = 500;
export const COMPUTER_ICONS_CHARS = 10_000_000;

/** Another computer this app paired with, as a phone pairs with it. */
export interface PairedComputer {
  id: string;
  /** What it calls itself, from its last `hello` (its address's host until the first one). */
  name: string;
  enginePublicKey: Uint8Array;
  /** Its Remote's `https://` address. */
  address: string;
  /** The id that computer gave this one when it allowed it. */
  deviceId: string;
  pairedAt: number;
  /** The name you gave it here; null for its own. */
  label: string | null;
  /** The colour you gave it here (`violet` until you pick one). */
  color: ComputerColor;
  /** Which of its notifications show here (`all` until you pick another). */
  notify: ComputerNotify;
  /** You allowed its sessions' dev servers to open on this computer. */
  opensServers: boolean;
}

/** The name a computer shows here: the one you gave it, else its own. */
export const shownName = (computer: Pick<PairedComputer, 'name' | 'label'>): string => computer.label ?? computer.name;

interface Row {
  id: string;
  name: string;
  engine_key: string;
  address: string;
  device_id: string;
  paired_at: number;
  label: string | null;
  color: string | null;
  notify: string | null;
  opens_servers: number;
}

/**
 * The computers this app paired with, in `remote_computers`: their public keys and addresses only. This app's own
 * device key is in the system's keychain, so a copy of the database connects to nothing.
 */
export class ComputerStore {
  private readonly statements: Record<'list' | 'byKey' | 'insert' | 'replace' | 'address' | 'name' | 'label' | 'color' | 'notify' | 'opensServers' | 'remove' | 'mine' | 'hasMine' | 'addMine' | 'trimMine' | 'removeMine' | 'dropMine' | 'icons' | 'iconHashes' | 'iconTotals' | 'setIcon' | 'dropIcon' | 'dropIcons', StatementSync>;

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {
    this.statements = {
      list: db.prepare('SELECT * FROM remote_computers ORDER BY paired_at'),
      byKey: db.prepare('SELECT * FROM remote_computers WHERE engine_key = ?'),
      insert: db.prepare('INSERT INTO remote_computers (id, name, engine_key, address, device_id, paired_at) VALUES (?, ?, ?, ?, ?, ?)'),
      replace: db.prepare('UPDATE remote_computers SET name = ?, address = ?, device_id = ?, paired_at = ? WHERE id = ?'),
      address: db.prepare('UPDATE remote_computers SET address = ? WHERE id = ?'),
      name: db.prepare('UPDATE remote_computers SET name = ? WHERE id = ?'),
      label: db.prepare('UPDATE remote_computers SET label = ? WHERE id = ?'),
      color: db.prepare('UPDATE remote_computers SET color = ? WHERE id = ?'),
      notify: db.prepare('UPDATE remote_computers SET notify = ? WHERE id = ?'),
      opensServers: db.prepare('UPDATE remote_computers SET opens_servers = ? WHERE id = ?'),
      remove: db.prepare('DELETE FROM remote_computers WHERE id = ?'),
      hasMine: db.prepare('SELECT 1 FROM remote_started_sessions WHERE computer_id = ? AND session_id = ?'),
      mine: db.prepare('SELECT session_id FROM remote_started_sessions WHERE computer_id = ? ORDER BY started_at, rowid'),
      addMine: db.prepare('INSERT OR REPLACE INTO remote_started_sessions (computer_id, session_id, started_at) VALUES (?, ?, ?)'),
      // Only the newest: older sessions are long done, and their news with them.
      trimMine: db.prepare(
        'DELETE FROM remote_started_sessions WHERE computer_id = ? AND rowid NOT IN (SELECT rowid FROM remote_started_sessions WHERE computer_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?)',
      ),
      removeMine: db.prepare('DELETE FROM remote_started_sessions WHERE computer_id = ?'),
      dropMine: db.prepare('DELETE FROM remote_started_sessions WHERE computer_id = ? AND session_id = ?'),
      icons: db.prepare('SELECT computer_id, project_id, icon_json FROM remote_project_icons'),
      iconHashes: db.prepare('SELECT project_id, hash FROM remote_project_icons WHERE computer_id = ?'),
      iconTotals: db.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(icon_json)), 0) AS chars FROM remote_project_icons WHERE computer_id = ?'),
      setIcon: db.prepare('INSERT INTO remote_project_icons (computer_id, project_id, hash, icon_json) VALUES (?, ?, ?, ?)'),
      dropIcon: db.prepare('DELETE FROM remote_project_icons WHERE computer_id = ? AND project_id = ? RETURNING LENGTH(icon_json) AS chars'),
      dropIcons: db.prepare('DELETE FROM remote_project_icons WHERE computer_id = ?'),
    };
  }

  list(): PairedComputer[] {
    return (this.statements.list.all() as unknown as Row[]).flatMap((row) => toComputer(row) ?? []);
  }

  /** The computer with this key, paired before. */
  find(enginePublicKey: Uint8Array): PairedComputer | null {
    const row = this.statements.byKey.get(toBase64Url(enginePublicKey)) as unknown as Row | undefined;
    return row ? toComputer(row) : null;
  }

  /** Stores a computer after it allowed this one. Pairing again with one already here keeps its id and what you set for it here. */
  add(computer: Omit<PairedComputer, 'id' | 'pairedAt' | 'label' | 'color' | 'notify' | 'opensServers'>): PairedComputer {
    const at = this.now();
    const existing = this.find(computer.enginePublicKey);
    if (existing) {
      this.statements.replace.run(computer.name, computer.address, computer.deviceId, at, existing.id);
      return { ...computer, id: existing.id, pairedAt: at, label: existing.label, color: existing.color, notify: existing.notify, opensServers: existing.opensServers };
    }
    const id = randomUUID();
    this.statements.insert.run(id, computer.name, toBase64Url(computer.enginePublicKey), computer.address, computer.deviceId, at);
    return { ...computer, id, pairedAt: at, label: null, color: 'violet', notify: 'all', opensServers: false };
  }

  setAddress(id: string, address: string): void {
    this.statements.address.run(address, id);
  }

  setName(id: string, name: string): void {
    this.statements.name.run(name, id);
  }

  /** The name you give it here; empty (or its own name) goes back to its own. */
  setLabel(id: string, label: string): void {
    this.statements.label.run(label.trim() || null, id);
  }

  setColor(id: string, color: ComputerColor): void {
    this.statements.color.run(color === 'violet' ? null : color, id);
  }

  setNotify(id: string, notify: ComputerNotify): void {
    this.statements.notify.run(notify === 'all' ? null : notify, id);
  }

  setOpensServers(id: string, allowed: boolean): void {
    this.statements.opensServers.run(allowed ? 1 : 0, id);
  }

  /**
   * The sessions that are mine on that computer (`isMine`), the least recent first. `remote_started_sessions` keeps
   * the ones this computer started there and, since "mine" took in more, the ones it acted on from here.
   */
  mineOn(id: string): string[] {
    return (this.statements.mine.all(id) as unknown as Array<{ session_id: string }>).map((row) => row.session_id);
  }

  /**
   * Remembers a session as mine there, or as mine again just now, keeping the most recent `COMPUTER_STARTED_MAX`.
   * Whether it is new, so the windows only hear of a change.
   */
  addMine(id: string, sessionId: string): boolean {
    const known = this.statements.hasMine.get(id, sessionId) !== undefined;
    this.statements.addMine.run(id, sessionId, this.now());
    this.statements.trimMine.run(id, id, COMPUTER_STARTED_MAX);
    return !known;
  }

  /** No longer mine there (Remove from my sessions). Whether it was, so the windows only hear of a change. */
  dropMine(id: string, sessionId: string): boolean {
    return Number(this.statements.dropMine.run(id, sessionId).changes) > 0;
  }

  /** The icons of the projects on every paired computer, as last sent. */
  icons(): Array<{ computerId: string; projectId: string; icon: ProjectIcon }> {
    return (this.statements.icons.all() as unknown as Array<{ computer_id: string; project_id: string; icon_json: string }>).flatMap((row) => {
      const icon = toIcon(row.icon_json);
      return icon ? [{ computerId: row.computer_id, projectId: row.project_id, icon }] : [];
    });
  }

  /** The hash of each icon kept of that computer, by project. */
  iconHashes(id: string): Record<string, string> {
    return Object.fromEntries((this.statements.iconHashes.all(id) as unknown as Array<{ project_id: string; hash: string }>).map((row) => [row.project_id, row.hash]));
  }

  /** Keeps these icons of a computer (null: it has none any more), up to the most of one. `left`: the ones there was no room for. */
  setIcons(id: string, icons: readonly RemoteProjectIcon[]): { changed: boolean; left: RemoteProjectIcon[] } {
    const left: RemoteProjectIcon[] = [];
    let changed = false;
    this.db.exec('BEGIN');
    try {
      const totals = this.statements.iconTotals.get(id) as unknown as { count: number; chars: number };
      for (const entry of icons) {
        const dropped = this.statements.dropIcon.get(id, entry.id) as unknown as { chars: number } | undefined;
        if (dropped) {
          changed = true;
          totals.count--;
          totals.chars -= dropped.chars;
        }
        if (!entry.icon) continue;
        const json = JSON.stringify(entry.icon);
        if (totals.count >= COMPUTER_ICONS_MAX || totals.chars + json.length > COMPUTER_ICONS_CHARS) {
          left.push(entry);
          continue;
        }
        this.statements.setIcon.run(id, entry.id, entry.hash, json);
        changed = true;
        totals.count++;
        totals.chars += json.length;
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return { changed, left };
  }

  remove(id: string): boolean {
    this.statements.removeMine.run(id);
    this.statements.dropIcons.run(id);
    return Number(this.statements.remove.run(id).changes) > 0;
  }
}

function toComputer(row: Row): PairedComputer | null {
  const enginePublicKey = fromBase64Url(row.engine_key);
  if (!enginePublicKey) return null;
  return { id: row.id, name: row.name, enginePublicKey, address: row.address, deviceId: row.device_id, pairedAt: row.paired_at, label: row.label || null, color: toColor(row.color), notify: toNotify(row.notify), opensServers: row.opens_servers === 1 };
}

// An icon a newer version kept, which this one doesn't know, isn't shown.
function toIcon(json: string): ProjectIcon | null {
  try {
    return ProjectIcon.safeParse(JSON.parse(json)).data ?? null;
  } catch {
    return null;
  }
}

// A colour a newer version saved, which this one doesn't know, shows as the default.
const toColor = (value: string | null): ComputerColor => (COMPUTER_COLORS as readonly string[]).includes(value ?? '') ? (value as ComputerColor) : 'violet';

// So does a notifications choice it doesn't know: all of them.
const toNotify = (value: string | null): ComputerNotify => (COMPUTER_NOTIFY as readonly string[]).includes(value ?? '') ? (value as ComputerNotify) : 'all';
