import { describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_AGENT_COMPANIONS, REMOTE_FEATURE_COMPANION_WORK } from '@seshboard/protocol';
import { companionsOn, CompanionsSeen, handOffRefusal, parseCompanionThere, writeCompanionsThere } from './companionsElsewhere.ts';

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
    // mystic is older than companion work: it says no state, and its companions take no work from here.
    expect(rows).toEqual([
      { computerId: 'm', computer: 'mystic', work: false, companions: [{ name: 'Atlas', sessionId: 'chat-1', projects: ['api'], all: false, state: null, takesWork: null }] },
      { computerId: 's', computer: 'strict', refused: expect.stringContaining('may not find or read') },
    ]);
    expect(writeCompanionsThere(rows)).toEqual([expect.stringContaining('message_companion hands one work'), '- companion:Atlas@mystic "Atlas" on mystic: a companion that reaches api; mystic runs an older Seshboard: it takes no work from here until the user updates it']);
    expect(writeCompanionsThere([{ computerId: 'x', computer: 'x', work: true, companions: [] }])).toEqual([]);
  });

  it('lists the state of each companion there and whether it takes work from here (#424)', async () => {
    const rows = await companionsOn(
      [{ id: 'm', name: 'involv-elio', connected: true, features: [REMOTE_FEATURE_AGENT_COMPANIONS, REMOTE_FEATURE_COMPANION_WORK] }],
      {
        call: async () => ({
          companions: [
            { name: 'Innie', sessionId: 'chat-1', projects: ['involv-app'], all: false, state: 'working', takesWork: true },
            { name: 'Otto', sessionId: 'chat-2', projects: [], all: true, state: 'bogus', takesWork: false },
          ],
        }),
        outgoing: () => open,
      },
      origin,
    );
    expect(rows).toEqual([
      {
        computerId: 'm',
        computer: 'involv-elio',
        work: true,
        companions: [
          { name: 'Innie', sessionId: 'chat-1', projects: ['involv-app'], all: false, state: 'working', takesWork: true },
          { name: 'Otto', sessionId: 'chat-2', projects: [], all: true, state: null, takesWork: false },
        ],
      },
    ]);
    expect(writeCompanionsThere(rows).slice(1)).toEqual([
      '- companion:Innie@involv-elio "Innie" on involv-elio: a companion that reaches involv-app, working; takes work from here',
      '- companion:Otto@involv-elio "Otto" on involv-elio: a companion that reaches all its projects; takes no work from here (the user allows it in Settings › Remote on involv-elio)',
    ]);
  });

  it('refuses to hand work to an older computer, or where agents here may not message, before any card (#424)', () => {
    const message = { ...open, level: 'message' as const };
    // An older Seshboard there would let any agent at Message in, without its Companions take work: clear error, no send.
    expect(handOffRefusal({ name: 'involv-elio', features: [REMOTE_FEATURE_AGENT_COMPANIONS] }, message)).toBe('involv-elio runs an older Seshboard, whose companions can’t take work from other computers. The user updates Seshboard there first.');
    expect(handOffRefusal({ name: 'involv-elio' }, message)).toMatch(/older Seshboard/);
    const current = { name: 'involv-elio', features: [REMOTE_FEATURE_AGENT_COMPANIONS, REMOTE_FEATURE_COMPANION_WORK] };
    // This computer's Outgoing level: Message needed, and the switch over all computers.
    expect(handOffRefusal(current, open)).toMatch(/Agents here may not message sessions on involv-elio/);
    expect(handOffRefusal(current, { ...message, enabled: false })).toMatch(/off on this computer/);
    expect(handOffRefusal(current, message)).toBeNull();
  });

  it('reads companion:Name@computer and remembers what each computer listed, for when it is away', () => {
    expect(parseCompanionThere('companion:Atlas@Studio Mac')).toEqual({ name: 'Atlas', computer: 'Studio Mac' });
    expect(parseCompanionThere('companion:Atlas')).toBeNull();
    expect(parseCompanionThere('remote:m:abc')).toBeNull();
    const seen = new CompanionsSeen();
    seen.remember([{ computerId: 'm', computer: 'mystic', work: true, companions: [{ name: 'Atlas', sessionId: 'chat-1', projects: [], all: true, state: 'idle', takesWork: true }] }, { computerId: 'x', computer: 'x', refused: 'no' }]);
    expect(seen.find('MYSTIC', 'atlas')).toMatchObject({ computerId: 'm', companion: { sessionId: 'chat-1' } });
    expect(seen.find('m', 'Atlas')?.computer).toBe('mystic');
    expect(seen.find('mystic', 'Nova')).toBeNull();
  });
});
