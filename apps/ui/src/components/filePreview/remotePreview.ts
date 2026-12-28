import { createContext } from 'react';

/** A session on a paired computer whose files open here, through that computer (`files.read`, `files.image`). */
export interface RemoteFileSession {
  computerId: string;
  sessionId: string;
}

/**
 * Set around the conversation of a session on a computer that reads its session's files (`REMOTE_FEATURE_FILES`), and
 * around a preview of one of its files: paths in it open that computer's file in the preview. Null elsewhere.
 */
export const RemoteFileContext = createContext<RemoteFileSession | null>(null);

/** Errors of a computer that can't be reached now, not of the file. */
const AWAY = new Set<unknown>(['UNAVAILABLE', 'DISCONNECTED', 'TIMEOUT']);
export const awayCode = (code: unknown): boolean => AWAY.has(code);

/** What shows after a read that failed: a file of another computer that was read stays while that computer is away. */
export const afterFailedRead = <T extends { path: string; state: string }>(shown: T, failed: T & { code: string | null }, remote: boolean): T =>
  remote && shown.state === 'ready' && shown.path === failed.path && awayCode(failed.code) ? shown : failed;
