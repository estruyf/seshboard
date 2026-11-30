/** Device sync's constants, without zod, for the renderer (see sync.ts). */
export const SYNC_GROUPS = ['claude', 'codex', 'copilot', 'memory', 'projectMemory', 'seshboard', 'canvases'] as const;

/** The shortest passphrase sync accepts. */
export const SYNC_PASSPHRASE_MIN = 8;
