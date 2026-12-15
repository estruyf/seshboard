import { expect, it } from 'vitest';
import { consoleRow, initialMode, mainAction, sharingCard, withRequester } from './popupState.ts';
import { targetOptions } from './payload.ts';

const [session, project] = targetOptions([
  { id: 'a', title: 'Just testing', cwd: '/web', projectRoot: '/web', branch: null, status: 'idle', updatedAt: 0, inApp: true },
], null, [{ root: '/web', name: 'web' }], '/web');

it('remembers the mode but starts on Send once for shared tabs', () => {
  expect(initialMode(null, false)).toBe('send');
  expect(initialMode('share', false)).toBe('share');
  expect(initialMode('share', true)).toBe('send');
});

it('offers an older requesting session without duplicating a listed session or creating a grant', () => {
  const suggested = { sessionId: 'a', label: 'Old title' };
  expect(withRequester([session, project], suggested)).toEqual([session, project]);
  const [requester] = withRequester([project], suggested);
  expect(requester.target).toEqual(session.target);
  expect(sharingCard({ label: null, suggested }, Date.now())).toBeNull();
});

it('names the same target in both modes and only needs content for copies', () => {
  const action = (mode: 'send' | 'share', target = session) => mainAction(mode, target, { kind: 'idle' }, false, false, null, 'read');
  expect(action('send')).toEqual({ label: 'Send to Just testing', disabled: true });
  expect(action('share')).toEqual({ label: 'Share with Just testing', disabled: false });
  expect(action('send', project).label).toBe('Start a session with this page');
  expect(action('share', project).label).toBe('Start a session and share');
});

it('does not send twice or act without a target', () => {
  expect(mainAction('send', null, { kind: 'idle' }, true, false, null, 'read').disabled).toBe(true);
  expect(mainAction('send', session, { kind: 'sending' }, true, false, null, 'read')).toEqual({ label: 'Sending…', disabled: true });
  expect(mainAction('send', session, { kind: 'sent' }, true, false, null, 'read')).toEqual({ label: 'Sent', disabled: true });
  expect(mainAction('send', session, { kind: 'failed', message: 'Retry' }, true, false, null, 'read').disabled).toBe(false);
});

it('disables an empty console row and counts errors', () => {
  expect(consoleRow(0)).toEqual({ disabled: true, detail: 'none on this page' });
  expect(consoleRow(1)).toEqual({ disabled: false, detail: '1 error' });
  expect(consoleRow(3).detail).toBe('3 errors');
});

it('reports elapsed access and actual reads, but not for pending or stopped tabs', () => {
  const share = { label: session.label, target: session.target, mode: 'read' as const, since: 1000, lastRead: 221000 };
  expect(sharingCard(share, 241000)).toMatchObject({ detail: 'Read only · 4m', description: 'The agent reads this page live. Last read 20s ago.' });
  expect(sharingCard({ ...share, mode: 'control' }, 241000)).toMatchObject({ description: 'The agent can click, type and run scripts on this page.', change: 'Back to read only' });
  expect(sharingCard({ ...share, target: project.target }, 241000)?.description).toContain('No access');
  expect(sharingCard({ label: null }, 241000)).toBeNull();
  expect(mainAction('share', project, { kind: 'idle' }, false, false, share, 'read').disabled).toBe(true);
  expect(mainAction('share', project, { kind: 'idle' }, false, false, share, 'control')).toEqual({ label: 'Change sharing', disabled: false });
});
