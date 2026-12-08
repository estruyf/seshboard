/*
 * Plain TypeScript, no zod: the renderer imports it through `@seshboard/protocol/client` too.
 */

/**
 * The holder while the person uses a simulator in the panel: taking it back makes the lease theirs, it ends after a few
 * minutes without panel input, and agents are refused meanwhile. A fixed holder, so the engine and the panel agree.
 */
export const SIMULATOR_PERSON_HOLDER = { sessionId: 'person', title: 'you, in the Simulator panel' } as const;
