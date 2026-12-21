import { spawn } from 'node:child_process';
import { GIT_SETTINGS, gitProgram } from './gitChanges.ts';

const GIT_TIMEOUT_MS = 5_000;

/** Runs git for a NUL-separated list, with `input` on its stdin. Null when it can't run, fails or takes too long. */
export function gitList(cwd: string, args: string[], options: { input?: string[]; okCodes?: number[] } = {}): Promise<string[] | null> {
  const file = gitProgram();
  if (!file) return Promise.resolve(null);
  return new Promise((resolve) => {
    const child = spawn(file, [...GIT_SETTINGS, ...args], { cwd, timeout: GIT_TIMEOUT_MS, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code !== null && (options.okCodes ?? [0]).includes(code) ? Buffer.concat(chunks).toString('utf8').split('\0').filter(Boolean) : null));
    // git may be gone before it read everything: its exit code says so.
    child.stdin.on('error', () => undefined);
    child.stdin.end((options.input ?? []).join('\0'));
  });
}
