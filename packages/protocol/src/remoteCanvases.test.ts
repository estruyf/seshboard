import { describe, expect, it } from 'vitest';
import type { RemoteCanvas } from './remote.ts';
import { canvasEnded, canvasProblem, canvasRowLine } from './remoteCanvases.ts';

const canvas: RemoteCanvas = { key: 'k', id: 'week', name: 'Training week', description: null, icon: null, project: 'health', own: false, trusted: true, needsProject: false, held: false, state: 'running', error: null, badge: null };

describe('a canvas on another computer', () => {
  it('sends you to the computer for what only it can do', () => {
    for (const code of ['UNTRUSTED', 'HELD', 'NEEDS_PROJECT']) {
      const problem = canvasProblem({ code, message: 'x' }, 'Training week', 'mystic');
      expect(problem.retry, code).toBe(false);
      expect(`${problem.title} ${problem.line}`).toContain('mystic');
    }
    expect(canvasProblem({ message: 'It exited' }, 'Training week', 'mystic')).toEqual({ title: 'Training week didn’t open', line: 'It exited', retry: true });
  });
  it('notices one that ended while it was open', () => {
    expect(canvasEnded(canvas, 'mystic')).toBeNull();
    expect(canvasEnded({ ...canvas, state: 'starting' }, 'mystic')).toBeNull();
    expect(canvasEnded({ ...canvas, state: 'failed', error: 'Error: boom.\n at x' }, 'mystic')).toEqual({ line: 'This canvas stopped on mystic: Error: boom.', retry: true });
    expect(canvasEnded({ ...canvas, held: true, state: 'stopped' }, 'mystic')?.retry).toBe(false);
    expect(canvasEnded({ ...canvas, trusted: false }, 'mystic')?.retry).toBe(false);
    expect(canvasEnded(null, 'mystic')?.retry).toBe(false);
  });
  it('says in the list what it needs first', () => {
    expect(canvasRowLine(canvas, 'mystic')).toBe('health');
    expect(canvasRowLine({ ...canvas, trusted: false }, 'mystic')).toBe('Trust it on mystic first');
  });
});
