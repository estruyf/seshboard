import { createElement, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { parseCompanionReply } from '@seshboard/protocol/client';
import type { DisplayItem } from '../transcript/displayItems.ts';
import { overviewRows, type OverviewRow } from './companionChatLayout.ts';
import { jobStarts, jobTags } from './companionJobs.ts';
import { isJobReply, jobReplyDraft, replySend, replyStrip } from './companionReplyState.ts';
import { JobReplyButton, JobReplyChip, jobReplyKey, jobReplyKeys } from './JobReply.tsx';

/* Reply on a job's card (the overview's Reply): the action, its key, the chip, what it sends, and where it shows. */

const job = { sessionId: 'job-a', title: 'To review step for companion jobs' };
const key = (init: KeyboardEventInit) => {
  const nativeEvent = { key: '', code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...init };
  return { nativeEvent, preventDefault: vi.fn() } as unknown as ReactKeyboardEvent<HTMLElement> & { preventDefault: ReturnType<typeof vi.fn> };
};

describe('Reply on a job card', () => {
  it('is a Reply action named for the job, shown on hover or focus, with R in its tooltip', () => {
    const html = renderToStaticMarkup(createElement(JobReplyButton, { job: 'job-a', title: job.title, onReply: () => {} }));
    expect(html).toContain('data-job-reply="job-a"');
    expect(html).toContain(`aria-label="Reply about ${job.title}"`);
    expect(html).toContain('aria-keyshortcuts="R"');
    expect(html).toContain('>Reply<');
    expect(html).toContain('group-hover/job:opacity-100');
    expect(html).toContain('group-focus-within/job:opacity-100');
    // Over the card's top edge, so the state under it stays visible.
    expect(html).toContain('-top-4 right-2');
    expect(jobReplyKeys()).toBe('R');
  });

  it('replies with R on the focused card, and leaves other keys alone', () => {
    const reply = vi.fn();
    const onKey = jobReplyKey(reply, 'job-a');
    const r = key({ key: 'r' });
    onKey(r);
    expect(reply).toHaveBeenCalledWith('job-a');
    expect(r.preventDefault).toHaveBeenCalled();
    onKey(key({ key: 'Enter' }));
    onKey(key({ key: 'r', metaKey: true }));
    expect(reply).toHaveBeenCalledTimes(1);
  });
});

describe('the job reply draft', () => {
  it('shows a chip with the job, a lane square and ×, and the box says Reply about the job', () => {
    const draft = jobReplyDraft(job, 2);
    expect(isJobReply(draft)).toBe(true);
    expect(replyStrip(draft, 'Nova')).toEqual({ who: 'Reply about', placeholder: `Reply about ${job.title}` });
    const onCancel = vi.fn();
    const html = renderToStaticMarkup(createElement(JobReplyChip, { job: 'job-a', title: job.title, lane: draft.lane!, onCancel }));
    expect(html).toContain('data-reply-strip="job"');
    expect(html).toContain('data-reply-strip-lane');
    expect(html).toContain('data-lane="2"');
    expect(html).toContain(job.title);
    expect(html).toContain('data-reply-cancel');
    expect(html).toContain('aria-label="Cancel reply"');
    expect(html).toContain('aria-keyshortcuts="Escape"');
  });

  it('sends to the companion tagged with the job, quoting nothing, and posted in the overview', () => {
    const out = replySend(jobReplyDraft(job, 2), 'Ship it to dev');
    expect(out.kind).toBe('companion');
    const prompt = (out as { prompt: string }).prompt;
    expect(parseCompanionReply(prompt)).toEqual({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Ship it to dev', overview: true });
    // A slash command goes as it is, as from the thread.
    expect(replySend(jobReplyDraft(job, 2), '/compact')).toEqual({ kind: 'companion', prompt: '/compact' });
  });

  it('shows once in the overview with its job tag and in the thread, and counts on the card', () => {
    const prompt = (replySend(jobReplyDraft({ sessionId: 'job-a', title: 'job-a' }, 0), 'Ship it') as { prompt: string }).prompt;
    const user = (k: string, text: string, at: number): DisplayItem => ({ kind: 'user', key: k, at, text, images: [], subagent: false });
    const start: DisplayItem = {
      kind: 'tool',
      key: 't1',
      at: 11,
      id: 't-t1',
      name: 'mcp__seshboard__start_session',
      input: { title: 'job-a' },
      inputTruncated: false,
      result: { text: 'Started "job-a" in acme as session job-a, in its own worktree.', isError: false, truncated: false, images: [], at: null },
      subagent: false,
    };
    const items = [user('p1', 'Fix it', 10), start, user('r1', prompt, 20)];
    const tags = jobTags(items, [{ sessionId: 'job-a' }]);
    expect(tags[2]).toBe('job-a');
    // Not seen yet: your own message stays in the overview with the job's chip, and it is no news for the card.
    const rows = overviewRows(items, tags, jobStarts(items, tags), {});
    const shape = (r: OverviewRow) => (r.kind === 'item' ? `item:${r.item.key}${r.about.length ? `@${r.about.join(',')}` : ''}` : `${r.kind}:${r.job}`);
    expect(rows.map(shape)).toEqual(['item:p1', 'job-card:job-a', 'item:r1@job-a']);
    expect(rows.find((r) => r.kind === 'job-card')).toMatchObject({ count: 1, lastAt: 20 });
  });
});
