import { describe, expect, it } from 'vitest';
import { compactInstructions, vibeCapabilities, vibeSkills } from './vibeTools.ts';

describe('vibeCapabilities', () => {
  it('lists the servers and leaves connectors out, with a status and the tools that are on', () => {
    const caps = vibeCapabilities({
      live: true,
      mcp: [
        { name: 'echo', kind: 'server', status: 'enabled', tools: [{ name: 'say', description: 'Echo' }, { name: 'shout', enabled: false }] },
        { name: 'off', kind: 'server', status: 'disabled', tools: [] },
        { name: 'broken', kind: 'server', status: 'unavailable', error: 'spawn failed' },
        { name: 'gmail', kind: 'connector', status: 'needs_auth' },
      ],
      skills: [],
    });
    expect(caps.mcp.map((s) => [s.name, s.status])).toEqual([['echo', 'connected'], ['off', 'disabled'], ['broken', 'failed']]);
    expect(caps.mcp[0]).toMatchObject({ tools: ['say'], toolInfo: [{ name: 'say', description: 'Echo' }] });
    expect(caps.mcp[2]?.error).toBe('spawn failed');
    // The switch is there (no `mcpToggle: false`), and says it is saved in Vibe's config.
    expect(caps.mcpToggle).toBeUndefined();
    expect(caps.reconnectNote).toMatch(/config/);
  });
});

describe('vibeSkills', () => {
  it('keeps the skills a person can run', () => {
    expect(vibeSkills([{ name: 'greet', description: 'Say hi' }, { name: 'hidden', userInvocable: false }, { name: 'off', enabled: false }])).toEqual([{ name: 'greet', description: 'Say hi', argumentHint: '' }]);
  });
});

describe('compactInstructions', () => {
  it('reads /compact and the words after it', () => {
    expect(compactInstructions('/compact')).toBe('');
    expect(compactInstructions(' /compact  keep the API notes ')).toBe('keep the API notes');
    expect(compactInstructions('/compactor')).toBeNull();
    expect(compactInstructions('please /compact')).toBeNull();
  });
});
