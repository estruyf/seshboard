import { describe, expect, it } from 'vitest';
import { approvalReplyOf } from './host.ts';

describe('approvalReplyOf', () => {
  it('reads the ticks and the picks a card was answered with, and nothing else', () => {
    expect(approvalReplyOf({ options: { autoPush: true, bad: 'yes' }, choices: { runOn: 'work-copilot', n: 3 }, other: 1 })).toEqual({ options: { autoPush: true }, choices: { runOn: 'work-copilot' } });
    expect(approvalReplyOf({ choices: { runOn: 'x'.repeat(101) } })).toEqual({ options: {} });
    // A bare Allow sends no input at all: the card's defaults.
    expect(approvalReplyOf({})).toEqual({ options: {} });
    expect(approvalReplyOf(undefined)).toEqual({ options: {} });
  });
});
