import { describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_AGENT_COMPANIONS } from '@seshboard/protocol';
import { companionsOn, CompanionsSeen, parseCompanionThere, writeCompanionsThere } from './companionsElsewhere.ts';

const origin = { sessionId: 's1', title: 'Nova' };
const open = { enabled: true, level: 'read' as const, projects: 'all' as const, modeCap: 'none' as const };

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
        call: async (id, _method, params) => (calls.push([id, params]), { companions: [{ name: 'Atlas', sessionId: 'chat-1', projects: ['api'], all: false }] }),
        outgoing: (id) => (id === 's' ? { ...open, level: 'start' } : open),
      },
      origin,
    );
    expect(calls).toEqual([['m', { agent: origin }]]);
    expect(rows).toEqual([
      { computerId: 'm', computer: 'mystic', companions: [{ name: 'Atlas', sessionId: 'chat-1', projects: ['api'], all: false }] },
      { computerId: 's', computer: 'strict', refused: expect.stringContaining('may not find or read') },
    ]);
    expect(writeCompanionsThere(rows)).toEqual([expect.stringContaining('message_session and wait_for_session take these ids'), '- companion:Atlas@mystic "Atlas" on mystic: a companion that reaches api']);
    expect(writeCompanionsThere([{ computerId: 'x', computer: 'x', companions: [] }])).toEqual([]);
  });

  it('reads companion:Name@computer and remembers what each computer listed, for when it is away', () => {
    expect(parseCompanionThere('companion:Atlas@Studio Mac')).toEqual({ name: 'Atlas', computer: 'Studio Mac' });
    expect(parseCompanionThere('companion:Atlas')).toBeNull();
    expect(parseCompanionThere('remote:m:abc')).toBeNull();
    const seen = new CompanionsSeen();
    seen.remember([{ computerId: 'm', computer: 'mystic', companions: [{ name: 'Atlas', sessionId: 'chat-1', projects: [], all: true }] }, { computerId: 'x', computer: 'x', refused: 'no' }]);
    expect(seen.find('MYSTIC', 'atlas')).toMatchObject({ computerId: 'm', companion: { sessionId: 'chat-1' } });
    expect(seen.find('m', 'Atlas')?.computer).toBe('mystic');
    expect(seen.find('mystic', 'Nova')).toBeNull();
  });
});
