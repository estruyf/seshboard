import { describe, expect, it } from 'vitest';
import { contract } from './contract.ts';
import { AGENT_COMPUTER_METHODS, COMPUTER_METHODS } from './computerConstants.ts';
import { AgentPageAct, RemoteTheme, remoteContract, remotePairContract } from './remote.ts';

describe('the remote contracts', () => {
  it('has no way to list or change a companion’s sources: they are found and tested on its own computer only', () => {
    // Settings › Companions lists this computer's companions, so Add a source never lists one computer's skills for
    // another's companion. A request here would need the companion's computer to scan its own folders.
    expect(Object.keys(remoteContract.requests).filter((name) => /^companions?\..*source/i.test(name))).toEqual([]);
  });
  it('give a phone only these methods', () => {
    // A paired phone can make Claude run commands on the computer: adding a method here must be a deliberate change,
    // reviewed against the threat model in docs/remote-access.md.
    expect(Object.keys(remoteContract.requests).sort()).toEqual([
      'access.get',
      'activity.range',
      'agents.companions',
      'agents.policy',
      'app.update.cancel',
      'app.update.check',
      'app.update.get',
      'app.update.install',
      'automation.get',
      'automation.setSwitch',
      'automation.setTriggerPaused',
      'browser.picture',
      'canvases.cancel',
      'canvases.close',
      'canvases.list',
      'canvases.open',
      'canvases.read',
      'canvases.request',
      'canvases.sendAnswer',
      'catchup.get',
      'changes.commit',
      'changes.diff',
      'changes.get',
      'changes.revert',
      'changes.stage',
      'companion.activity',
      'companion.asks',
      'companion.cardAction',
      'companion.cardParts',
      'companion.cards',
      'companion.duties',
      'companion.dutyOn',
      'companion.follow',
      'companion.later',
      'companion.lookNow',
      'companion.markSeen',
      'companion.notes',
      'companion.pause',
      'companion.question',
      'companion.queue',
      'companion.relay',
      'companion.relays',
      'companion.rename',
      'companion.saveDuty',
      'companion.seen',
      'companion.start',
      'companion.suggestion',
      'companion.tryDuty',
      'device.visibility',
      'files.grep',
      'files.image',
      'files.list',
      'files.read',
      'files.resolve',
      'files.search',
      'git.commit',
      'git.commitMessage',
      'git.pages',
      'git.prCheckLogs',
      'git.prChecks',
      'git.prCreate',
      'git.prDraft',
      'git.prFor',
      'git.prReady',
      'git.status',
      'git.sync',
      'hello',
      'later.add',
      'limits.arm',
      'limits.get',
      'limits.resume',
      'links.create',
      'links.remove',
      'links.update',
      'options.get',
      'pair.back',
      'pipelines.list',
      'pipelines.run',
      'projects.branches',
      'projects.cancelClone',
      'projects.clone',
      'projects.clonePlan',
      'projects.icons',
      'projects.list',
      'providers.ready',
      'push.key',
      'push.subscribe',
      'push.unsubscribe',
      'runs.anotherRound',
      'runs.archive',
      'runs.continue',
      'runs.pushPreview',
      'runs.retryStep',
      'runs.skipStep',
      'runs.stop',
      'runs.write',
      'servers.list',
      'session.approvalText',
      'session.ask',
      'session.askThreads',
      'session.brief',
      'session.commands',
      'session.create',
      'session.interrupt',
      'session.lookup',
      'session.markRead',
      'session.markUnread',
      'session.message',
      'session.queue.move',
      'session.queue.remove',
      'session.queue.sendNow',
      'session.reply',
      'session.respond',
      'session.send',
      'session.setEffort',
      'session.setFlags',
      'session.setMine',
      'session.setModel',
      'session.setPermissionMode',
      'session.stopTask',
      'session.visual',
      'sessions.archived',
      'sessions.find',
      'sessions.list',
      'terminals.close',
      'terminals.list',
      'terminals.open',
      'terminals.restart',
      'terminals.stop',
      'theme.get',
      'transcript.get',
      'transcript.unwatch',
      'transcript.watch',
      'usage.get',
      'usage.sessionCost',
      'usage.tokens',
      'usage.windowCosts',
    ]);
    expect(Object.keys(remoteContract.events).sort()).toEqual(['access.changed', 'app.icon', 'app.update.changed', 'automation.changed', 'canvases.changed', 'canvases.sendAsk', 'canvases.sendDone', 'canvases.showSession', 'catchup.changed', 'companion.asks',
      'companion.cards', 'companion.relays', 'companion.seen', 'git.pr', 'limits.changed', 'midTurnReplies.changed', 'projects.cloneProgress', 'session.ask', 'session.idChanged', 'session.stream', 'sessions.changed', 'terminals.changed', 'theme.changed', 'transcript.updated', 'upNext.changed', 'usage.changed']);
    expect(Object.keys(remotePairContract.requests)).toEqual(['pair.request']);
  });

  it('read a terminal of a kind a newer Seshboard has as a shell, so the rest still shows (#551)', () => {
    const terminal = { id: 't', sessionId: 's', kind: 'notebook', title: 'zsh', cwd: '/', pid: 1, cols: 80, rows: 24, exitCode: null, startedAt: 1, urls: [] };
    expect(remoteContract.requests['terminals.list'].result.parse({ terminals: [terminal] }).terminals[0]!.kind).toBe('shell');
    expect(remoteContract.events['terminals.changed'].parse({ terminals: [{ ...terminal, kind: 'claude' }] }).terminals[0]!.kind).toBe('claude');
  });

  it('never let a window or an agent call a computer’s dev servers directly: only `computers.forward` does (#551)', () => {
    expect((COMPUTER_METHODS as readonly string[]).includes('servers.list')).toBe(false);
    expect([...AGENT_COMPUTER_METHODS]).not.toContain('servers.list');
  });

  it('are not the app\'s contract', () => {
    expect(remoteContract.requests['session.send']).not.toBe(contract.requests['session.send']);
    expect(remoteContract.requests['session.create'].params.safeParse({ cwd: '/tmp', prompt: 'hi' }).success).toBe(false);
  });

  it('validate what a phone sends', () => {
    const send = remoteContract.requests['session.send'].params;
    expect(send.safeParse({ sessionId: 's', text: 'run the tests' }).success).toBe(true);
    expect(send.safeParse({ sessionId: 's', text: '   ' }).success).toBe(false);
    // An image alone is a message, as on the computer.
    expect(send.safeParse({ sessionId: 's', text: ' ', images: [{ type: 'image', mediaType: 'image/png', data: 'aGk=' }] }).data?.text).toBe('');
    expect(send.safeParse({ sessionId: 's', text: 'hi', attachments: [] }).data).not.toHaveProperty('attachments');
    const create = remoteContract.requests['session.create'].params;
    expect(create.safeParse({ projectId: '0123456789abcdef', prompt: 'hi' }).success).toBe(true);
    expect(create.safeParse({ projectId: '/Users/me/web', prompt: 'hi' }).success).toBe(false);
    expect(remotePairContract.requests['pair.request'].params.safeParse({ name: 'x'.repeat(61) }).success).toBe(false);
  });

  it('only take the permission modes that still ask', () => {
    const create = remoteContract.requests['session.create'].params;
    for (const mode of ['default', 'acceptEdits', 'plan', 'auto']) expect(create.safeParse({ projectId: '0123456789abcdef', prompt: 'hi', permissionMode: mode }).success).toBe(true);
    for (const mode of ['bypassPermissions', 'dontAsk']) {
      expect(create.safeParse({ projectId: '0123456789abcdef', prompt: 'hi', permissionMode: mode }).success).toBe(false);
      expect(remoteContract.requests['session.setPermissionMode'].params.safeParse({ sessionId: 's', mode }).success).toBe(false);
      expect(remoteContract.requests['later.add'].params.safeParse({ projectId: '0123456789abcdef', prompt: 'hi', permissionMode: mode }).success).toBe(false);
    }
  });

  it('take a session id for changes, never a folder', () => {
    expect(remoteContract.requests['changes.get'].params.safeParse({ sessionId: 's', cwd: '/tmp' }).data).toEqual({ sessionId: 's' });
    expect(remoteContract.requests['changes.commit'].params.safeParse({ sessionId: 's', message: '  ' }).success).toBe(false);
    // A revert says what you saw, or it is not one.
    const revert = (file: object) => remoteContract.requests['changes.revert'].params.safeParse({ sessionId: 's', files: [file] }).success;
    expect([revert({ path: 'a', additions: 1, deletions: 0 }), revert({ path: 'a', additions: 1 }), revert({ path: 'a', deletions: 0 })]).toEqual([true, false, false]);
  });

  it('take only colours in a theme, by token name', () => {
    expect(RemoteTheme.safeParse({ name: 'GitHub', light: { bg: '#ffffff', 'accent-ink': 'oklch(0.5 0.1 250)' }, dark: {} }).success).toBe(true);
    expect(RemoteTheme.safeParse({ name: 'x', light: { bg: 'url(https://example.com)' }, dark: {} }).success).toBe(false);
    expect(RemoteTheme.safeParse({ name: 'x', light: { bg: '#fff; color: red' }, dark: {} }).success).toBe(false);
    expect(RemoteTheme.safeParse({ name: 'x', light: { 'not-a-token': '#ffffff' }, dark: {} }).success).toBe(false);
  });
});

it('takes only what a hand could do in a page on another computer', () => {
  const ok = (act: object) => AgentPageAct.safeParse(act).success;
  const at = { x: 0, y: 1 };
  for (const act of [{ mouse: 'down', ...at, clicks: 3 }, { scroll: { x: 0, y: -10_000 }, ...at }, { key: 'Enter', shift: true }, { text: 'x'.repeat(100_000), site: 'https://a.example' }]) expect(ok(act), JSON.stringify(act).slice(0, 60)).toBe(true);
  for (const act of [{ mouse: 'down', x: 1.1, y: 0, clicks: 1 }, { mouse: 'down', x: 0, y: -0.1, clicks: 1 }, { mouse: 'down', ...at, clicks: 4 }, { scroll: { x: 0, y: 10_001 }, ...at }, { key: 'F12', shift: false }, { text: 'x'.repeat(100_001) }, { text: '' }]) expect(ok(act), JSON.stringify(act).slice(0, 60)).toBe(false);
});
