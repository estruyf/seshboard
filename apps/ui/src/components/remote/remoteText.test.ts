import { describe, expect, it } from 'vitest';
import { sawPageText } from './remoteText.ts';

describe('sawPageText', () => {
  it('says that a computer looks at an agent’s page now, or when it last did', () => {
    const now = new Date(2026, 11, 28, 12).getTime();
    expect(sawPageText('Neptune', 'now', now)).toBe("Neptune is looking at an agent's page now");
    expect(sawPageText('Neptune', now - 5 * 60_000, now)).toBe("Neptune last saw an agent's page 5 minutes ago");
  });
});
