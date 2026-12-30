import { describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_AGENT_COMPANIONS, REMOTE_FEATURE_AGENT_MESSAGES, REMOTE_FEATURE_COMPANION_WORK } from '@seshboard/protocol';
import { companionsOn, CompanionsSeen, forYou, handOffRefusal, parseCompanionThere, readsHere, userHandOffBlock, userHandOffRefusal, writeCompanionsThere, type UserHandOff } from './companionsElsewhere.ts';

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
    expect(handOffRefusal({ name: 'involv-elio', features: [REMOTE_FEATURE_AGENT_COMPANIONS] }, message)).toEqual({ text: 'involv-elio runs an older Seshboard, whose companions can’t take work from other computers. The user updates Seshboard there first.' });
    expect(handOffRefusal({ name: 'involv-elio' }, message)?.text).toMatch(/older Seshboard/);
    const current = { name: 'involv-elio', features: [REMOTE_FEATURE_AGENT_COMPANIONS, REMOTE_FEATURE_COMPANION_WORK] };
    // This computer's Outgoing level: Message needed, and the switch over all computers.
    expect(handOffRefusal(current, open)).toEqual({ text: expect.stringMatching(/Agents here may not message sessions on involv-elio/) });
    expect(handOffRefusal(current, { ...message, enabled: false })).toEqual({ text: expect.stringMatching(/off on this computer/), blocked: { code: 'agents-off' } });
    expect(handOffRefusal(current, message)).toBeNull();
  });

  it('reads companion:Name@computer and remembers what each computer listed, for when it is away', () => {
    expect(parseCompanionThere('companion:Atlas@Studio Mac')).toEqual({ name: 'Atlas', computer: 'Studio Mac' });
    expect(parseCompanionThere('companion:Atlas')).toBeNull();
    expect(parseCompanionThere('remote:m:abc')).toBeNull();
    const seen = new CompanionsSeen();
    seen.remember([{ computerId: 'm', computer: 'mystic', work: true, companions: [{ name: 'Atlas', sessionId: 'chat-1', projects: [], all: true, state: 'idle', takesWork: true }] }, { computerId: 'x', computer: 'x', refused: 'no' }]);
    expect(seen.find('m', 'atlas')).toMatchObject({ sessionId: 'chat-1' });
    expect(seen.find('m', 'Nova')).toBeNull();
    // By the computer's id only: another one can have its name.
    expect(seen.find('mystic', 'Atlas')).toBeNull();
  });
});

describe('your @ message to a companion on another computer', () => {
  const ALL = [REMOTE_FEATURE_AGENT_COMPANIONS, REMOTE_FEATURE_AGENT_MESSAGES, REMOTE_FEATURE_COMPANION_WORK];
  const base: UserHandOff = { computer: { name: 'involv-elio', connected: true, features: ALL }, here: 'mystic', name: 'Innie', agentsOn: true, outgoing: { level: 'message' } };
  const innie = { name: 'Innie', sessionId: 'chat-1', takesWork: true };

  it('goes when both computers allow it', () => {
    expect(userHandOffRefusal(base)).toBeNull();
    expect(userHandOffRefusal({ ...base, listed: { companion: innie } })).toBeNull();
  });

  it('names the setting on this computer that stops it', () => {
    expect(userHandOffRefusal({ ...base, computer: { ...base.computer, connected: false } })).toBe('involv-elio is offline, so Innie can’t get this now. Send it when involv-elio is back.');
    expect(userHandOffRefusal({ ...base, agentsOn: false })).toBe('Agents across computers are off on this computer. Turn on Let agents work across computers in Settings › Remote.');
    expect(userHandOffRefusal({ ...base, outgoing: { level: 'read' } })).toBe('This computer doesn’t send messages to involv-elio. In Settings › Remote › Other computers, set involv-elio to + Message.');
    expect(userHandOffRefusal({ ...base, computer: { ...base.computer, features: [REMOTE_FEATURE_AGENT_COMPANIONS] } })).toContain('Update Seshboard on involv-elio first.');
  });

  it('names the setting on the other computer that stops it', () => {
    expect(userHandOffRefusal({ ...base, listed: { companion: { ...innie, takesWork: false } } })).toBe('Innie on involv-elio doesn’t take work from mystic. On involv-elio, in Settings › Remote › Paired devices, set mystic to + Message and turn on Companions here take work from mystic.');
    // That computer's own refusal, said to you rather than to an agent.
    expect(userHandOffRefusal({ ...base, listed: { refused: 'Agents across computers are off on involv-elio. The user turns them on in Settings › Remote there.' } })).toBe('Agents across computers are off on involv-elio. Turn them on in Settings › Remote there.');
    expect(userHandOffRefusal({ ...base, listed: { companion: null } })).toBe('involv-elio has no companion called Innie now.');
    expect(userHandOffRefusal({ ...base, listed: { companion: { ...innie, sessionId: null } } })).toBe('Innie on involv-elio has no chat yet. Open it on involv-elio first.');
    expect(userHandOffRefusal({ ...base, listed: { companion: { ...innie, takesWork: null } } })).toContain('older Seshboard');
  });

  it('says what fixes it, where a setting does (blocked.ts)', () => {
    const there = (fix: string) => ({ code: 'refused-there', about: { computer: 'involv-elio', here: 'mystic', fix, companion: 'Innie' } });
    expect(userHandOffBlock({ ...base, agentsOn: false })?.blocked).toEqual({ code: 'agents-off' });
    expect(userHandOffBlock({ ...base, listed: { companion: { ...innie, takesWork: false } } })?.blocked).toEqual(there('companions'));
    expect(userHandOffBlock({ ...base, listed: { refused: 'No.', blocked: { code: 'refused-there', about: { computer: 'involv-elio', here: 'mystic', fix: 'switch' } } } })?.blocked).toEqual(there('switch'));
    // Offline, too old, this computer's own level, no such companion: nothing to switch or to change there.
    for (const input of [{ ...base, agentsOn: false, computer: { ...base.computer, connected: false } }, { ...base, agentsOn: false, computer: { ...base.computer, features: [] } }, { ...base, outgoing: { level: 'read' as const } }, { ...base, listed: { companion: null } }]) {
      expect(userHandOffBlock(input)).toEqual({ text: expect.any(String) });
    }
  });

  it('knows from that computer’s policy why it would not list its companions', async () => {
    const computer = { id: 'm', name: 'involv-elio', connected: true, features: ALL };
    const list = (policy: object | null, code = 'FORBIDDEN') =>
      companionsOn([computer], { call: async (_id, method) => { if (method === 'agents.policy') return policy; throw Object.assign(new Error('No.'), { code }); }, outgoing: () => open, here: 'mystic' }, origin);
    expect(await list({ ...open, enabled: false })).toEqual([{ computerId: 'm', computer: 'involv-elio', refused: 'No.', blocked: { code: 'refused-there', about: { computer: 'involv-elio', here: 'mystic', fix: 'switch' } } }]);
    expect(await list({ ...open, level: 'start' })).toMatchObject([{ blocked: { about: { fix: 'companions' } } }]);
    expect(await list({ ...open, enabled: false }, 'TIMEOUT')).toEqual([{ computerId: 'm', computer: 'involv-elio', refused: 'No.' }]);
    expect(await list(null)).toEqual([{ computerId: 'm', computer: 'involv-elio', refused: 'No.' }]);
  });

  it('rewrites a sentence for an agent as one for you', () => {
    expect(forYou('Agents may not find or read sessions on x. The user allows it in Settings › Remote › Paired devices there.')).toBe('Agents may not find or read sessions on x. Allow it in Settings › Remote › Paired devices there.');
  });

  it('says the other computer can read sessions here only when both levels are at Read', () => {
    const incoming = { level: 'read' as const, projects: 'all' as const, modeCap: 'none' as const };
    expect(readsHere('read', incoming, true, 'p1')).toBe(true);
    expect(readsHere('message', { ...incoming, level: 'message' }, true, 'p1')).toBe(true);
    expect(readsHere('start', incoming, true, 'p1')).toBe(false);
    expect(readsHere('read', { ...incoming, level: 'start' }, true, 'p1')).toBe(false);
    expect(readsHere('read', { ...incoming, projects: ['p2'] }, true, 'p1')).toBe(false);
    expect(readsHere('read', incoming, false, 'p1')).toBe(false);
    expect(readsHere(undefined, incoming, true, 'p1')).toBe(false);
  });
});
