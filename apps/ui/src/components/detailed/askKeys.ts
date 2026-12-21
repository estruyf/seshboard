/** Whether a key goes to something you type in. */
export const inField = (target: EventTarget | null): boolean => target instanceof HTMLElement && target.closest('input:not([type=radio], [type=checkbox]), textarea, select, [contenteditable="true"]') !== null;
