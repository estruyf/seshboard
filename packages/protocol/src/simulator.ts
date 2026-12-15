import { z } from 'zod';

/*
 * The Simulator panel (an iOS Simulator or an Android emulator beside a session) and what the engine knows about them.
 * "Simulator" covers both: Seshboard already says "device" for paired phones, other computers and device sync.
 */

export const SimulatorPlatform = z.enum(['ios', 'android']);
export type SimulatorPlatform = z.infer<typeof SimulatorPlatform>;

/**
 * A simulator's id: an iOS Simulator's UDID, or `android:<avd name>` for an Android emulator. The same ids SimDeck
 * uses, so they go to its API as they are.
 */
export const SimulatorId = z.string().min(1).max(200);

export const SimulatorHolder = z.object({
  sessionId: z.string().max(200),
  /** The session's title when it was taken, for "In use by …". */
  title: z.string().max(500),
});
export type SimulatorHolder = z.infer<typeof SimulatorHolder>;

export const Simulator = z.object({
  id: SimulatorId,
  platform: SimulatorPlatform,
  name: z.string().max(200),
  /** The OS, such as "iOS 27.2" or "Android 16". Empty when unknown. */
  os: z.string().max(100),
  booted: z.boolean(),
  /** Booting or shutting down right now, by Seshboard. */
  busy: z.enum(['booting', 'shutting-down']).nullable(),
  /** The session that uses it now (one at a time), or null. */
  heldBy: SimulatorHolder.nullable(),
});
export type Simulator = z.infer<typeof Simulator>;

/** SimDeck, the helper that reads the screen and sends input: where it stands on this computer. */
export const SimulatorHelperState = z.object({
  status: z.enum(['unsupported', 'missing', 'downloading', 'starting', 'running', 'failed']),
  /** The pinned version Seshboard runs. */
  version: z.string().max(50),
  /** 0 to 1 while downloading. */
  progress: z.number().min(0).max(1).nullable(),
  /** What went wrong, in a sentence, for `failed` and `unsupported`. */
  error: z.string().max(2000).nullable(),
});
export type SimulatorHelperState = z.infer<typeof SimulatorHelperState>;

/** What this computer has for simulators, for the panel's empty state and Settings › Simulator. */
export const SimulatorSetup = z.object({
  /** Xcode's version on a Mac, null when it isn't installed. Always null elsewhere: iOS needs a Mac. */
  xcode: z.string().max(100).nullable(),
  /** The Android SDK folder Seshboard found, or null. */
  androidSdk: z.string().max(4096).nullable(),
  helper: SimulatorHelperState,
});
export type SimulatorSetup = z.infer<typeof SimulatorSetup>;

/** One element of the screen's accessibility tree, flattened, with its frame in the units the platform gives. */
export const SimulatorElement = z.object({
  /** Its place in the tree, so refs can be rebuilt. */
  depth: z.number().int().min(0),
  role: z.string().max(100),
  label: z.string().max(2000),
  identifier: z.string().max(500),
  value: z.string().max(2000),
  /** x, y, width, height. iOS in points, Android in pixels. */
  frame: z.tuple([z.number(), z.number(), z.number(), z.number()]),
});
export type SimulatorElement = z.infer<typeof SimulatorElement>;

/** A point on the screen, 0 to 1 from the top left, so it works for every size and orientation. */
export const SimulatorPoint = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });
export type SimulatorPoint = z.infer<typeof SimulatorPoint>;

/** A key on the simulator's keyboard that is not text: for editing and moving in a field. */
export const SimulatorKey = z.enum(['backspace', 'delete', 'enter', 'tab', 'escape', 'left', 'right', 'up', 'down']);
export type SimulatorKey = z.infer<typeof SimulatorKey>;

export const SimulatorButton = z.enum(['home', 'back', 'lock']);
export type SimulatorButton = z.infer<typeof SimulatorButton>;

/** Which way to turn a simulator in the panel's ⋯ menu. */
export const SimulatorRotation = z.enum(['left', 'right']);
export type SimulatorRotation = z.infer<typeof SimulatorRotation>;

/**
 * The device's bezel around the screen (iOS only: Android emulators have none in SimDeck), in the picture's pixels:
 * the whole frame, and where the screen sits in it with its corner radius.
 */
export const SimulatorChrome = z.object({
  /** The bezel as a PNG in base64. */
  png: z.string(),
  width: z.number().positive(),
  height: z.number().positive(),
  screen: z.object({ x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive(), radius: z.number().min(0) }),
});
export type SimulatorChrome = z.infer<typeof SimulatorChrome>;
