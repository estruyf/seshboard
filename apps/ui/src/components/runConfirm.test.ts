import { describe, expect, it, vi } from 'vitest';
import { runConfirm } from './runConfirm.ts';

describe('runConfirm', () => {
  it('closes its dialog once the work is done, not before', async () => {
    let done = () => {};
    const onClose = vi.fn();
    const running = runConfirm(() => new Promise((resolve) => (done = resolve)), onClose, { current: false });
    expect(onClose).not.toHaveBeenCalled();
    done();
    await running;
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('leaves the dialog opened since alone when you closed this one while it worked', async () => {
    let open: string | null = 'delete a';
    let done = () => {};
    const closed = { current: false };
    const running = runConfirm(() => new Promise((resolve) => (done = resolve)), () => (open = null), closed);
    closed.current = true;
    open = 'delete b';
    done();
    await running;
    expect(open).toBe('delete b');
  });

  it('keeps it open with the error when the work fails', async () => {
    const onClose = vi.fn();
    await expect(runConfirm(() => Promise.reject(new Error('no')), onClose, { current: false })).rejects.toThrow('no');
    expect(onClose).not.toHaveBeenCalled();
  });
});
