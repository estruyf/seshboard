import { describe, expect, it } from 'vitest';
import { cardJumpDone, cardJumpOf, goToCard } from './cardJump.ts';

describe('goToCard', () => {
  it('asks one chat for one message until it is there, and takes only an id', () => {
    goToCard('chat', 'card-1');
    const jump = cardJumpOf('chat')!;
    expect(jump.key).toBe('companion-card:card-1');
    expect(cardJumpOf('another')).toBeNull();
    goToCard('chat', '"] x');
    goToCard(null, 'card-2');
    expect(cardJumpOf('chat')).toBe(jump);
    goToCard('chat', 'card-1');
    // The first tap ends late: the second one still counts.
    cardJumpDone(jump.id);
    expect(cardJumpOf('chat')).not.toBeNull();
    cardJumpDone(cardJumpOf('chat')!.id);
    expect(cardJumpOf('chat')).toBeNull();
  });
});
