import { describe, expect, it } from 'vitest';
import { ALWAYS_ASK, AUTONOMY_PRESETS, companionMention, companionMessageFrom, computerSlug, moveRailPin, parseCompanionAddress, pinToRail, presetChanges, autonomyPresetOf, presetTools, railPinCount, railPinned, resolveRule, ruleChoicesFor, ruleLine, unpinFromRail, type AutonomyPreset, type CompanionRule, type RuleTool } from './companions.ts';

const rule = (over: Partial<CompanionRule>): CompanionRule => ({ companionId: 'c1', projectRoot: null, tool: 'start_session', choice: 'allow', lastAppliedAt: null, ...over });

describe('companion rules', () => {
  it('takes the project’s rule over the one for all projects, and Ask without one', () => {
    const rules = [rule({ choice: 'allow' }), rule({ projectRoot: '/w/app', choice: 'block' }), rule({ tool: 'run_pipeline', choice: 'block' })];
    expect(resolveRule(rules, 'start_session', '/w/app')).toMatchObject({ choice: 'block', rule: { projectRoot: '/w/app' } });
    expect(resolveRule(rules, 'start_session', '/w/site')).toMatchObject({ choice: 'allow', rule: { projectRoot: null } });
    expect(resolveRule(rules, 'message_session', '/w/app')).toEqual({ choice: 'ask', rule: null });
    expect(resolveRule([], 'start_orchestrator', null)).toEqual({ choice: 'ask', rule: null });
  });

  it('always asks before delete and clean_worktrees, whatever a rule says, though Block still blocks', () => {
    expect(ruleChoicesFor('delete')).toEqual(['ask', 'block']);
    expect(ruleChoicesFor('clean_worktrees')).toEqual(['ask', 'block']);
    expect(ruleChoicesFor('save_pipeline')).toEqual(['ask', 'allow', 'block']);
    expect(ruleChoicesFor('run_commands')).toEqual(['ask', 'allow', 'block']);
    expect(resolveRule([rule({ tool: 'delete', choice: 'allow' })], 'delete', '/w/app').choice).toBe('ask');
    expect(resolveRule([rule({ tool: 'clean_worktrees', choice: 'block' })], 'clean_worktrees', '/w/app').choice).toBe('block');
  });

  it('says a rule in a line', () => {
    expect(ruleLine(rule({ projectRoot: '/w/app' }), () => 'app')).toBe('Allow · Start sessions in app');
    expect(ruleLine(rule({ tool: 'run_pipeline', choice: 'block' }), () => 'x')).toBe('Block · Run pipelines in all projects');
  });

  it('reads an address at the start of a message only', () => {
    expect(parseCompanionAddress('@Nova: go', [{ name: 'Nova' }])?.text).toBe('go');
    expect(parseCompanionAddress('go @Nova', [{ name: 'Nova' }])).toBeNull();
  });

  describe('a companion on another computer (@Nova@involv-elio)', () => {
    const here = { name: 'Nova', computer: null, key: 'here' };
    const there = { name: 'Nova', computer: 'involv-elio', key: 'there' };
    const innie = { name: 'Innie', computer: 'involv-elio', key: 'innie' };
    const mac = { name: 'Innie', computer: "Elio's iMac", key: 'mac' };

    it('keeps the plain @Nova for the one here, as before', () => {
      expect(parseCompanionAddress('@Nova check the build', [here, there])).toMatchObject({ companion: { key: 'here' }, text: 'check the build' });
      expect(parseCompanionAddress('@nova, go', [here])?.text).toBe('go');
      expect(parseCompanionAddress('@Nova', [here, there])).toBeNull();
      expect(parseCompanionAddress('@Juno hi', [here, there])).toBeNull();
    });

    it('reads the remote form without regard to case, and tells twins apart', () => {
      expect(parseCompanionAddress('@Nova@involv-elio check the build', [here, there])).toMatchObject({ companion: { key: 'there' }, text: 'check the build' });
      expect(parseCompanionAddress('@NOVA@Involv-Elio: go', [here, there])).toMatchObject({ companion: { key: 'there' }, text: 'go' });
      expect(parseCompanionAddress('@Nova@elsewhere go', [here, there])).toBeNull();
      expect(parseCompanionAddress('@Nova@involv-elio', [here, there])).toBeNull();
    });

    it('takes a plain name for the one other computer’s companion of that name, never a guess between two', () => {
      expect(parseCompanionAddress('@Innie hand this over', [here, innie])).toMatchObject({ companion: { key: 'innie' } });
      expect(parseCompanionAddress('@Innie hand this over', [here, innie, mac])).toBeNull();
      // Nor between two computers of the same name.
      expect(parseCompanionAddress("@Innie@Elio's-iMac go", [mac, { ...mac, key: 'twin' }])).toBeNull();
      expect(parseCompanionAddress("@Innie@Elio's-iMac go", [innie, mac])).toMatchObject({ companion: { key: 'mac' } });
    });

    it('writes the mention with a computer name that has spaces as one word', () => {
      expect(computerSlug("Elio's iMac")).toBe("Elio's-iMac");
      expect(companionMention('Innie', "Elio's iMac")).toBe("@Innie@Elio's-iMac");
      expect(companionMention('Nova')).toBe('@Nova');
      const mention = companionMention(mac.name, mac.computer);
      expect(parseCompanionAddress(`${mention} go`, [innie, mac])).toMatchObject({ companion: { key: 'mac' } });
    });
  });

  it('notes where a message to another computer’s companion came from, and how to read more of it', () => {
    expect(companionMessageFrom('go', { title: 'Fix  login' })).toBe('go\n\n(Sent from the session "Fix login". Its brief is below. To read more of it, use read_session.)');
    expect(companionMessageFrom('go', { title: 'Fix login', sessionId: 's-1' }, { computer: 'mystic', readable: true })).toBe('go\n\n(Sent from the session "Fix login" on mystic. Its brief is below. To read more of it, use read_session with session "s-1" and computer "mystic".)');
    expect(companionMessageFrom('go', { title: 'Fix login', sessionId: 's-1' }, { computer: 'mystic', readable: false })).toContain('doesn’t let agents on your computer read its sessions');
  });
});

describe('companions pinned to the rail', () => {
  it('holds three at most: a fourth asks which makes room, and takes its place', () => {
    expect(pinToRail([], 'a')).toEqual(['a']);
    expect(pinToRail(['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
    expect(pinToRail(['a', 'b', 'c'], 'd')).toBeNull();
    expect(pinToRail(['a', 'b', 'c'], 'd', 'b')).toEqual(['a', 'd', 'c']);
    expect(pinToRail(['a', 'b'], 'a')).toEqual(['a', 'b']);
    expect(railPinCount(['a', 'b'])).toBe('2 of 3');
  });

  it('keeps the pin order, reorders and unpins', () => {
    const list = [
      { id: 'a', pinnedToRail: true, railOrder: 2 },
      { id: 'b', pinnedToRail: false, railOrder: null },
      { id: 'c', pinnedToRail: true, railOrder: 0 },
    ];
    expect(railPinned(list).map((c) => c.id)).toEqual(['c', 'a']);
    expect(moveRailPin(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(moveRailPin(['a', 'b', 'c'], 'a', 9)).toEqual(['b', 'c', 'a']);
    expect(unpinFromRail(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
  });
});

describe('how much on its own: presets', () => {
  const allow = (tool: RuleTool, projectRoot: string | null = null) => rule({ tool, projectRoot, choice: 'allow' });
  const apply = (rules: CompanionRule[], preset: AutonomyPreset): CompanionRule[] => {
    let next = [...rules];
    for (const c of presetChanges(rules, preset)) {
      next = next.filter((r) => !(r.tool === c.tool && r.projectRoot === c.projectRoot));
      if (c.choice) next.push(rule({ tool: c.tool, projectRoot: c.projectRoot, choice: c.choice }));
    }
    return next;
  };

  it('maps each preset to its Allows in all projects', () => {
    expect(presetTools('ask')).toEqual([]);
    expect(presetTools('sessions')).toEqual(['start_session', 'message_session', 'run_commands']);
    expect(presetTools('automation')).toEqual(['start_session', 'start_orchestrator', 'message_session', 'run_commands', 'save_pipeline', 'run_pipeline', 'save_trigger', 'save_schedule', 'save_action', 'set_paused', 'check_trigger_now', 'run_schedule_now', 'run_action']);
    // Passing on your approval is never in a preset, and a preset leaves its rule as it is.
    for (const preset of AUTONOMY_PRESETS) expect(presetTools(preset)).not.toContain('relay_approval');
    const relay = { projectRoot: null, tool: 'relay_approval' as const, choice: 'allow' as const };
    expect(presetChanges([relay], 'sessions').some((c) => c.tool === 'relay_approval')).toBe(false);
    expect(autonomyPresetOf([relay, ...presetTools('sessions').map((tool) => ({ projectRoot: null, tool, choice: 'allow' as const }))])).toBe('sessions');
  });

  it('never allows a tool that always asks', () => {
    for (const preset of AUTONOMY_PRESETS) {
      for (const tool of ALWAYS_ASK) expect(presetTools(preset)).not.toContain(tool);
      expect(presetChanges([], preset).filter((c) => c.choice === 'allow' && ALWAYS_ASK.includes(c.tool))).toEqual([]);
    }
  });

  it('reads each preset back from its own rules', () => {
    for (const preset of AUTONOMY_PRESETS) expect(autonomyPresetOf(apply([], preset))).toBe(preset);
    expect(autonomyPresetOf([])).toBe('ask');
  });

  it('says Custom for a rule for one project, a Block, or Allows no preset has', () => {
    expect(autonomyPresetOf([allow('start_session')])).toBe('custom');
    expect(autonomyPresetOf([allow('start_session', '/w/app'), allow('message_session', '/w/app')])).toBe('custom');
    expect(autonomyPresetOf([allow('start_session'), allow('message_session'), rule({ tool: 'delete', choice: 'block' })])).toBe('custom');
    expect(autonomyPresetOf([allow('start_session'), allow('message_session'), allow('run_commands'), allow('run_pipeline')])).toBe('custom');
    expect(autonomyPresetOf([allow('run_commands')])).toBe('custom');
    expect(autonomyPresetOf([allow('start_session'), allow('message_session'), rule({ tool: 'run_commands', choice: 'block' })])).toBe('custom');
  });

  it('keeps a companion saved with the old sessions preset asking for shell commands: Custom, not silently allowed', () => {
    const before = [allow('start_session'), allow('message_session')];
    expect(autonomyPresetOf(before)).toBe('custom');
    expect(resolveRule(before, 'run_commands', null).choice).toBe('ask');
    expect(presetChanges(before, 'sessions')).toEqual([{ projectRoot: null, tool: 'run_commands', choice: 'allow' }]);
  });

  it('leaves shell commands at Ask in Ask me every time, and allows them in the other two', () => {
    expect(apply([allow('run_commands')], 'ask')).toEqual([]);
    expect(resolveRule(apply([], 'sessions'), 'run_commands', null).choice).toBe('allow');
    expect(resolveRule(apply([], 'automation'), 'run_commands', null).choice).toBe('allow');
  });

  it('treats an Ask for all projects, and an Allow on what always asks, as no rule', () => {
    expect(autonomyPresetOf([rule({ tool: 'run_pipeline', choice: 'ask' })])).toBe('ask');
    expect(autonomyPresetOf([allow('start_session'), allow('message_session'), allow('run_commands'), allow('delete')])).toBe('sessions');
  });

  it('turns any rules into the preset, and changes nothing that already matches', () => {
    const mixed = [allow('start_session', '/w/app'), rule({ tool: 'delete', choice: 'block' }), allow('message_session'), allow('run_action')];
    for (const preset of AUTONOMY_PRESETS) expect(autonomyPresetOf(apply(mixed, preset))).toBe(preset);
    expect(apply(mixed, 'ask')).toEqual([]);
    expect(presetChanges(apply([], 'sessions'), 'sessions')).toEqual([]);
    expect(presetChanges([allow('message_session')], 'sessions')).toEqual([
      { projectRoot: null, tool: 'start_session', choice: 'allow' },
      { projectRoot: null, tool: 'run_commands', choice: 'allow' },
    ]);
  });
});
