import { describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_AGENT_COMPANIONS } from '@seshboard/protocol';
import { companionsOn, writeCompanionsThere } from './companionsElsewhere.ts';

const origin = { sessionId: 's1', title: 'Nova' };
const open = { enabled: true, level: 'read' as const, projects: 'all' as const, modeCap: 'default' as const };

describe('companions on other computers', () => {
  it('asks only connected computers new enough to answer, as the asking agent, behind this computer’s Outgoing level', async () => {
    const calls: Array<[string, unknown]> = [];
    const rows = await companionsOn(
      [
        { id: 'm', name: 'mystic', connected: true, features: [REMOTE_FEATURE_AGENT_COMPANIONS] },
        { id: 'w', name: 'winbox', connected: true, features: [] },
        { id: 'o', name: 'offline', connected: false, features: [REMOTE_FEATURE_AGENT_COMPANIONS] },
        { id: 's', name: 'strict', connected: true, features: [REMOTE_FEATURE_AGENT_COMPANIONS] },
      ],
      {
        call: async (id, _method, params) => (calls.push([id, params]), { companions: [{ name: 'Atlas', projects: ['api'], all: false }] }),
        outgoing: (id) => (id === 's' ? { ...open, level: 'start' } : open),
      },
      origin,
    );
    expect(calls).toEqual([['m', { agent: origin }]]);
    expect(rows).toEqual([{ computer: 'mystic', companions: [{ name: 'Atlas', projects: ['api'], all: false }] }, { computer: 'strict', refused: expect.stringContaining('may not find or read') }]);
    expect(writeCompanionsThere(rows)).toEqual(['Companions on other computers:', '- Atlas on mystic: a companion that reaches api', 'They live on their own computer: Seshboard can’t message a companion on another computer yet.']);
    expect(writeCompanionsThere([{ computer: 'x', companions: [] }])).toEqual([]);
  });
});
