/** Whether you use the page of an agent on another computer, and why not any more when that wasn't your own doing. */
export interface PageControl {
  state: 'off' | 'asking' | 'on';
  lost: string | null;
}

export const NO_CONTROL: PageControl = { state: 'off', lost: null };

/** You ask for the page, or give it back; the question fails; or that computer says yes or no. */
export type PageControlEvent = 'ask' | 'give-back' | { failed: string } | { said: boolean };

/**
 * What follows. `giveBack`: that computer has to hear that the page is its agent's: its yes came after a no from someone
 * there, or after you left.
 */
export function pageControl(now: PageControl, event: PageControlEvent): PageControl & { giveBack?: true } {
  if (event === 'ask') return { state: 'asking', lost: null };
  if (event === 'give-back') return NO_CONTROL;
  if ('failed' in event) return { state: 'off', lost: `Not taken over: ${event.failed}` };
  if (now.state === 'off') return event.said ? { ...now, giveBack: true } : now;
  if (event.said) return { state: 'on', lost: null };
  return { state: 'off', lost: now.state === 'on' ? 'You no longer use this page. Take over again to go on.' : 'Not taken over. Try again.' };
}
