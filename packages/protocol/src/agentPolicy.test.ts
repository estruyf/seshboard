import { describe, expect, it } from 'vitest';
import { agentRefusal, agentStarter, capMode, DEFAULT_AGENT_POLICY, lowerLevel, relayRefusal, type AgentPolicy } from './agentPolicy.ts';

const policy = (over: Partial<AgentPolicy>): AgentPolicy => ({ ...DEFAULT_AGENT_POLICY, ...over });

describe('agentRefusal', () => {
  it('lets a start through by default and refuses a read', () => {
    expect(agentRefusal(DEFAULT_AGENT_POLICY, 'start', 'p1', true, 'mystic')).toBeNull();
    expect(agentRefusal(DEFAULT_AGENT_POLICY, 'read', 'p1', true, 'mystic')).toMatch(/may not find or read sessions on mystic/);
  });

  it('refuses everything when off, or when the switch over all computers is off', () => {
    expect(agentRefusal(policy({ level: 'off' }), 'start', null, true, 'mystic')).toMatch(/may not start sessions/);
    expect(agentRefusal(policy({ level: 'read' }), 'read', 'p1', false, 'mystic')).toMatch(/are off on mystic/);
  });

  it('includes start in read', () => {
    expect(agentRefusal(policy({ level: 'read' }), 'start', 'p1', true, 'mystic')).toBeNull();
    expect(agentRefusal(policy({ level: 'read' }), 'read', 'p1', true, 'mystic')).toBeNull();
  });

  it('lets Start read the sessions the asking session started, and nothing less than Start', () => {
    expect(agentRefusal(DEFAULT_AGENT_POLICY, 'readOwn', 'p1', true, 'mystic')).toBeNull();
    expect(agentRefusal(DEFAULT_AGENT_POLICY, 'readOwn', 'p1', true, 'mystic', 'out')).toBeNull();
    expect(agentRefusal(policy({ level: 'off' }), 'readOwn', 'p1', true, 'mystic', 'out')).toMatch(/^Agents here may not read the sessions they started on mystic\./);
    expect(agentRefusal(DEFAULT_AGENT_POLICY, 'readOwn', 'p1', false, 'mystic')).toMatch(/are off on mystic/);
    expect(agentRefusal(policy({ projects: ['p1'] }), 'readOwn', 'p2', true, 'mystic')).toMatch(/this project/);
  });

  it('keeps to the projects picked', () => {
    const picked = policy({ level: 'read', projects: ['p1'] });
    expect(agentRefusal(picked, 'read', 'p1', true, 'mystic')).toBeNull();
    expect(agentRefusal(picked, 'read', 'p2', true, 'mystic')).toMatch(/this project/);
    expect(agentRefusal(picked, 'read', null, true, 'mystic')).toBeNull();
  });
});

describe('agentRefusal for a call agents here would make', () => {
  it('points at this computer’s settings', () => {
    expect(agentRefusal(DEFAULT_AGENT_POLICY, 'read', null, true, 'mystic', 'out')).toMatch(/^Agents here may not find or read sessions on mystic\. .*Other computers/);
    expect(agentRefusal(DEFAULT_AGENT_POLICY, 'start', null, false, 'mystic', 'out')).toMatch(/off on this computer/);
  });

  it('hands work to a companion only at Message with Companions take work, off by default (#424)', () => {
    // The default and every level under Message: refused for the level first.
    expect(DEFAULT_AGENT_POLICY.companionWork).toBe(false);
    expect(agentRefusal(DEFAULT_AGENT_POLICY, 'companion', null, true, 'mystic')).toMatch(/may not hand work to companions on mystic/);
    expect(agentRefusal(policy({ level: 'read', companionWork: true }), 'companion', null, true, 'mystic')).toMatch(/may not hand work to companions/);
    // Message alone is not enough: the setting is its own choice, whether off or left out by an older Seshboard.
    expect(agentRefusal(policy({ level: 'message', companionWork: false }), 'companion', null, true, 'mystic')).toMatch(/Companions on mystic don’t take work .* Settings › Remote › Paired devices there/);
    expect(agentRefusal({ level: 'message', projects: 'all', modeCap: 'none' }, 'companion', null, true, 'mystic')).toMatch(/don’t take work/);
    expect(agentRefusal(policy({ level: 'message', companionWork: true }), 'companion', null, true, 'mystic')).toBeNull();
    // The setting adds nothing to an ordinary message, and the switch over all computers still comes first.
    expect(agentRefusal(policy({ level: 'message', companionWork: false }), 'message', null, true, 'mystic')).toBeNull();
    expect(agentRefusal(policy({ level: 'message', companionWork: true }), 'companion', null, false, 'mystic')).toMatch(/off on mystic/);
    // A chat is in no project: the projects picked don't limit it.
    expect(agentRefusal(policy({ level: 'message', companionWork: true, projects: ['p2'] }), 'companion', null, true, 'mystic')).toBeNull();
  });

  it('takes the lower of two levels', () => {
    expect(lowerLevel('read', 'start')).toBe('start');
    expect(lowerLevel('off', 'read')).toBe('off');
  });
});

describe('capMode', () => {
  it('lowers a mode past the cap and keeps one under it', () => {
    expect(capMode('bypassPermissions', 'acceptEdits')).toBe('acceptEdits');
    expect(capMode('auto', 'acceptEdits')).toBe('acceptEdits');
    expect(capMode('plan', 'acceptEdits')).toBe('plan');
    expect(capMode('dontAsk', 'default')).toBe('dontAsk');
    expect(capMode('acceptEdits', 'default')).toBe('default');
    expect(capMode('auto', 'auto')).toBe('auto');
    // No cap: the session's own mode, but never bypass.
    expect(capMode('acceptEdits', 'none')).toBe('acceptEdits');
    expect(capMode('bypassPermissions', 'none')).toBe('auto');
  });
});

describe('agentStarter', () => {
  it('names the asking session and its computer, else the device', () => {
    expect(agentStarter('DESKTOP-1', 'Windows login fix')).toBe('“Windows login fix” on DESKTOP-1');
    expect(agentStarter('DESKTOP-1', null)).toBe('DESKTOP-1');
    expect(agentStarter('D', 'x'.repeat(100))).toHaveLength(87);
  });
});

describe('relayRefusal', () => {
  const policy = (over: Partial<AgentPolicy>): AgentPolicy => ({ ...DEFAULT_AGENT_POLICY, ...over });

  it('needs the Message level and Accept your approvals passed on, off by default (#424)', () => {
    expect(DEFAULT_AGENT_POLICY.relayApprovals).toBe(false);
    expect(relayRefusal(policy({ level: 'read', relayApprovals: true }), null, true, 'mystic', 'Studio Mac')).toMatch(/may not message sessions on mystic/);
    expect(relayRefusal(policy({ level: 'message' }), null, true, 'mystic', 'Studio Mac')).toBe('mystic doesn’t take your approvals passed on from Studio Mac. The user turns on Accept your approvals passed on from Studio Mac in Settings › Remote › Paired devices on mystic, or tells that session themselves.');
    expect(relayRefusal(policy({ level: 'message', relayApprovals: true }), null, true, 'mystic', 'Studio Mac')).toBeNull();
    // The switch over all computers and the projects still apply.
    expect(relayRefusal(policy({ level: 'message', relayApprovals: true }), null, false, 'mystic', 'Studio Mac')).toMatch(/off on mystic/);
    expect(relayRefusal(policy({ level: 'message', relayApprovals: true, projects: ['p1'] }), 'p2', true, 'mystic', 'Studio Mac')).toMatch(/may not use this project/);
    // Checked ahead by the sending computer, which doesn't know its own name there.
    expect(relayRefusal(policy({ level: 'message' }), null, true, 'mystic', null)).toMatch(/^mystic doesn’t take your approvals passed on from this computer\./);
  });
});
