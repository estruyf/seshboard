/**
 * The first launch setup's steps: Welcome (0), then five steps (1–5) listed on the left. Pure, so the moves are tested
 * without a window (`setupSteps.test.ts`); `state/setupStore.ts` holds where the setup is.
 */
export type SetupStep = 0 | 1 | 2 | 3 | 4 | 5;

export const LAST_STEP: SetupStep = 5;

/** The five steps on the left, in order. */
export const SETUP_STEPS: ReadonlyArray<{ step: Exclude<SetupStep, 0>; label: string }> = [
  { step: 1, label: 'Your agents' },
  { step: 2, label: 'Your sessions' },
  { step: 3, label: 'How it looks' },
  { step: 4, label: 'When it needs you' },
  { step: 5, label: 'Ready' },
];

/** Where the setup is: the step on screen and the furthest one reached. */
export interface StepPosition {
  step: SetupStep;
  /** The furthest step reached; every step before it was left with Continue or Skip. */
  visited: SetupStep;
}

const clamp = (n: number): SetupStep => Math.min(LAST_STEP, Math.max(0, n)) as SetupStep;

/** Continue and Skip: the next step (Skip keeps the step's defaults, which is the caller's part). Ready stays Ready. */
export function nextStep({ step, visited }: StepPosition): StepPosition {
  const next = clamp(step + 1);
  return { step: next, visited: clamp(Math.max(visited, next)) };
}

/** Back: the step before; step 1 goes back to Welcome. */
export function backStep({ step, visited }: StepPosition): StepPosition {
  return { step: clamp(step - 1), visited };
}

/** The list on the left jumps only to a step already reached, or to the one after the step on screen. */
export function canJump({ step, visited }: StepPosition, target: number): boolean {
  return Number.isInteger(target) && target >= 1 && target <= LAST_STEP && target <= Math.max(visited, step + 1);
}

/** A jump from the list on the left; a step it can't reach yet leaves the position as it is. */
export function jumpTo(position: StepPosition, target: number): StepPosition {
  if (!canJump(position, target)) return position;
  const step = target as SetupStep;
  return { step, visited: clamp(Math.max(position.visited, step)) };
}

/** How a step shows in the list: the one on screen, one left with Continue or Skip (a tick), or still to come. */
export function stepState({ step, visited }: StepPosition, target: SetupStep): 'current' | 'done' | 'todo' {
  if (target === step) return 'current';
  return target < visited ? 'done' : 'todo';
}
