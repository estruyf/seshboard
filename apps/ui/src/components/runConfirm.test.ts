import { describe, expect, it, vi } from 'vitest';
import { createConfirm } from './runConfirm.ts';

describe('createConfirm', () => {
  it('closes its dialog once the work is done, not before', async () => {
    let done = () => {};
    const onClose = vi.fn();
    const running = createConfirm().run(() => new Promise((resolve) => (done = resolve)), onClose);
    expect(onClose).not.toHaveBeenCalled();
    done();
    await running;
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('leaves the dialog opened since alone when you closed this one while it worked', async () => {
    let open: string | null = 'delete a';
    let done = () => {};
    const onClose = () => (open = null);
    const confirm = createConfirm();
    const running = confirm.run(() => new Promise((resolve) => (done = resolve)), onClose);
    confirm.close(onClose);
    expect(open).toBeNull();
    open = 'delete b';
    done();
    await running;
    expect(open).toBe('delete b');
  });

  it('keeps it open with the error when the work fails', async () => {
    const onClose = vi.fn();
    await expect(createConfirm().run(() => Promise.reject(new Error('no')), onClose)).rejects.toThrow('no');
    expect(onClose).not.toHaveBeenCalled();
  });
});
