import { beforeEach, describe, expect, it, vi } from 'vitest';
import { panelDraft, usePanelDrafts } from './panelDraftsStore.ts';
import { nothingToCommit, remoteCommit, runRemoteCommit } from './remoteCommitsStore.ts';
import { moveSessionState } from './sessionMoved.ts';

// The stores read the window as they load.
vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {}, location: { search: '' } }));

const ROW = 'remote:mac:a';
const message = () => panelDraft(usePanelDrafts.getState().drafts, ROW, 'commit');

beforeEach(() => usePanelDrafts.getState().write(ROW, 'commit', 'fix: totals '));

describe('a commit on another computer', () => {
  it('runs once, also when the form closes and opens meanwhile, and takes the message with it', async () => {
    const asked: string[] = [];
    let finish = () => {};
    const commit = (text: string) => (asked.push(text), new Promise<void>((resolve) => (finish = resolve)));
    const running = runRemoteCommit(ROW, message(), commit);
    expect(remoteCommit(ROW).committing).toBe(true);
    await runRemoteCommit(ROW, message(), commit);
    // The list comes in empty before the answer does.
    nothingToCommit(ROW);
    expect(message()).toBe('fix: totals ');
    finish();
    await running;
    expect([asked, message(), remoteCommit(ROW)]).toEqual([['fix: totals'], '', { committing: false, failed: null }]);
  });

  it('goes on under the new id of its session', async () => {
    const [to, done] = ['remote:mac:b', Promise.withResolvers<void>()];
    const running = runRemoteCommit(ROW, message(), () => done.promise);
    moveSessionState(ROW, to);
    expect([remoteCommit(ROW).committing, remoteCommit(to).committing]).toEqual([false, true]);
    done.resolve();
    await running;
    expect([remoteCommit(to).committing, panelDraft(usePanelDrafts.getState().drafts, to, 'commit')]).toEqual([false, '']);
  });

  it('keeps the message and what the hooks said when it fails, until there is nothing to commit', async () => {
    await runRemoteCommit(ROW, message(), () => Promise.reject(new Error('lint failed')));
    expect([message(), remoteCommit(ROW)]).toEqual(['fix: totals ', { committing: false, failed: 'lint failed' }]);
    nothingToCommit(ROW);
    expect([message(), remoteCommit(ROW).failed]).toEqual(['', null]);
  });
});
