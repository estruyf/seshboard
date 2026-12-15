import type { SimulatorKey } from './simulator.ts';

/*
 * Plain TypeScript, no zod: the renderer imports it through `@seshboard/protocol/client` too.
 */

/**
 * The USB HID keyboard usage of each simulator key: what SimDeck's `key` action (REST) and its data channel's `key`
 * message take. SimDeck maps these to Android's key codes itself.
 */
export const SIMULATOR_HID_USAGE: Readonly<Record<SimulatorKey, number>> = { backspace: 42, delete: 76, enter: 40, tab: 43, escape: 41, left: 80, right: 79, up: 82, down: 81 };
