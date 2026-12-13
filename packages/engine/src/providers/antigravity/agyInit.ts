import { compareVersions } from '../../system/claudeInstall.ts';
import type { AcpInitializeResponse } from '../acp/acpTypes.ts';

/** The first agy that forks `session/fork` at a turn (`_meta.jetbrains.air.fork.messageId`, with step-keyed `messageId`s on its chunks). */
export const AGY_TURN_FORK_VERSION = '1.5.28';

/** What `agy acp` says it can do in `initialize`, as far as Seshboard uses it. */
export interface AgyAbilities {
  /** `session/fork`: a copy of a session (agy 1.5.23 and later). */
  fork: boolean;
  /** A fork of a session up to a turn: its chunks carry the step's `messageId`, and `session/fork` takes one. */
  turnFork: boolean;
  /** Each prompt's answer and each `usage_update` carry that turn's tokens, by kind (`_meta.antigravity.turnUsage`). */
  turnUsage: boolean;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * Antigravity's abilities from its `initialize` answer. Nothing is assumed when there is none (a process not started):
 * a feature is on only when agy said so, and the turn fork also needs the version that has it (agy says no more than
 * `fork` for it). Read loosely, as everything agy sends.
 */
export function agyAbilities(init: AcpInitializeResponse | null): AgyAbilities {
  const capabilities = obj(init?.agentCapabilities);
  const fork = 'fork' in obj(capabilities.sessionCapabilities);
  const antigravity = obj(obj(capabilities._meta).antigravity);
  const version = init?.agentInfo?.version;
  return {
    fork,
    turnFork: fork && typeof version === 'string' && compareVersions(version, AGY_TURN_FORK_VERSION) >= 0,
    turnUsage: antigravity.turnUsage === true,
  };
}
