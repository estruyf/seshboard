import { expect, it } from 'vitest';
import { NO_CONTROL, pageControl, type PageControl, type PageControlEvent } from './pageControl.ts';

const after = (...events: PageControlEvent[]) => events.reduce<PageControl & { giveBack?: true }>((now, event) => pageControl({ state: now.state, lost: now.lost }, event), NO_CONTROL);

it('you use the page from that computer’s yes until you give it back or it says no', () => {
  expect(after('ask').state).toBe('asking');
  expect(after('ask', { said: true })).toEqual({ state: 'on', lost: null });
  expect(after('ask', { said: true }, 'give-back')).toEqual(NO_CONTROL);
  expect(after('ask', { said: true }, { said: false })).toEqual({ state: 'off', lost: 'You no longer use this page. Take over again to go on.' });
});

it('says why it was not taken over', () => {
  expect(after('ask', { said: false }).lost).toBe('Not taken over. Try again.');
  expect(after('ask', { failed: 'Not connected to this page' }).lost).toBe('Not taken over: Not connected to this page');
  expect(after('ask', { said: false }, 'ask').lost).toBeNull();
});

it('gives the page back when a yes comes too late, and keeps the reason through a late no', () => {
  expect(after('ask', { said: false }, { said: true })).toEqual({ state: 'off', lost: 'Not taken over. Try again.', giveBack: true });
  expect(after('ask', 'give-back', { said: true }).giveBack).toBe(true);
  expect(after('ask', { said: true }, { said: false }, { said: false }).lost).toContain('no longer use');
});
