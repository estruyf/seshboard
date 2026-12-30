import { describe, expect, it } from 'vitest';
import { tokenAtCaret } from '../components/composer/tokens.ts';
import { nextMode, nextProviderMode, offeredModes, randomWorktreeName } from './modes.ts';

describe('composer tokens', () => {
  it('detects slash commands and @-mentions at the start or after whitespace', () => {
    expect(tokenAtCaret('/rev', 4)).toEqual({ kind: 'slash', start: 0, query: 'rev' });
    expect(tokenAtCaret('please /rev', 11)).toEqual({ kind: 'slash', start: 7, query: 'rev' });
    expect(tokenAtCaret('first\n/', 7)).toEqual({ kind: 'slash', start: 6, query: '' });
    expect(tokenAtCaret('and/or', 6)).toBeNull();
    expect(tokenAtCaret('see /usr/bin', 12)).toBeNull();
    expect(tokenAtCaret('look at @src/ma', 15)).toEqual({ kind: 'file', start: 8, query: 'src/ma' });
    expect(tokenAtCaret('mail me@example.com', 19)).toBeNull();
    expect(tokenAtCaret('/review now', 11)).toBeNull();
  });
});

describe('modes', () => {
  it('cycles like the CLI', () => {
    expect(nextMode('default')).toBe('acceptEdits');
    expect(nextMode('acceptEdits')).toBe('plan');
    expect(nextMode('plan')).toBe('default');
    expect(nextMode('auto')).toBe('default');
  });

  it("cycles another provider's own modes, and never into Bypass permissions", () => {
    const vibe = (['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'] as const).map((value) => ({ value }));
    expect(nextProviderMode(vibe, 'default')).toBe('acceptEdits');
    expect(nextProviderMode(vibe, 'dontAsk')).toBe('default');
    // Picked in the menu: ⇧Tab leaves it.
    expect(nextProviderMode(vibe, 'bypassPermissions')).toBe('default');
    expect(nextProviderMode([], 'default')).toBeNull();
  });

  it('makes up a short worktree name', () => {
    expect(randomWorktreeName(() => 0.5)).toBe('lucky-leaping-lantern');
  });
});

describe('offeredModes', () => {
  const vibe = [{ value: 'default' as const }, { value: 'acceptEdits' as const }, { value: 'bypassPermissions' as const }];

  it('offers a provider its own modes, not Claude Code’s', () => {
    expect(offeredModes(vibe, 'default')).toEqual(['default', 'acceptEdits', 'bypassPermissions']);
  });

  it('offers Claude Code’s without a provider, and always the current one', () => {
    expect(offeredModes(null, 'bypassPermissions')).toEqual(['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions']);
    expect(offeredModes([], 'default')).toEqual(['default']);
  });
});
