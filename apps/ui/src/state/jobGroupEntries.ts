import type { GroupEntries } from '@seshboard/protocol/client';

/**
 * When each companion job entered its group (`enteredGroup`), shared by the companion's panel and the job tray, so both
 * pin the same time and keep the same order while the jobs change (`companionJobOrder.ts`). Lives as long as the window.
 */
export const jobGroupEntries: GroupEntries = new Map();
