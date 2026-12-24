import { describe, expect, it } from 'vitest';
import { VIBE_MODES, vibePolicy } from './vibeModes.ts';

describe('VIBE_MODES', () => {
  it("is Ask before edits, Accept edits, Auto mode, Don't ask and Bypass permissions, in that order (the first is the default)", () => {
    expect(VIBE_MODES.map((mode) => mode.value)).toEqual(['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions']);
    expect(VIBE_MODES[0]!.label).toBe('Ask before edits');
  });
});

describe('vibePolicy', () => {
  it('maps the modes to Vibe\'s approval policies', () => {
    expect(vibePolicy('default')).toBe('ask');
    expect(vibePolicy('acceptEdits')).toBe('accept-edits');
    expect(vibePolicy('auto')).toBe('smart-approve');
    expect(vibePolicy('bypassPermissions')).toBe('auto-approve');
  });

  it('asks for a read-only session, whatever the mode', () => {
    expect(vibePolicy('bypassPermissions', true)).toBe('ask');
    expect(vibePolicy('acceptEdits', true)).toBe('ask');
  });

  it('asks for a mode Vibe has no policy for', () => {
    expect(vibePolicy('plan' as never)).toBe('ask');
  });
});
