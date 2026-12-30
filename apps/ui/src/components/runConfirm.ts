/**
 * What a confirmation asked for, then its dialog closes. Not when you closed it while it worked: its `onClose` is often
 * shared ("no dialog now"), and would close the one you opened since.
 */
export async function runConfirm(onConfirm: () => Promise<void>, onClose: () => void, closed: { readonly current: boolean }): Promise<void> {
  await onConfirm();
  if (!closed.current) onClose();
}
