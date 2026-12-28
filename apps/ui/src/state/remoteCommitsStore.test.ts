import { beforeEach, describe, expect, it } from 'vitest';
import { panelDraft, usePanelDrafts } from './panelDraftsStore.ts';
import { nothingToCommit, remoteCommit, runRemoteCommit } from './remoteCommitsStore.ts';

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

  it('keeps the message and what the hooks said when it fails, until there is nothing to commit', async () => {
    await runRemoteCommit(ROW, message(), () => Promise.reject(new Error('lint failed')));
    expect([message(), remoteCommit(ROW)]).toEqual(['fix: totals ', { committing: false, failed: 'lint failed' }]);
    nothingToCommit(ROW);
    expect([message(), remoteCommit(ROW).failed]).toEqual(['', null]);
  });
});
