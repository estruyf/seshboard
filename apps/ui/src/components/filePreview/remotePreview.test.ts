import { expect, it } from 'vitest';
import { afterFailedRead } from './remotePreview.ts';

it('keeps a file of another computer while that computer is away, and shows any other error', () => {
  type Read = { path: string; state: 'ready' | 'loading' | 'error' };
  const shown: Read = { path: 'a.ts', state: 'ready' };
  const failed = (code: string | null, path = 'a.ts') => ({ path, state: 'error' as const, code });
  for (const code of ['UNAVAILABLE', 'DISCONNECTED', 'TIMEOUT']) expect(afterFailedRead<Read>(shown, failed(code), true)).toBe(shown);
  for (const [read, error, remote] of [
    [shown, failed('NOT_FOUND'), true],
    [shown, failed('FORBIDDEN'), true],
    [shown, failed(null), true],
    [shown, failed('UNAVAILABLE', 'b.ts'), true],
    [shown, failed('DISCONNECTED'), false],
    [{ path: 'a.ts', state: 'loading' } as Read, failed('UNAVAILABLE'), true],
  ] as const) expect(afterFailedRead<Read>(read, error, remote)).toBe(error);
});
