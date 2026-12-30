/**
 * One confirmation: `run` does what it asked for, then closes its dialog. Not when you closed it (`close`) while it
 * worked: its `onClose` is often shared ("no dialog now"), and would close the one you opened since.
 */
export function createConfirm() {
  let closed = false;
  return {
    close(onClose: () => void): void {
      closed = true;
      onClose();
    },
    async run(onConfirm: () => Promise<void>, onClose: () => void): Promise<void> {
      await onConfirm();
      if (!closed) onClose();
    },
  };
}
